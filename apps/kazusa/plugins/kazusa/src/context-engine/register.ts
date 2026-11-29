import fs from "node:fs/promises";
import path from "node:path";
import {
  readCharacterCard,
  worldWikiDir,
  systemAgentOf,
} from "../characters/card.ts";
import { currentConfig } from "../current-config.ts";
import { estimateTokens } from "openclaw/plugin-sdk/agent-core";
import {
  buildMemorySystemPromptAddition,
  type OpenClawPluginApi,
  type OpenClawConfig,
} from "openclaw/plugin-sdk/core";
import { parseAgentSessionKey } from "openclaw/plugin-sdk/routing";
import type { BrainTurn, ContextSettings } from "@kazusa/client";
import type { Clock } from "../clock/clock.ts";
import { CONTEXT_ENGINE_CONFIG, type ContextEngineConfig } from "./config.ts";
import { contextSettings, contextSettingsBase } from "./settings.ts";
import {
  assembleContext,
  ledgerCutoff,
  readSessionStreams,
  type ContextEngine,
} from "./context-engine.ts";
import { readBrainTurns } from "../perception/brain-trace.ts";
import { currentBrainRun } from "../perception/run-limits.ts";
import { pluginSkillLoader } from "./skill-loader.ts";
import type { AwaitingReply } from "../messaging/messaging.ts";
import type { MemoryPrefetch } from "../memory/register.ts";
import { brainRequest, type RetrievalRequest } from "../memory/retrieve.ts";
import { openTaskStore } from "../taskman/store.ts";
import { personLabel } from "../person-label.ts";
import type { Player } from "../player.ts";
import { pluginSkillText } from "../skill-text.ts";

interface ContextEngineDeps {
  readonly pageName?: (id: string) => string | undefined;
  readonly clock: Clock;
  /** Canonical "glance at the phone" view; absent until Messaging exists. */
  readonly awaitingReplies?: (
    agentId: string,
    since: number,
  ) => Promise<readonly AwaitingReply[]>;
  /** Desires' `How you feel` line; absent until Desires exists. */
  readonly feelings?: (agentId: string, at: number) => Promise<string>;
  /**
   * Location's `Where you are` lines; absent for a world without places.
   * `evidence` is this turn's input, so places it names come to mind.
   */
  readonly whereabouts?: (
    agentId: string,
    at: number,
    evidence: string,
    options?: {
      readonly listLimit?: number;
      readonly exclude?: readonly string[];
    },
  ) => Promise<string | undefined>;
  /** The world's states as they read them: `here` is who is with them. */
  readonly states?: (
    agentId: string,
    here: readonly string[],
    prompt: string,
  ) => Promise<string | undefined>;
  /** Whether someone else is where the character is: face to face. */
  readonly inCompany?: (agentId: string, at: number) => Promise<boolean>;
  /** Who and what is in front of them, for recognition. */
  readonly presence?: (
    agentId: string,
    at: number,
  ) => Promise<readonly string[]>;
  /** What comes to mind this turn; absent means no memory module. */
  readonly memory?: (
    request: RetrievalRequest,
    options?: {
      readonly maxTokens?: number;
      readonly rosterLimit?: number;
      readonly exclude?: readonly string[];
    },
  ) => Promise<Pick<MemoryPrefetch, "onYourMind" | "roster" | "ids">>;
  /** The character's brain run under way, if any (`currentBrainRun`). */
  readonly runOf?: (agentId: string) => string | undefined;
  /** The person at the keyboard and who they play, for the system agent. */
  readonly player?: Pick<Player, "operator" | "playing">;
}

/**
 * What one brain turn reads once and every later build of it reuses: none of it
 * changes within a turn. OpenClaw assembles before every model call of a turn
 * (its tool loop), so a turn of four model calls built everything five times,
 * measured at 3.4 s a build with 16 characters thinking.
 */
interface TurnInputs {
  readonly runId: string;
  /** The world's and the character's context settings. */
  readonly chosen: ContextSettings;
  /** What memory brought to mind, for this prompt. */
  readonly prompt: string;
  readonly recollection:
    Pick<MemoryPrefetch, "onYourMind" | "roster" | "ids"> | undefined;
  /** Past turns for the past-tool-call note; the current one is left out. */
  readonly brainTurns: readonly BrainTurn[];
  /**
   * History stays at turn admission: current sends already live in the host
   * tool chain.
   */
  readonly sessionsContext: Awaited<ReturnType<typeof readSessionStreams>>;
}

/**
 * What a turn reuses, and the model windows read so far, for one registration.
 * The engine object itself may be made afresh for each run, so these outlive
 * it.
 */
interface TurnCaches {
  /** Each character's current turn. */
  readonly turns: Map<string, TurnInputs>;
  /** A model's window per character and model: it changes only with the model. */
  readonly windows: Map<string, number>;
}

/**
 * Wire host lifecycle and session I/O; selection and skill expansion stay in
 * the engine.
 */
export function registerContextEngine(
  api: OpenClawPluginApi,
  deps: ContextEngineDeps,
): void {
  const getConfig = () => currentConfig(api);
  const caches: TurnCaches = { turns: new Map(), windows: new Map() };
  api.registerContextEngine("kazusa", () =>
    createContextEngine(api, deps, getConfig, caches),
  );
}

async function ownLedgers(
  api: OpenClawPluginApi,
  getConfig: () => OpenClawConfig,
  agentId: string,
): Promise<{
  readonly storePath: string;
  readonly streams: ReadonlyArray<{ readonly sessionKey: string }>;
}> {
  const sessions = api.runtime.agent.session;
  const storePath = sessions.resolveStorePath(getConfig().session?.store, {
    agentId,
  });
  const readSessions = await sessions.createSessionEntryListReader({
    agentId,
    storePath,
  });
  const snapshot = await readSessions();
  // Skip the brain stream: the host passes active brain turns itself.
  const streams = snapshot.entries.filter(({ sessionKey }) => {
    const key = parseAgentSessionKey(sessionKey);
    return (
      key?.agentId === agentId &&
      (key.rest === "tasks" ||
        key.rest.startsWith("chat:direct:") ||
        key.rest.startsWith("chat:group:") ||
        key.rest.startsWith("chat:huddle:"))
    );
  });
  return { storePath, streams };
}

function createContextEngine(
  api: OpenClawPluginApi,
  {
    clock,
    pageName,
    awaitingReplies,
    feelings,
    states,
    whereabouts,
    inCompany,
    presence,
    memory,
    runOf = currentBrainRun,
    player,
  }: ContextEngineDeps,
  getConfig: () => OpenClawConfig,
  { turns, windows }: TurnCaches,
): ContextEngine {
  const config = CONTEXT_ENGINE_CONFIG.parse(
    api.pluginConfig?.contextEngine ?? {},
  );
  const skillLoader = pluginSkillLoader(api);
  const text = pluginSkillText(api);
  const tasks = openTaskStore(api);
  const settings = contextSettings(api);
  // Where each character's records started last turn, so the start holds and
  // the provider keeps them cached. Losing it costs one re-read.
  const recordsStarts = api.runtime.state.openKeyedStore<{
    readonly from: number;
  }>({ namespace: "records", retention: "retained" });
  return {
    info: {
      id: "kazusa",
      name: "Kazusa character context",
      ownsCompaction: true,
      hostRequirements: {
        "agent-run": {
          requiredCapabilities: [
            "assemble-before-prompt",
            "owned-system-prompt",
          ],
        },
      },
      transcriptSemantics: {
        currentTurnFence: "before-current-turn-entry-v1",
        turnAdvancementIdempotency: "atomic-idempotent-v1",
      },
    },
    // OpenClaw already persists the canonical transcript. With no secondary
    // store to advance, ingestion/commit are side-effect-free and replay safe.
    async ingest() {
      return { ingested: false };
    },
    async commitTurn() {
      return { status: "committed" };
    },
    // Assembly windows the original records; summarizing the brain cannot
    // shrink the ledgers it retrieves. The host also calls this for preflight,
    // manual requests and overflow recovery. Report a benign skip, never a
    // fabricated token reduction or a runtime summarization pass.
    async compact() {
      return {
        ok: true,
        compacted: false,
        reason: "Nothing to compact: Kazusa selects context during assembly.",
      };
    },
    async assemble(params) {
      const sessionKey = params.sessionKey;
      const owner = parseAgentSessionKey(sessionKey ?? "");
      const agentId = owner?.agentId;
      // The slot is global, but private character state belongs only in brain
      // turns, never chat ledgers, operator sessions, or spawned helper agents.
      if (!owner || owner.rest !== "brain") {
        return {
          messages: params.messages,
          estimatedTokens: params.messages.reduce(
            (sum, message) => sum + estimateTokens(message),
            0,
          ),
          systemPromptAddition: buildMemorySystemPromptAddition({
            availableTools: params.availableTools ?? new Set(),
            citationsMode: params.citationsMode,
            agentId,
            agentSessionKey: sessionKey,
          }),
        };
      }
      const brainAgentId = owner.agentId;
      // Later builds of the same turn reuse what can't have changed.
      const runId = params.runId ?? runOf(brainAgentId);
      const cached = turns.get(brainAgentId);
      const turn =
        runId !== undefined && cached?.runId === runId ? cached : undefined;
      const prompt = params.prompt ?? turn?.prompt ?? "";
      await clock.init();
      const now = clock.time();
      // The world's and this character's choices in Settings, over the config.
      const chosen =
        turn?.chosen ??
        (await settings
          .resolve(contextSettingsBase(api.pluginConfig), brainAgentId)
          .then(({ effective }) => effective)
          .catch((error: unknown) => {
            api.logger.warn(
              `Context engine: can't read ${brainAgentId}'s context settings: ${String(error)}`,
            );
            return contextSettingsBase(api.pluginConfig);
          }));
      const turnConfig: ContextEngineConfig = {
        ...config,
        shortTermHours: chosen.shortTermHours,
        ledgerMaxTokens: chosen.ledgerMaxTokens,
        maxContextTokens: chosen.maxContextTokens,
        ledgerGridHours: chosen.ledgerGridHours,
        ledgerTrimTo: chosen.ledgerTrimTo,
        toolHistoryMaxTokens: chosen.toolHistoryTokens,
      };
      const cutoff = ledgerCutoff(
        now,
        turnConfig.shortTermHours,
        turnConfig.ledgerGridHours,
      );
      // Past turns, read while the rest is: only the first build waits.
      const pastTurns: Promise<readonly BrainTurn[]> = turn
        ? Promise.resolve(turn.brainTurns)
        : readBrainTurns({
            agentId: brainAgentId,
            sessionId: params.sessionId,
          }).catch((error: unknown) => {
            api.logger.warn(
              `Context engine: can't read past tool calls of ${brainAgentId}: ${String(error)}`,
            );
            return [];
          });
      // The model's window, which the host budgets: read once per model. Its
      // session entry waited in OpenClaw's transcript worker (1.9 s of each
      // build with 16 characters thinking).
      const windowKey = `${brainAgentId}\u0000${params.model ?? ""}`;
      const contextWindow: Promise<number | undefined> = windows.has(windowKey)
        ? Promise.resolve(windows.get(windowKey))
        : api.runtime.agent.session
            .getSessionEntryAsync({
              agentId: brainAgentId,
              sessionKey: `agent:${brainAgentId}:brain`,
            })
            .then((session) => {
              if (session?.contextTokens)
                windows.set(windowKey, session.contextTokens);
              return session?.contextTokens;
            })
            .catch(() => undefined);
      const { storePath, streams } = await ownLedgers(
        api,
        getConfig,
        brainAgentId,
      );
      const workspaceDir = api.runtime.agent.resolveAgentWorkspaceDir(
        getConfig(),
        brainAgentId,
      );
      // What a tool call can change: read again for every build.
      const [
        sessionsContext,
        activeTask,
        here,
        awaiting,
        feeling,
        company,
        recordsStart,
        window,
      ] = await Promise.all([
        turn?.sessionsContext ??
          readSessionStreams({
            agentId: brainAgentId,
            streams,
            storePath,
            pluginId: api.id,
            now,
            cutoff,
          }),
        tasks.lookup(brainAgentId),
        presence?.(brainAgentId, now) ?? [],
        awaitingReplies?.(brainAgentId, cutoff) ?? [],
        feelings?.(brainAgentId, now),
        inCompany?.(brainAgentId, now) ?? false,
        recordsStarts.lookup(brainAgentId).catch((error: unknown) => {
          api.logger.warn(
            `Context engine: can't read where ${brainAgentId}'s records start: ${String(error)}`,
          );
          return undefined;
        }),
        contextWindow,
      ]);
      // One memory search a turn: what comes to mind is about what arrived.
      const recollection =
        turn && turn.prompt === prompt
          ? turn.recollection
          : await memory?.(
              brainRequest({
                agentId: brainAgentId,
                prompt,
                ...(activeTask ? { task: activeTask.description } : {}),
                here,
                awaiting: awaiting.map((chat) => chat.sender),
                now,
              }),
              {
                maxTokens: chosen.onYourMindTokens,
                rosterLimit: chosen.peopleLimit,
                // Who is in front of them is in With you already.
                exclude: here,
              },
            );
      // After memory: Places you know leaves out what On your mind shows.
      const place = await whereabouts?.(brainAgentId, now, prompt, {
        listLimit: chosen.placesLimit,
        exclude: recollection?.ids ?? [],
      });
      const state = await states?.(brainAgentId, here, prompt);
      const brainTurns = await pastTurns;
      const systemAgent = systemAgentOf(getConfig()) === brainAgentId;
      // She talks with the person, never with who they play; she needs to know
      // who that is to do what they ask for themselves in the world.
      const operator =
        systemAgent && player
          ? await player.playing().then(
              (playing) =>
                text(
                  playing
                    ? "kazusa-deliveries#operator-playing"
                    : "kazusa-deliveries#operator-watching",
                  {
                    operator: player.operator.name,
                    ...(playing
                      ? { character: personLabel(playing.name, playing.id) }
                      : {}),
                  },
                  { agentId: brainAgentId },
                ),
              (error: unknown) => {
                api.logger.warn(
                  `Context engine: can't read who is being played: ${String(error)}`,
                );
                return undefined;
              },
            )
          : undefined;
      // Every build assembles afresh, for its own token budget: each model
      // call leaves less, as the turn's own messages grow.
      const card = systemAgent
        ? undefined
        : readCharacterCard(worldWikiDir(api), brainAgentId);
      const authoredMemory = card
        ? await fs
            .readFile(path.join(workspaceDir, "MEMORY.md"), "utf8")
            .catch((error: unknown) => {
              if (
                error &&
                typeof error === "object" &&
                "code" in error &&
                error.code === "ENOENT"
              )
                return "";
              throw error;
            })
        : undefined;
      const assembled = await assembleContext({
        run: params,
        ...(card
          ? {
              characterPage: card.text,
              authoredMemory: authoredMemory ?? "",
              pageName,
            }
          : {}),
        agentId: brainAgentId,
        workspaceDir,
        sessionsContext,
        activeTask: activeTask ?? null,
        onYourMind: recollection?.onYourMind,
        roster: recollection?.roster,
        awaitingReplies: awaiting,
        feelings: feeling,
        states: state,
        whereabouts: place,
        inCompany: company,
        ...(operator ? { operator } : {}),
        simTime: now,
        config: turnConfig,
        ...(window ? { contextWindow: window } : {}),
        skillLoader,
        toolHistoryMaxTokens: systemAgent
          ? config.systemAgentToolHistoryMaxTokens
          : turnConfig.toolHistoryMaxTokens,
        runId,
        ...(recordsStart ? { recordsFrom: recordsStart.from } : {}),
        brainTurns,
      });
      if (runId !== undefined)
        turns.set(brainAgentId, {
          runId,
          chosen,
          prompt,
          recollection,
          brainTurns,
          sessionsContext,
        });
      try {
        if (
          assembled.recordsFrom !== undefined &&
          assembled.recordsFrom !== recordsStart?.from
        )
          await recordsStarts.register(brainAgentId, {
            from: assembled.recordsFrom,
          });
      } catch (error: unknown) {
        api.logger.warn(
          `Context engine: could not keep where records start: ${String(error)}`,
        );
      }
      return assembled;
    },
  };
}
