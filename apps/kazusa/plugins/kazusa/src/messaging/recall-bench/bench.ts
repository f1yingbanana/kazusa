import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lineCost, tailStart } from "../chunks.ts";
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
/** `Name: words` lines as just the words. */
const unnamed = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.slice(line.indexOf(": ") + 2))
    .join("\n");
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
  /** Use vectors (default true). */
  readonly vectors?: boolean;
  /** Embed what was said without who said it (chunks and query). */
  readonly stripNames?: boolean;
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
}

export type Fixture = Record<string, string>;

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
  return lines.map(({ chat, line: [minute, sender, text], i }, sequence) => {
    const at = T0 + minute * MINUTE;
    const audience = audienceAt(chat, minute);
    return {
      id: i < 0 ? `${scenario.id}:stimulus` : `${chat.id}:${i}`,
      sequence: sequence + 1,
      sender,
      senderName: NAMES[sender] ?? sender,
      chatId: chat.id,
      audience,
      params: { requestId: `${chat.id}:${i}`, text },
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
  });
}

/** What was said since the reader last spoke there, newest first. */
function saidTo(
  messages: readonly MessageDelivery[],
  scenario: Scenario,
): string {
  const chat = messages.filter((m) => m.chatId === scenario.stimulus.chat);
  const lastOwn = chat.findLastIndex((m) => m.sender === scenario.reader);
  return chat
    .slice(lastOwn + 1)
    .reverse()
    .map((m) => `${m.senderName}: ${m.params.text}`)
    .join("\n");
}

interface Prepared {
  readonly store: MessageStore;
  readonly messages: readonly MessageDelivery[];
  readonly query: string;
  /** Chunk and query texts with no vector in the fixture. */
  readonly missing: readonly string[];
}

async function prepare(
  scenario: Scenario,
  fixture: Fixture,
  strip = false,
): Promise<Prepared> {
  const store = openMessageDatabase({ path: ":memory:" });
  const messages = messagesOf(scenario);
  for (const message of messages) await store.register(message.id, message);
  store.closeQuiet(T0);
  const { texts, through } = store.pendingChunks(MODEL, 10_000);
  const missing: string[] = [];
  const vectors = texts.flatMap(({ hash: key, text: raw }) => {
    const text = strip ? unnamed(raw) : raw;
    const vector = vectorOf(fixture, text);
    if (!vector) missing.push(text);
    return vector ? [{ hash: key, vector }] : [];
  });
  store.addChunkVectors(MODEL, vectors, through);
  const said = saidTo(messages, scenario);
  const query = strip ? unnamed(said) : said;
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
    config.stripNames,
  );
  const { reader, stimulus } = scenario;
  const byId = new Map(messages.map((m) => [m.id, m]));
  const after = tailStart(store, stimulus.chat, config.tailChunks);
  const tail = messages.filter(
    (m) =>
      m.chatId === stimulus.chat &&
      m.sequence > after &&
      m.audience.includes(reader) &&
      m.id !== `${scenario.id}:stimulus`,
  );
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
  const vector = config.vectors === false ? undefined : vectorOf(fixture, text);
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
      ...(config.lineHits === false ? { units: { lines: false } } : {}),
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
      for (const strip of [false, true])
        for (const text of (await prepare(scenario, fixture, strip)).missing)
          missing.add(text);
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
  if (command === "sweep") {
    const row = (label: string, s: KindScore) =>
      console.log(
        label.padEnd(58),
        `found ${s.found}/${s.needed} (${Math.round((s.found / s.needed) * 100)}%)`.padEnd(
          16,
        ),
        `precision ${(s.relevantRecalled / Math.max(1, s.recalled)).toFixed(2)}`,
        `tokens ${Math.round(s.tailTokens / s.scenarios)}+${Math.round(s.recalledTokens / s.scenarios)}`,
        s.leaks ? `LEAKS ${s.leaks}` : "",
      );
    for (const stripNames of [false, true])
      for (const tailChunks of [0, 2])
        for (const [floorName, limits] of [
          ["abs 0.3", { cosFloor: 0.3 }],
          ["abs 0.45", { cosFloor: 0.45 }],
          ["abs 0.55", { cosFloor: 0.55 }],
          ["rel 0.8", { cosFloor: 0.2, relativeFloor: 0.8 }],
          ["rel 0.9", { cosFloor: 0.2, relativeFloor: 0.9 }],
        ] as const)
          for (const maxEpisodes of [3, undefined])
            row(
              `names ${stripNames ? "out" : "in "} | tail ${tailChunks} | ${floorName} | ${maxEpisodes ? "≤3 chunks" : "1000 tokens"}`,
              (
                await runBench({
                  tailChunks,
                  budget: 1000,
                  stripNames,
                  limits: {
                    ...limits,
                    ...(maxEpisodes ? { maxEpisodes } : {}),
                  },
                })
              ).all,
            );
    return;
  }
  if (command === "explain") {
    const fixture = loadFixture();
    for (const id of process.argv.slice(3)) {
      const scenario = SCENARIOS.find((s) => s.id === id)!;
      const strip = process.env.STRIP === "1";
      const { store, messages, query } = await prepare(
        scenario,
        fixture,
        strip,
      );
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
