import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EPISODE_SILENCE_MS, lineCost, tailStart } from "../chunks.ts";
import { heardAs } from "../conversations.ts";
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

export interface BenchConfig {
  /** Closed chunks of the conversation kept in the tail (`tailStart`). */
  readonly tailChunks: number;
  /** Passive recall's token budget. */
  readonly budget: number;
  /** Overrides `findEpisodes`'s cosine floor and episode count. */
  readonly limits?: EpisodeQuery["limits"];
  /** Sim minutes of quiet that close a text chat's chunk (default 12 h). */
  readonly textSilenceMinutes?: number;
  /**
   * The vector query carries the tail's last this many lines before the
   * stimulus (default 0: the stimulus alone). Keywords search the stimulus.
   */
  readonly queryTailLines?: number;
  /** The tail also holds the last this many minutes of lines. */
  readonly hotMinutes?: number;
  /** At most this many tokens of tail, newest first. */
  readonly hotTokens?: number;
  /** Use vectors (default true). */
  readonly vectors?: boolean;
  /** Line hits rank too (default true). */
  readonly lineHits?: boolean;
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
}

export type Fixture = Record<string, string>;

/** Query texts a run wanted and the fixture lacked (for `embed`). */
const MISSING = new Set<string>();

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
    chat: scenario.chats.find((chat) => chat.id === scenario.stimulus.chat)!,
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
 * What the turn searches with: the stimulus as its delivery reads, since every
 * earlier line was read before.
 */
function saidTo(
  messages: readonly MessageDelivery[],
  scenario: Scenario,
): string {
  const stimulus = messages.find((m) => m.id === `${scenario.id}:stimulus`)!;
  return `${stimulus.senderName}: ${heardAs(stimulus.params)}`;
}

interface Prepared {
  readonly store: MessageStore;
  readonly messages: readonly MessageDelivery[];
  readonly query: string;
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
    if (!vector) missing.push(text);
    return vector ? [{ hash: key, vector }] : [];
  });
  store.addChunkVectors(MODEL, vectors, through);
  const query = saidTo(messages, scenario);
  if (!vectorOf(fixture, query)) missing.push(query);
  return { store, messages, query, missing };
}

/** One scenario's turn: its tail, then what passive recall brings. */
export async function runScenario(
  scenario: Scenario,
  config: BenchConfig,
  fixture: Fixture = loadFixture(),
) {
  const { store, messages, query } = await prepare(
    scenario,
    fixture,
    config.textSilenceMinutes,
  );
  const { reader, stimulus } = scenario;
  const byId = new Map(messages.map((m) => [m.id, m]));
  const after = tailStart(store, stimulus.chat, config.tailChunks);
  // The tail: what follows the kept chunks, and (hot) the last minutes of
  // lines, newest first until the cap.
  const inChat = messages.filter(
    (m) =>
      m.chatId === stimulus.chat &&
      m.audience.includes(reader) &&
      m.id !== `${scenario.id}:stimulus`,
  );
  const wanted = inChat.filter(
    (m) =>
      m.sequence > after ||
      (config.hotMinutes !== undefined &&
        m.timestamp >= T0 - config.hotMinutes * MINUTE),
  );
  const kept: MessageDelivery[] = [];
  let tailCost = 0;
  for (const m of [...wanted].reverse()) {
    tailCost += lineCost(m);
    if (config.hotTokens !== undefined && tailCost > config.hotTokens) break;
    kept.unshift(m);
  }
  const tail = kept;
  const text = query;
  // As `mentionsIn` over the wiki: people by name, and the scenario's pages
  // by name or alias.
  const mentions = (name: string) =>
    new RegExp(
      `\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
      "i",
    ).test(text);
  const named = [
    ...Object.entries(NAMES)
      .filter(
        ([id, name]) =>
          id !== reader && id !== stimulus.sender && mentions(name),
      )
      .map(([id, name]) => ({ id, names: [name] })),
    ...(scenario.pages ?? [])
      .filter((page) => [page.name, ...(page.aliases ?? [])].some(mentions))
      .map((page) => ({
        id: page.id,
        names: [page.name, ...(page.aliases ?? [])],
      })),
  ];
  const lastLines = config.queryTailLines
    ? tail
        .slice(-config.queryTailLines)
        .map((m) => `${m.senderName}: ${heardAs(m.params)}`)
    : [];
  const vectorText = [...lastLines, text].join("\n");
  const vector =
    config.vectors === false ? undefined : vectorOf(fixture, vectorText);
  if (config.vectors !== false && !vector) MISSING.add(vectorText);
  const episodes = findEpisodes(
    store,
    reader,
    {
      texts: [text],
      entities: named,
      seeds: [{ id: stimulus.sender, names: [NAMES[stimulus.sender] ?? ""] }],
      hidden: { ids: [...tail.map((m) => m.id), `${scenario.id}:stimulus`] },
      recency: { now: T0, since: T0 - 72 * HOUR, halfLifeMs: 24 * HOUR },
      ...(vector ? { vectors: { model: MODEL, byText: [vector] } } : {}),
      ...(config.limits ? { limits: config.limits } : {}),
      units: {
        ...(config.lineHits === false ? { lines: false } : {}),
      },
    },
    config.budget,
  );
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
    leaks: [...shown].filter((id) => unheard.has(textOf(id))).length,
    missed: neededIds
      .filter((m) => !shown.has(m.id))
      .map((m) => String(m.params.text)),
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
        `precision ${s.recalled ? (s.relevantRecalled / s.recalled).toFixed(2) : "-"}`.padEnd(
          15,
        ),
        `tokens ${Math.round(s.tailTokens / s.scenarios)}+${Math.round(s.recalledTokens / s.scenarios)}`,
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
      for (const silence of [undefined, 60])
        for (const text of (await prepare(scenario, fixture, silence)).missing)
          missing.add(text);
    // The query texts the settings worth comparing ask for.
    for (const tailChunks of [0, 2])
      for (const queryTailLines of [0, 2, 4, 8])
        for (const scenario of SCENARIOS)
          await runScenario(
            scenario,
            {
              tailChunks,
              budget: 1500,
              textSilenceMinutes: 60,
              queryTailLines,
            },
            fixture,
          );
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
      const { store, messages, query } = await prepare(scenario, fixture);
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
