import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { parseAgentSessionKey } from "openclaw/plugin-sdk/routing";
import { turnChats } from "../context-engine/register.ts";
import { resolveStateDir, resolveUserPath } from "../state-dir.ts";
import { setCallSink } from "./calls.ts";
import {
  characterMemory,
  createRecorder,
  markdown,
  type MemoryRoot,
  type Recorder,
} from "./recorder.ts";

/** Tools whose result is speech in a chat (`SpeechResult`). */
const SPEECH_TOOLS = new Set(["speak", "send_message"]);

const RECORDER = Symbol.for("kazusa.recorder");

export interface RecorderDeps {
  readonly clock: { readonly time: () => number };
  /** The stimuli the character's turn was handed (`Perception.runInput`). */
  readonly runInput: (agentId: string) => Promise<{
    readonly keys: readonly string[];
    readonly sessionKeys: readonly string[];
  }>;
  /** Set while a night is being gone over (`sleep.day`). */
  readonly night: (agentId: string) => string | undefined;
  /** What a send into one chat answers (`Messaging.answering`). */
  readonly answering: (
    agentId: string,
    sessionKey: string,
    keys: readonly string[],
  ) =>
    | { readonly heard: readonly string[]; readonly lastRead?: string }
    | undefined;
  /** The world wiki's directory. */
  readonly worldWiki: string;
}

/** On when `KAZUSA_RECORD` is `1` or `true`. */
export function recordingEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return /^(1|true|yes|on)$/i.test(env.KAZUSA_RECORD?.trim() ?? "");
}

/** `KAZUSA_RECORD_DIR`, else `recorder/` in OpenClaw's state directory. */
export function recordingDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.KAZUSA_RECORD_DIR?.trim();
  return custom
    ? resolveUserPath(custom, process.cwd(), env)
    : path.join(resolveStateDir(env), "recorder");
}

/**
 * Why a run of a character's happened, from what started it: `night` (going
 * over the day in bed), `chat` (lines someone said), `task` (an activity's wake
 * or end), or `idle` (a check-in with nothing handed in).
 */
export function purposeOf(
  sessionKeys: readonly string[],
  night: boolean,
): "night" | "chat" | "task" | "idle" {
  if (night) return "night";
  if (sessionKeys.some((key) => key.includes(":chat:"))) return "chat";
  if (sessionKeys.some((key) => key.endsWith(":tasks"))) return "task";
  return "idle";
}

/**
 * The research recorder (`recorder.ts`): with `KAZUSA_RECORD=1`, keeps every
 * brain turn's prompt, a line per model call with its purpose and sim time,
 * what each send answered, and every version of every memory file. Off, it
 * registers nothing. It only watches: no hook here returns anything.
 */
export function registerRecorder(
  api: OpenClawPluginApi,
  deps: RecorderDeps,
): Recorder | undefined {
  if (!recordingEnabled()) return undefined;
  const warn = (message: string) => api.logger.warn(message);
  const holder = globalThis as { [RECORDER]?: Recorder };
  const dir = recordingDir();
  // One per process: registrations repeat, the files and watchers don't.
  let recorder = holder[RECORDER];
  if (!recorder || recorder.dir !== dir) {
    recorder?.close();
    recorder = createRecorder({ dir, simTime: deps.clock.time, warn });
    holder[RECORDER] = recorder;
    const workspaces = path.resolve("workspaces");
    const roots: MemoryRoot[] = [
      { dir: workspaces, label: "workspaces", keep: characterMemory },
      { dir: deps.worldWiki, label: "world-wiki", keep: markdown },
    ];
    recorder.watchMemory(roots);
    api.logger.info(`Recorder: writing to ${dir}`);
  }
  const record = recorder;
  setCallSink((call) => {
    record.call({ ...call, simTime: deps.clock.time() });
  });

  const ownerOf = (sessionKey: string | undefined) =>
    parseAgentSessionKey(sessionKey ?? "");
  /** Each run's purpose, decided at its first model input. */
  const purposes = new Map<string, string>();
  const purposeFor = async (agentId: string, rest: string): Promise<string> => {
    if (rest !== "brain") return rest.split(":")[0] ?? rest;
    const input = await deps.runInput(agentId);
    return purposeOf(input.sessionKeys, deps.night(agentId) !== undefined);
  };
  const quietly = (work: () => Promise<void>) => {
    void work().catch((error: unknown) => {
      warn(`Recorder: ${String(error)}`);
    });
  };

  api.on("llm_input", (event, ctx) => {
    const sessionKey = ctx.sessionKey ?? "";
    const owner = ownerOf(sessionKey);
    if (!owner) return;
    const simTime = deps.clock.time();
    quietly(async () => {
      const purpose =
        purposes.get(event.runId) ??
        (await purposeFor(owner.agentId, owner.rest));
      purposes.set(event.runId, purpose);
      record.prompt({
        simTime,
        agentId: owner.agentId,
        runId: event.runId,
        sessionKey,
        purpose,
        provider: event.provider,
        model: event.model,
        ...(event.systemPrompt === undefined
          ? {}
          : { systemPrompt: event.systemPrompt }),
        prompt: event.prompt,
        historyMessages: event.historyMessages,
        ...(event.tools ? { tools: event.tools } : {}),
        ...(owner.rest === "brain" ? { turn: turnChats(owner.agentId) } : {}),
      });
    });
  });

  api.on("model_call_ended", (event, ctx) => {
    const sessionKey = ctx.sessionKey ?? event.sessionKey;
    const owner = ownerOf(sessionKey);
    record.call({
      kind: "call",
      simTime: deps.clock.time(),
      ...(purposes.has(event.runId)
        ? { purpose: purposes.get(event.runId) }
        : {}),
      ...(owner ? { agentId: owner.agentId } : {}),
      runId: event.runId,
      callId: event.callId,
      ...(sessionKey ? { sessionKey } : {}),
      provider: event.provider,
      model: event.model,
      outcome: event.outcome,
      durationMs: event.durationMs,
      ...(event.requestPayloadBytes === undefined
        ? {}
        : { requestBytes: event.requestPayloadBytes }),
    });
  });

  api.on("llm_output", (event, ctx) => {
    const sessionKey = ctx.sessionKey;
    const owner = ownerOf(sessionKey);
    record.call({
      kind: "run",
      simTime: deps.clock.time(),
      ...(purposes.has(event.runId)
        ? { purpose: purposes.get(event.runId) }
        : {}),
      ...(owner ? { agentId: owner.agentId } : {}),
      runId: event.runId,
      ...(sessionKey ? { sessionKey } : {}),
      provider: event.provider,
      model: event.model,
      ...(event.usage ? { usage: event.usage } : {}),
    });
    purposes.delete(event.runId);
  });

  api.on("after_tool_call", (event, ctx) => {
    if (!ctx.agentId || !SPEECH_TOOLS.has(event.toolName)) return;
    const details = (
      event.result as
        | {
            readonly details?: {
              readonly sessionKey?: unknown;
              readonly messageIds?: unknown;
            };
          }
        | undefined
    )?.details;
    const sessionKey = details?.sessionKey;
    const messageIds = details?.messageIds;
    if (
      typeof sessionKey !== "string" ||
      !Array.isArray(messageIds) ||
      !messageIds.length
    )
      return;
    const agentId = ctx.agentId;
    const simTime = deps.clock.time();
    quietly(async () => {
      const input = await deps.runInput(agentId);
      const keys = [
        ...new Set([...input.keys, ...(turnChats(agentId)?.keys ?? [])]),
      ];
      const answer = deps.answering(agentId, sessionKey, keys);
      record.reply({
        simTime,
        agentId,
        ...(ctx.runId ? { runId: ctx.runId } : {}),
        sessionKey,
        messageIds: messageIds.filter(
          (id): id is string => typeof id === "string",
        ),
        replyTo: [...(answer?.heard ?? [])],
        ...(answer?.lastRead ? { lastRead: answer.lastRead } : {}),
      });
    });
  });

  return recorder;
}
