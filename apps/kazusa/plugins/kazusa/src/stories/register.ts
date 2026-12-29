import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import type { DecisionRuntimeV1 } from "openclaw/plugin-sdk/decisions";
import {
  forgetRegistration,
  hostShare,
  inBackground,
  runtimeGone,
} from "../background.ts";
import type { registerClock } from "../clock/register.ts";
import { castOf } from "../console.ts";
import { pluginSkillLoader } from "../context-engine/skill-loader.ts";
import { currentConfig } from "../current-config.ts";
import {
  createRouteRegistrar,
  refuseSystemAgent,
  sendJson,
} from "../http/helpers.ts";
import type { MemoryService } from "../memory/register.ts";
import { openMessageDatabase } from "../messaging/message-database.ts";
import { pluginSkillText } from "../skill-text.ts";
import { resolveStateDir } from "../state-dir.ts";
import type { StatsService } from "../stats/register.ts";
import { STORIES_CONFIG } from "./config.ts";
import { due, lookBack, type LookDeps, setAside } from "./look.ts";
import { openStoryDatabase } from "./story-database.ts";

/** How often new messages are set aside and due looks begin (real time). */
const INTERVAL_MS = 5_000;
/** Characters who look back at once. */
const LOOKING = 4;
const CALL_TIMEOUT_MS = 120_000;
const DECISION_TIMEOUT_MS = 30_000;
/** After a look back that failed the wait doubles, up to the most. */
const BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 3_600_000;
/** Stories one read of someone's returns. */
const PAGE = 500;

const PASSES = Symbol.for("kazusa.stories.passes");
const RUNNING = Symbol.for("kazusa.stories.running");

type Warn = (message: string) => void;

/**
 * One pass: sets new messages aside, then begins the looks back that are due
 * while there is room, waiting for none of them. One that fails goes on later
 * from where it stopped.
 */
export function createPasses(deps: LookDeps, warn: Warn, signal?: AbortSignal) {
  const running = deps.store.looking;
  const failed = new Map<string, { times: number; until: number }>();
  const begin = async (agentId: string): Promise<void> => {
    running.add(agentId);
    try {
      await lookBack(deps, agentId, signal);
      failed.delete(agentId);
    } catch (error) {
      if (signal?.aborted) return;
      const times = (failed.get(agentId)?.times ?? 0) + 1;
      const wait = Math.min(BACKOFF_MS * 2 ** (times - 1), MAX_BACKOFF_MS);
      failed.set(agentId, { times, until: Date.now() + wait });
      warn(
        `Stories: ${agentId}'s look back failed, trying again in ${Math.round(wait / 60_000)} min: ${String(error)}`,
      );
    } finally {
      running.delete(agentId);
    }
  };
  return (): void => {
    if (signal?.aborted) return;
    setAside(deps);
    if (running.size >= LOOKING) return;
    for (const agentId of due(deps)) {
      if (running.size >= LOOKING) return;
      if (running.has(agentId)) continue;
      if ((failed.get(agentId)?.until ?? 0) <= Date.now()) void begin(agentId);
    }
  };
}

/**
 * One question to the memory model, and its reply. It names no agent: OpenClaw
 * refuses a plugin's call that does.
 */
export async function askModel(
  complete: OpenClawPluginApi["runtime"]["llm"]["complete"],
  request: {
    readonly model?: string;
    readonly prompt: string;
    readonly maxTokens: number;
    readonly signal?: AbortSignal;
  },
): Promise<string> {
  const { prompt, ...rest } = request;
  const { text } = await complete({
    ...rest,
    messages: [{ role: "user", content: prompt }],
    purpose: "Find the stories in a character's day",
    reasoning: "off",
    // Without this, OpenClaw may load every plugin again for one call.
    execution: { mode: "isolated-agent-runtime", timeoutMs: CALL_TIMEOUT_MS },
  });
  return text;
}

/** The decision model on some stories (`LookDeps.decide`). */
export const askDecision =
  (evaluate: DecisionRuntimeV1["evaluate"] | undefined): LookDeps["decide"] =>
  async (agentId, batch, rubricVersion, signal) => {
    // Then no story is strong, and people and lessons still get their pages.
    if (!evaluate) return undefined;
    const timeout = AbortSignal.timeout(DECISION_TIMEOUT_MS);
    const outcome = await evaluate(batch, {
      agentId,
      purpose: "stories.judge",
      rubricVersion,
      timeoutMs: DECISION_TIMEOUT_MS,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (outcome.status === "ok") return outcome.result.answers;
    if (["unsupported-input", "invalid-response"].includes(outcome.reason))
      return undefined;
    throw new Error(`The decision model gave no answer: ${outcome.reason}`);
  };

/**
 * Keeps the stories of the characters `stories.characters` names (memory.md
 * §7.8), and what they learn from them, as pages of their wikis. With nobody
 * named it does nothing at all.
 */
export function registerStories(
  api: OpenClawPluginApi,
  {
    clock,
    memory,
    worldModel,
    stats,
  }: {
    readonly clock: ReturnType<typeof registerClock>;
    /** The world's chat model, when no other is set. */
    readonly worldModel: () => Promise<string | undefined>;
    readonly memory: Pick<
      MemoryService,
      "pageName" | "callNames" | "keepStory" | "people" | "learning"
    >;
    readonly stats: Pick<StatsService, "review">;
  },
): void {
  const config = STORIES_CONFIG.parse(api.pluginConfig?.stories ?? {});
  const { characters } = config;
  if (!characters.length) return;
  const folder = path.join(resolveStateDir(), "kazusa");
  const store = openStoryDatabase({
    path: path.join(folder, "stories.sqlite"),
  });
  const cast = (): ReadonlySet<string> => {
    const all = castOf(currentConfig(api));
    return new Set(
      characters === "everyone"
        ? all
        : all.filter((id) => characters.includes(id)),
    );
  };
  const warn: Warn = (message) => api.logger.warn(message);
  const skills = pluginSkillLoader(api);
  const share = hostShare<() => Promise<void>>(PASSES);
  const pass = createPasses(
    {
      store,
      messages: openMessageDatabase({
        path: path.join(folder, "messages.sqlite"),
      }),
      config,
      characters: cast,
      nameOf: (id) => memory.pageName(id) ?? id,
      namesOf: memory.callNames,
      placeName: (id) => memory.pageName(id) ?? id,
      text: pluginSkillText(api),
      ask: async (prompt, maxTokens, signal) => {
        const model = config.model ?? (await worldModel());
        try {
          return await askModel((call) => api.runtime.llm.complete(call), {
            ...(model ? { model } : {}),
            prompt,
            maxTokens,
            ...(signal ? { signal } : {}),
          });
        } catch (error) {
          // The next pass goes through another registration.
          if (runtimeGone(error)) forgetRegistration(api);
          throw error;
        }
      },
      decide: (...asked) =>
        askDecision(
          api.runtime.decisions?.evaluate.bind(api.runtime.decisions),
        )(...asked),
      rubric: (agentId) =>
        skills.loadSkillDocument("story-judgment", { agentId }),
      keepPage: memory.keepStory,
      people: memory.people,
      learning: memory.learning,
      states: stats.review,
      now: () => clock.time(),
    },
    warn,
    api.lifecycle?.signal,
  );
  share.offer(api, async () => {
    await clock.init();
    pass();
  });
  // One timer for the process, through whichever registration still stands.
  const process = globalThis as { [RUNNING]?: boolean };
  if (!process[RUNNING]) {
    process[RUNNING] = true;
    const timer = setInterval(() => {
      const current = share.current();
      if (current)
        inBackground(undefined, current, (error) =>
          warn(`Stories: a pass failed: ${String(error)}`),
        );
    }, INTERVAL_MS);
    timer.unref();
  }

  createRouteRegistrar(api)(
    "memory/stories",
    "GET",
    async (req, res, viewer) => {
      const agent = new URL(req.url ?? "/", "http://kazusa").searchParams.get(
        "agent",
      );
      refuseSystemAgent(currentConfig(api), viewer, agent);
      if (!agent) {
        sendJson(res, 400, {
          error: "Missing required agent query parameter.",
        });
        return;
      }
      sendJson(res, 200, { stories: store.stories(agent, PAGE) });
    },
  );
}
