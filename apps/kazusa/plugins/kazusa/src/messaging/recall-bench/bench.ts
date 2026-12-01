import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DIALOGUE } from "../../context-engine/config.ts";
import { EPISODE_SILENCE_MS, lineCost, tailOf, tailStart } from "../chunks.ts";
import { heardAs } from "../conversations.ts";
import { MemoryIndex, personalScope, WORLD_SCOPE } from "../../memory/index.ts";
import {
  ACTIVE_RECALL,
  recollect,
  type ChatReader,
  type RecallMode,
} from "../../memory/recollect.ts";
import { renderOnYourMind } from "../../memory/render.ts";
import {
  brainRequest,
  searchConcerns,
  type RetrievalRequest,
} from "../../memory/retrieve.ts";
import { findEpisodes, type EpisodeQuery } from "../episodes.ts";
import { openMessageDatabase, type MessageStore } from "../message-database.ts";
import type { MessageDelivery } from "../messaging.ts";
import {
  BACKGROUND,
  NAMES,
  SCENARIOS,
  type Chat,
  type Kind,
  type Scenario,
} from "./scenarios.ts";
import { materializeWiki, SECRET_PAGE } from "./wiki.ts";

/**
 * The engineered recall benchmark (chat-context-migration.md §4): each scenario
 * in its own database, cut into chunks as the Gateway cuts them, then the
 * turn's tail and passive recall as the brain gets them. Vectors come from
 * `vectors.json` (by text hash), so it runs offline; `embed` fills it.
 */

export const MODEL = "openai/text-embedding-3-small";
const FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "vectors.json",
);
const T0 = Date.parse("2026-11-20T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** What a run changes from the shipped settings (`DIALOGUE`). */
export interface BenchConfig {
  /** Closed chunks of the conversation kept in the tail. */
  readonly tailChunks?: number;
  /** The tail's last minutes of lines. */
  readonly hotMinutes?: number;
  /** The tail's cap in tokens. */
  readonly hotTokens?: number;
  /** Passive recall's token budget. */
  readonly budget?: number;
  /** Cuts and the episode count (`findEpisodes`'s `limits`). */
  readonly limits?: EpisodeQuery["limits"];
  /** Sim minutes of quiet that close a text chat's chunk. */
  readonly textSilenceMinutes?: number;
  /** Search the moment in its context too (default true, as shipped). */
  readonly contextVector?: boolean;
  /** Use vectors (default true). */
  readonly vectors?: boolean;
  /** Line hits rank too (default true). */
  readonly lineHits?: boolean;
  /** Which signals rank (`findEpisodes`'s `units`), links and neighbours too. */
  readonly units?: EpisodeQuery["units"];
  /** On your mind's allowance in tokens (`MIND_TOKENS`). */
  readonly mindTokens?: number;
  /** Show whole entities, not what bears on the moment (`inFocus`). */
  readonly whole?: boolean;
  /** Recall settings beyond the episodes' (`RecallMode`). */
  readonly mode?: Omit<RecallMode, "episodes">;
}

export interface KindScore {
  scenarios: number;
  needed: number;
  found: number;
  viaTail: number;
  recalled: number;
  relevantRecalled: number;
  tailTokens: number;
  recalledTokens: number;
  /** Lines the reader never heard that came back. Must stay 0. */
  leaks: number;
  /** Episodes recalled, and those holding a needed or related line. */
  episodes: number;
  relevantEpisodes: number;
  /** Needed wiki text (§6), and how much of it On your mind showed. */
  wikiNeeded: number;
  wikiFound: number;
  /** On your mind, in tokens. */
  mindTokens: number;
}

export type Fixture = Record<string, string>;

/** Texts a run wanted and the fixture lacked (for `embed`). */
const MISSING = new Set<string>();

/** Texts the last `runBench` wanted and `vectors.json` lacked. */
export const missingVectors = (): string[] => [...MISSING];

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

export function loadFixture(): Fixture {
  return existsSync(FIXTURE)
    ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as { vectors: Fixture })
        .vectors
    : {};
}

const vectorOf = (fixture: Fixture, text: string): Float32Array | undefined => {
  const encoded = fixture[hash(text)];
  if (!encoded) return undefined;
  const bytes = Buffer.from(encoded, "base64");
  return new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
};

/** Who hears a line: the chat's members present at its minute. */
const audienceAt = (chat: Chat, minute: number): string[] =>
  chat.members.filter(
    (member) =>
      (chat.joins?.[member] ?? -Infinity) <= minute &&
      (chat.leaves?.[member] ?? Infinity) > minute,
  );

/** A scenario's messages, in order, read by everyone who heard them. */
function messagesOf(scenario: Scenario): MessageDelivery[] {
  const lines = [...BACKGROUND, ...scenario.chats].flatMap((chat) =>
    chat.lines.map((line, i) => ({ chat, line, i })),
  );
  lines.push({
    chat: [...scenario.chats, ...BACKGROUND].find(
      (chat) => chat.id === scenario.stimulus.chat,
    )!,
    line: [0, scenario.stimulus.sender, scenario.stimulus.text],
    i: -1,
  });
  lines.sort((a, b) => a.line[0] - b.line[0]);
  return lines.map(
    ({ chat, line: [minute, sender, text, extra], i }, sequence) => {
      const at = T0 + minute * MINUTE;
      const audience = audienceAt(chat, minute);
      return {
        id: i < 0 ? `${scenario.id}:stimulus` : `${chat.id}:${i}`,
        sequence: sequence + 1,
        sender,
        senderName: NAMES[sender] ?? sender,
        chatId: chat.id,
        audience,
        params: { requestId: `${chat.id}:${i}`, text, ...extra },
        timestamp: at,
        copies: audience.map((agentId) => ({
          agentId,
          sessionKey: `agent:${agentId}:chat:${chat.id}`,
          role: agentId === sender ? ("assistant" as const) : ("user" as const),
          messageId: `x:${chat.id}:${i}:${agentId}`,
          published: true,
          notified: true,
          ...(agentId === sender ? {} : { readAt: at + 1 }),
        })),
      };
    },
  );
}

/**
 * What the turn searches with, as the brain gets it: the stimulus delivered as
 * Perception words a line (every earlier line was read before), then read back
 * through `brainRequest`: who sent it is a seed, and `searchConcerns` reads its
 * words for keywords, and with who said it for vectors, as chat chunks are
 * embedded.
 */
function request(
  messages: readonly MessageDelivery[],
  scenario: Scenario,
): RetrievalRequest {
  const stimulus = messages.find((m) => m.id === `${scenario.id}:stimulus`)!;
  const prompt = `- [${stimulus.senderName} \`${stimulus.sender}\` Fri 2026-11-20 12:00] (chat:${stimulus.chatId}): ${heardAs(stimulus.params)}`;
  return brainRequest({ agentId: scenario.reader, prompt, now: T0 });
}

const saidTo = (
  messages: readonly MessageDelivery[],
  scenario: Scenario,
): { readonly text: string; readonly named: string } =>
  searchConcerns(request(messages, scenario))[0];

/** On your mind's allowance (`memory.maxTokens`). */
const MIND_TOKENS = 8_000;
/** As memory renders: characters / 4. */
const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

interface Prepared {
  readonly store: MessageStore;
  /** The reader's wiki, every passage embedded from the fixture. */
  readonly index: MemoryIndex;
  /** Removes the wiki's folder; the index rereads it until then. */
  readonly done: () => void;
  readonly messages: readonly MessageDelivery[];
  /** The stimulus's words, and as it is embedded (`Name: words`). */
  readonly query: string;
  readonly queryNamed: string;
  /** Chunk and query texts with no vector in the fixture. */
  readonly missing: readonly string[];
}

export async function prepare(
  scenario: Scenario,
  fixture: Fixture,
  textSilenceMinutes?: number,
): Promise<Prepared> {
  const store = openMessageDatabase({
    path: ":memory:",
    ...(textSilenceMinutes === undefined
      ? {}
      : {
          silence: {
            inPerson: EPISODE_SILENCE_MS.inPerson,
            text: textSilenceMinutes * MINUTE,
          },
        }),
  });
  const messages = messagesOf(scenario);
  for (const message of messages) await store.register(message.id, message);
  store.closeQuiet(T0);
  const { texts, through } = store.pendingChunks(MODEL, 10_000);
  const missing: string[] = [];
  const vectors = texts.flatMap(({ hash: key, text }) => {
    const vector = vectorOf(fixture, text);
    if (!vector) {
      missing.push(text);
      MISSING.add(text);
    }
    return vector ? [{ hash: key, vector }] : [];
  });
  store.addChunkVectors(MODEL, vectors, through);
  const { text: query, named: queryNamed } = saidTo(messages, scenario);
  // The reader's wiki, as the Gateway indexes it: every passage of every
  // page they may read, embedded.
  const root = materializeWiki(scenario);
  const index = new MemoryIndex({
    worldDir: path.join(root, "world"),
    workspaceDir: (agentId) => path.join(root, "agents", agentId),
    model: MODEL,
    worldRefreshMs: Number.MAX_SAFE_INTEGER,
  });
  index.world();
  index.personal(scenario.reader);
  const passages = index.unembedded(
    [WORLD_SCOPE, personalScope(scenario.reader)],
    100_000,
  );
  index.addVectors(
    passages.flatMap((text) => {
      const vector = vectorOf(fixture, text);
      return vector ? [[text, [...vector]] as const] : [];
    }),
  );
  for (const text of [query, queryNamed, ...passages])
    if (!vectorOf(fixture, text)) {
      missing.push(text);
      MISSING.add(text);
    }
  return {
    store,
    index,
    done: () => rmSync(root, { recursive: true, force: true }),
    messages,
    query,
    queryNamed,
    missing,
  };
}

/** One scenario's turn: its tail, then what passive recall brings. */
export async function runScenario(
  scenario: Scenario,
  config: BenchConfig,
  fixture: Fixture = loadFixture(),
) {
  const { store, index, done, messages, query, queryNamed } = await prepare(
    scenario,
    fixture,
    config.textSilenceMinutes,
  );
  const { reader, stimulus } = scenario;
  const byId = new Map(messages.map((m) => [m.id, m]));
  // The tail, as `Messaging.recentLines` builds it.
  const after = tailStart(
    store,
    stimulus.chat,
    config.tailChunks ?? DIALOGUE.tailClosedChunks,
  );
  const tail = tailOf(
    messages.filter(
      (m) =>
        m.chatId === stimulus.chat &&
        m.audience.includes(reader) &&
        m.id !== `${scenario.id}:stimulus`,
    ),
    after,
    T0,
    {
      minutes: config.hotMinutes ?? DIALOGUE.tailMinutes,
      maxTokens: config.hotTokens ?? DIALOGUE.tailTokens,
    },
  );
  // As passive recall runs in the brain prefetch (`recollect`): the wiki and
  // the chats on the same concerns, the stimulus named for the chats and
  // plain for the wiki, and (with a tail) the moment in its context.
  const useVectors = config.vectors !== false;
  const named = useVectors ? vectorOf(fixture, queryNamed) : undefined;
  const plain = useVectors ? vectorOf(fixture, query) : undefined;
  if (useVectors && !named) MISSING.add(queryNamed);
  if (useVectors && !plain) MISSING.add(query);
  const contextText =
    useVectors && config.contextVector !== false && tail.length
      ? [
          ...tail
            .slice(-DIALOGUE.episodeContextLines)
            .map((m) => `${m.senderName}: ${heardAs(m.params)}`),
          queryNamed,
        ].join("\n")
      : undefined;
  const contextVector = contextText
    ? vectorOf(fixture, contextText)
    : undefined;
  if (contextText && !contextVector) MISSING.add(contextText);
  const hidden = {
    ids: [...tail.map((m) => m.id), `${scenario.id}:stimulus`],
  };
  const chats: ChatReader = (agentId, chatQuery, options) =>
    findEpisodes(
      store,
      agentId,
      {
        ...chatQuery,
        hidden,
        limits: { ...chatQuery.limits, ...config.limits },
        units: {
          ...(config.lineHits === false ? { lines: false } : {}),
          ...config.units,
        },
      },
      options?.budget,
    );
  // Active recall (`query`): the tool's settings, one embedding of the words
  // they chose, whole entities shown, as `recall` returns them.
  const queryVector = scenario.query
    ? vectorOf(fixture, scenario.query)
    : undefined;
  if (scenario.query && !queryVector) MISSING.add(scenario.query);
  const { entities, episodes } = scenario.query
    ? recollect(
        index,
        chats,
        { agentId: reader, stimulus: scenario.query, now: T0 },
        queryVector
          ? { model: MODEL, named: [queryVector], plain: [queryVector] }
          : undefined,
        { ...ACTIVE_RECALL, ...config.mode },
      )
    : recollect(
        index,
        chats,
        request(messages, scenario),
        named || plain || contextVector
          ? {
              model: MODEL,
              named: [named],
              plain: [plain],
              ...(contextVector ? { extra: [contextVector] } : {}),
            }
          : undefined,
        {
          episodes: {
            count: DIALOGUE.episodeCount,
            tokens: config.budget ?? DIALOGUE.episodeTokens,
            fade: {
              hours: DIALOGUE.episodeHours,
              halfLifeHours: DIALOGUE.episodeHalfLifeHours,
            },
          },
          ...config.mode,
        },
      );
  const mind = renderOnYourMind(entities, {
    maxTokens: config.mindTokens ?? MIND_TOKENS,
    estimate: estimateTokens,
    nameOf: (id) => index.world().pages.get(id)?.name,
    ...(config.whole || scenario.query ? {} : { focus: { now: T0 } }),
  }).text;
  done();
  const recalled = episodes.flatMap((e) => e.lines.map((l) => l.id));
  const textOf = (id: string) => String(byId.get(id)?.params.text ?? "");
  const needed = new Set(scenario.needed);
  const relevant = new Set([...scenario.needed, ...(scenario.related ?? [])]);
  const unheard = new Set(scenario.unheard ?? []);
  const shown = new Set([...tail.map((m) => m.id), ...recalled]);
  const tailIds = new Set(tail.map((m) => m.id));
  const neededIds = messages.filter((m) => needed.has(String(m.params.text)));
  return {
    id: scenario.id,
    kind: scenario.kind,
    needed: neededIds.length,
    found: neededIds.filter((m) => shown.has(m.id)).length,
    viaTail: neededIds.filter((m) => tailIds.has(m.id)).length,
    recalled: recalled.length,
    relevantRecalled: recalled.filter((id) => relevant.has(textOf(id))).length,
    tailTokens: tail.reduce((sum, m) => sum + lineCost(m), 0),
    recalledTokens: recalled.reduce(
      (sum, id) => sum + lineCost(byId.get(id)!),
      0,
    ),
    // Any line outside the reader's audience, and the fixture's own list.
    leaks:
      [...shown].filter(
        (id) =>
          unheard.has(textOf(id)) || !byId.get(id)?.audience.includes(reader),
      ).length +
      (mind.includes(SECRET_PAGE.text) || mind.includes(SECRET_PAGE.summary)
        ? 1
        : 0),
    // What the wiki needed, found in what was rendered (§6).
    wikiNeeded: scenario.neededWiki?.length ?? 0,
    wikiFound: (scenario.neededWiki ?? []).filter((needed) =>
      mind.includes(needed),
    ).length,
    mindTokens: estimateTokens(mind),
    mind,
    missed: [
      ...neededIds
        .filter((m) => !shown.has(m.id))
        .map((m) => String(m.params.text)),
      ...(scenario.neededWiki ?? []).filter((needed) => !mind.includes(needed)),
    ],
    /** Each episode's chat and how many of its lines were relevant. */
    episodes: episodes.map((e) => ({
      chatId: e.chatId,
      lines: e.lines.length,
      relevant: e.lines.filter((l) => relevant.has(textOf(l.id))).length,
    })),
  };
}

export async function runBench(
  config: BenchConfig,
  scenarios: readonly Scenario[] = SCENARIOS,
): Promise<Record<Kind | "all", KindScore>> {
  const fixture = loadFixture();
  MISSING.clear();
  const scores = {} as Record<Kind | "all", KindScore>;
  for (const scenario of scenarios) {
    const result = await runScenario(scenario, config, fixture);
    for (const key of [scenario.kind, "all"] as const) {
      const s = (scores[key] ??= {
        scenarios: 0,
        needed: 0,
        found: 0,
        viaTail: 0,
        recalled: 0,
        relevantRecalled: 0,
        tailTokens: 0,
        recalledTokens: 0,
        leaks: 0,
        episodes: 0,
        relevantEpisodes: 0,
        wikiNeeded: 0,
        wikiFound: 0,
        mindTokens: 0,
      });
      s.scenarios += 1;
      s.needed += result.needed;
      s.found += result.found;
      s.viaTail += result.viaTail;
      s.recalled += result.recalled;
      s.relevantRecalled += result.relevantRecalled;
      s.tailTokens += result.tailTokens;
      s.recalledTokens += result.recalledTokens;
      s.leaks += result.leaks;
      s.episodes += result.episodes.length;
      s.wikiNeeded += result.wikiNeeded;
      s.wikiFound += result.wikiFound;
      s.mindTokens += result.mindTokens;
      s.relevantEpisodes += result.episodes.filter(
        (e) => e.relevant > 0,
      ).length;
    }
  }
  return scores;
}

/** A row per kind: needed found, recalled precision, average tokens. */
export function table(scores: Record<string, KindScore>): string {
  return Object.entries(scores)
    .map(([kind, s]) =>
      [
        kind.padEnd(12),
        `found ${s.found}/${s.needed}`.padEnd(14),
        `tail ${s.viaTail}`.padEnd(8),
        // Beyond the tail: what recall had to find, and found.
        `beyond ${s.found - s.viaTail}/${s.needed - s.viaTail}`.padEnd(13),
        `precision ${s.recalled ? (s.relevantRecalled / s.recalled).toFixed(2) : "-"}`.padEnd(
          15,
        ),
        `wiki ${s.wikiFound}/${s.wikiNeeded}`.padEnd(10),
        `tokens ${Math.round(s.tailTokens / s.scenarios)}+${Math.round(s.recalledTokens / s.scenarios)}`,
        `mind ${Math.round(s.mindTokens / s.scenarios)}`,
        s.leaks ? `LEAKS ${s.leaks}` : "",
      ].join(" "),
    )
    .join("\n");
}

/**
 * `embed`: embeds every chunk and query text the scenarios make that the
 * fixture lacks, with the world's OpenRouter key (run from a world folder with
 * OPENCLAW_STATE_DIR set). `sweep`: prints the benchmark across settings.
 */
async function main(command: string | undefined): Promise<void> {
  if (command === "embed") {
    const { resolveApiKeyForProvider } =
      await import("openclaw/plugin-sdk/agent-runtime");
    const { openAiEmbedder } = await import("../../memory/embeddings.ts");
    const embedder = openAiEmbedder({
      baseUrl: "https://openrouter.ai/api/v1",
      model: MODEL,
      apiKey: async () =>
        (await resolveApiKeyForProvider({ provider: "openrouter" }))?.apiKey,
    });
    const fixture = loadFixture();
    const missing = new Set<string>();
    for (const scenario of SCENARIOS)
      for (const silence of [undefined, 60]) {
        const prepared = await prepare(scenario, fixture, silence);
        prepared.done();
        for (const text of prepared.missing) missing.add(text);
      }
    // The query texts the shipped settings and a few variants ask for.
    for (const config of [
      {},
      { tailChunks: 0, hotMinutes: 0 },
    ] as BenchConfig[])
      for (const scenario of SCENARIOS)
        await runScenario(scenario, config, fixture);
    for (const text of MISSING) missing.add(text);
    const texts = [...missing];
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64);
      const vectors = await embedder.embed(batch);
      batch.forEach((text, j) => {
        fixture[hash(text)] = Buffer.from(
          Float32Array.from(vectors[j]).buffer,
        ).toString("base64");
      });
    }
    writeFileSync(
      FIXTURE,
      `${JSON.stringify({ model: MODEL, vectors: fixture })}\n`,
    );
    console.log(
      `embedded ${texts.length}, fixture holds ${Object.keys(fixture).length}`,
    );
    return;
  }
  if (command === "explain") {
    const fixture = loadFixture();
    for (const id of process.argv.slice(3)) {
      const scenario = SCENARIOS.find((s) => s.id === id)!;
      const {
        store,
        done,
        messages,
        queryNamed: query,
      } = await prepare(scenario, fixture);
      done();
      const needed = new Set(
        messages
          .filter((m) => scenario.needed.includes(String(m.params.text)))
          .map((m) => m.id),
      );
      const [near] = store.nearestChunks(
        scenario.reader,
        MODEL,
        [vectorOf(fixture, query)!],
        { limit: 10, since: T0 - 72 * HOUR },
      );
      console.log(`\n${id}: ${query.slice(0, 90)}`);
      for (const hit of near ?? [])
        console.log(
          `  ${hit.score.toFixed(3)} ${hit.chunk.ids.some((x) => needed.has(x)) ? "NEEDED" : "      "} ${hit.chunk.chatId.padEnd(18)} ${String(messages.find((m) => m.id === hit.chunk.ids[0])?.params.text).slice(0, 60)}`,
        );
    }
    return;
  }
  if (command === "show") {
    const config = { tailChunks: Number(process.argv[3] ?? 0), budget: 1000 };
    console.log(table(await runBench(config)));
    for (const scenario of SCENARIOS) {
      const r = await runScenario(scenario, config);
      if (r.missed.length)
        console.log(
          `${r.id}: missed ${r.missed.map((t) => t.slice(0, 50)).join(" | ")}`,
        );
    }
  }
}

if (import.meta.main) await main(process.argv[2]);
