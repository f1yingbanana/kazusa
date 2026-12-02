#!/usr/bin/env node
/**
 * Drift and slop watch over a world's live chat, read straight from its message
 * database (`.state/kazusa/messages.sqlite`, read-only, safe while the Gateway
 * runs). Measured from each character's first lines, per character and per sim
 * hour:
 *
 * - Slop: the isoquant DeepSeek 1017 tics (lamps, minutes and clock times,
 *   clerks, ledgers, counting, 1900s-detective diction), per 100 words;
 * - Self-repetition: phrases (5-word shingles) a character already used in an
 *   earlier line of their own, and the phrases they repeat most;
 * - Drift: line length, vocabulary (cosine to their opening lines and to the
 *   voice lines on their character page) and slop, opening against latest.
 *
 * Usage: node scripts/chat-drift.mjs [--world apps/kazusa/world] [--out <dir>]
 * [--since <ISO or ms, real time>] [--opening 15] [--samples 4] [--json]
 *
 * `--since` picks the "latest" window by when lines were written (real time);
 * without it the latest window is the last sim hour that has lines. Writes
 * `drift.md` and `drift.json` to `--out` (default `exports/drift`).
 * `analyze-chats.mjs` does the corpus-wide day-over-day analysis of an export.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";

// ------------------------------------------------------------------ lexicon

/**
 * Known slop of isoquant DeepSeek 1017, by family. Each pattern counts every
 * match. Kept narrow: words a Kivotos student would rarely say unprompted.
 */
export const SLOP = {
  lamps: /\b(?:lamp(?:s|light|post|posts)?|lanterns?|wicks?|gas ?light)\b/gi,
  times:
    /\b(?:\d{1,2}:\d{2}|(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|ninety|\d+) minutes?|quarter (?:past|to)|half past|o'clock|on the dot|on the hour)\b/gi,
  clerks:
    /\b(?:clerks?|clerical|desk sergeants?|registrars?|bookkeep(?:er|ers|ing))\b/gi,
  ledgers:
    /\b(?:ledgers?|logbooks?|log books?|dockets?|tally|tallies|tallied|receipts?|invoices?|columns?|entries|in the book|on the books?)\b/gi,
  counting:
    /\b(?:count(?:s|ed|ing)?|recount(?:ed)?|(?:once|twice|three times|four times)|(?:first|second|third|fourth|fifth) (?:time|one|line|page))\b/gi,
  detective:
    /\b(?:the case|on the case|on record|for the record|off the record|the particulars|duly|evidently|indeed|i daresay|daresay|whereupon|precinct|gumshoe|dame|the matter at hand|the facts|testimony|statements?|alibi|inquir(?:e|y|ies)|noted|filed|file it|the latter|the former|nevertheless|a good deal|mind you|quite so|so to speak|i should think)\b/gi,
};
export const SLOP_FAMILIES = Object.keys(SLOP);

const WORD_RE = /[a-z]+(?:'[a-z]+)?/g;
const STOP = new Set(
  (
    "the and to a of in it is you that for on with i not at be this from but was have as are or if my we me so she he her his they them your out up all no just one what do can will an by there now when then into get go has had got its it's i'm don't that's you're we're " +
    "our us am did does how oh okay ok yeah yes like here too about"
  ).split(" "),
);
export const tokenize = (text) => text.toLowerCase().match(WORD_RE) ?? [];

/** Slop hits by family in `text`, with the words that matched. */
export function slopHits(text) {
  const hits = {};
  for (const [family, re] of Object.entries(SLOP)) {
    const found = text.match(re) ?? [];
    if (found.length) hits[family] = found.map((w) => w.toLowerCase());
  }
  return hits;
}

/** Content 5-word shingles of a line (stop words only don't count). */
export function shingles(text, n = 5) {
  const words = tokenize(text);
  const out = new Set();
  for (let i = 0; i + n <= words.length; i++) {
    const gram = words.slice(i, i + n);
    if (gram.filter((w) => !STOP.has(w)).length >= 2) out.add(gram.join(" "));
  }
  return out;
}

const bag = (texts) => {
  const counts = new Map();
  for (const t of texts)
    for (const w of tokenize(t))
      if (!STOP.has(w) && w.length > 2) counts.set(w, (counts.get(w) ?? 0) + 1);
  return counts;
};

export function cosine(a, b) {
  let dot = 0,
    na = 0,
    nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  if (!na || !nb) return 0;
  for (const [k, v] of a) dot += v * (b.get(k) ?? 0);
  return dot / Math.sqrt(na * nb);
}

// ------------------------------------------------------------------ reading

const SYSTEM_ACTION = /^leaves, heading (?:toward|to|for)\b/;

/** A character's lines: speech and actions, not stickers, guests or players. */
export function readLines(world) {
  const file = path.join(world, ".state/kazusa/messages.sqlite");
  if (!existsSync(file)) throw new Error(`No message database at ${file}.`);
  const db = new DatabaseSync(file, { readOnly: true });
  let rows;
  try {
    rows = db
      .prepare(
        `SELECT m.sequence, c.chat_id, m.sender, m.sender_name, m.timestamp, m.created_at, m.body
       FROM messages m JOIN chats c ON c.n = m.chat ORDER BY m.timestamp, m.sequence`,
      )
      .all();
  } finally {
    db.close();
  }
  const lines = [];
  for (const row of rows) {
    let body;
    try {
      body = JSON.parse(row.body);
    } catch {
      continue;
    }
    const params = body.params ?? {};
    const type = params.type ?? "speech";
    const text = typeof params.text === "string" ? params.text.trim() : "";
    if (!text || type === "sticker" || body.byPlayer) continue;
    // Guests, people and ARONA (who talks to the owner) aren't the cast.
    if (/^(?:guest:|user:)/.test(row.sender) || row.sender === "arona")
      continue;
    // Written by Kazusa when someone walks off, not by the character.
    if (type === "action" && SYSTEM_ACTION.test(text)) continue;
    lines.push({
      seq: row.sequence,
      chat: row.chat_id,
      sender: row.sender,
      name: row.sender_name,
      sim: row.timestamp,
      real: row.created_at,
      type,
      text,
    });
  }
  return lines;
}

/**
 * What characters said to themselves: the `monologue` argument of their tool
 * calls, from each agent's transcript (real time only; transcripts carry no sim
 * time). Read-only, so safe while the Gateway runs. What couldn't be read goes
 * in `problems`, one line per character, for the report to say.
 */
export function readMonologue(world, problems = []) {
  const agents = path.join(world, ".state/agents");
  if (!existsSync(agents)) return [];
  const out = [];
  for (const id of readdirSync(agents)) {
    if (id === "arona") continue;
    const file = path.join(agents, id, "agent/openclaw-agent.sqlite");
    if (!existsSync(file)) continue;
    let db;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const rows = db
        .prepare(
          `SELECT event_json, event_zstd, created_at FROM transcript_events
         WHERE event_zstd IS NOT NULL OR event_json LIKE '%"monologue"%' ORDER BY created_at, seq`,
        )
        .all();
      let unreadable = 0;
      for (const row of rows) {
        let content;
        try {
          const json =
            row.event_json ??
            zstdDecompressSync(row.event_zstd).toString("utf8");
          if (!json.includes('"monologue"')) continue;
          content = JSON.parse(json).message?.content;
        } catch {
          unreadable++;
          continue;
        }
        if (!Array.isArray(content)) continue;
        for (const part of content) {
          const text =
            part?.type === "toolCall" ? part.arguments?.monologue : undefined;
          if (typeof text === "string" && text.trim())
            out.push({
              sender: id,
              name: id,
              real: row.created_at,
              tool: part.name,
              text: text.trim(),
            });
        }
      }
      if (unreadable)
        problems.push(
          `${id}: ${unreadable} unreadable transcript rows skipped`,
        );
    } catch (error) {
      // A database mid-write or missing a table: this character is left out.
      problems.push(`${id}: not read (${error.message})`);
    } finally {
      db?.close();
    }
  }
  return out.sort((a, b) => a.real - b.real);
}

/**
 * The quoted lines under a character page's `## Voice examples` (or older `##
 * Speaking style…`).
 */
export function cardVoice(world, id) {
  const file = path.join(world, "shared/wiki/characters", `${id}.md`);
  if (!existsSync(file)) return "";
  const page = readFileSync(file, "utf8");
  const start = page.search(/^## (?:voice examples|speaking style)/im);
  if (start < 0) return "";
  const rest = page.slice(start).split("\n").slice(1).join("\n");
  const end = rest.search(/^## /m);
  return (end < 0 ? rest : rest.slice(0, end))
    .split("\n")
    .filter((l) => l.startsWith(">"))
    .map((l) => l.replace(/^>\s?/, ""))
    .join(" ");
}

// ------------------------------------------------------------------ measuring

const hourOf = (ms) => new Date(ms).toISOString().slice(0, 13) + ":00Z";
const round = (x, d = 2) => +x.toFixed(d);

/** Averages and rates over a set of annotated lines. */
function windowStats(lines) {
  let words = 0,
    slop = 0,
    withSlop = 0,
    repeats = 0;
  const families = Object.fromEntries(SLOP_FAMILIES.map((f) => [f, 0]));
  for (const l of lines) {
    words += l.words;
    const n = Object.values(l.slop).reduce((s, v) => s + v.length, 0);
    slop += n;
    if (n) withSlop++;
    for (const [f, v] of Object.entries(l.slop)) families[f] += v.length;
    if (l.repeated.length) repeats++;
  }
  const count = lines.length || 1;
  return {
    lines: lines.length,
    words: round(words / count, 1),
    slopPer100w: round((slop / Math.max(1, words)) * 100),
    pctWithSlop: round((withSlop / count) * 100, 1),
    pctRepeating: round((repeats / count) * 100, 1),
    families: Object.fromEntries(
      Object.entries(families).map(([f, v]) => [
        f,
        round((v / Math.max(1, words)) * 100),
      ]),
    ),
  };
}

/**
 * Marks each line, in order, with its words, slop and the phrases it repeats of
 * its speaker's earlier lines. Returns how often each speaker used each
 * phrase.
 */
export function annotate(lines) {
  const seen = new Map();
  const phraseUse = new Map();
  for (const l of lines) {
    const own = seen.get(l.sender) ?? new Set();
    seen.set(l.sender, own);
    const grams = shingles(l.text);
    l.words = tokenize(l.text).length;
    l.slop = slopHits(l.text);
    l.repeated = [...grams].filter((g) => own.has(g));
    for (const g of grams) {
      own.add(g);
      const key = `${l.sender}\u0000${g}`;
      phraseUse.set(key, (phraseUse.get(key) ?? 0) + 1);
    }
  }
  return phraseUse;
}

/** Earlier own phrases the given lines repeat, most repeated first. */
const repeatedIn = (lines) => {
  const counts = new Map();
  for (const l of lines)
    for (const g of l.repeated) counts.set(g, (counts.get(g) ?? 0) + 1);
  return [...counts]
    .map(([phrase, uses]) => ({ phrase, uses }))
    .sort((a, b) => b.uses - a.uses)
    .slice(0, 5);
};

const topPhrases = (phraseUse, id, min = 3) =>
  [...phraseUse]
    .filter(([k, n]) => n >= min && k.startsWith(`${id}\u0000`))
    .map(([k, n]) => ({ phrase: k.split("\u0000")[1], uses: n }))
    .sort((a, b) => b.uses - a.uses)
    .slice(0, 8);

/**
 * Per character and per hour, from each character's first lines. `since` (real
 * ms) picks the latest window; otherwise the last sim hour with lines.
 */
export function measure(lines, { opening = 15, since, card = () => "" } = {}) {
  const phraseUse = annotate(lines);
  const latestHour = lines.length ? hourOf(lines.at(-1).sim) : null;
  const inLatest = (l) =>
    since !== undefined ? l.real >= since : hourOf(l.sim) === latestHour;

  const hours = new Map();
  for (const l of lines) {
    const h = hourOf(l.sim);
    if (!hours.has(h)) hours.set(h, []);
    hours.get(h).push(l);
  }
  const byHour = [...hours].map(([hour, ls]) => ({
    hour,
    speakers: new Set(ls.map((l) => l.sender)).size,
    ...windowStats(ls),
  }));

  const bySender = new Map();
  for (const l of lines) {
    if (!bySender.has(l.sender)) bySender.set(l.sender, []);
    bySender.get(l.sender).push(l);
  }
  const characters = [];
  for (const [id, ls] of bySender) {
    const first = ls.slice(0, opening);
    const latest = ls.filter(inLatest);
    const openingBag = bag(first.map((l) => l.text));
    const voice = card(id);
    const voiceBag = bag([voice]);
    const latestBag = bag(latest.map((l) => l.text));
    const base = windowStats(first);
    const now = windowStats(latest);
    const phrases = topPhrases(phraseUse, id);
    const hourly = [...new Set(ls.map((l) => hourOf(l.sim)))].map((hour) => ({
      hour,
      ...windowStats(ls.filter((l) => hourOf(l.sim) === hour)),
    }));
    const c = {
      id,
      name: ls[0].name,
      lines: ls.length,
      opening: base,
      latest: now,
      // As many latest lines as the opening has, spread over the window: a
      // bigger bag shares more words with anything, so unequal sizes skew it.
      cosineLatestToOpening:
        latest.length && first.length
          ? round(
              cosine(
                bag(spread(latest, first.length).map((l) => l.text)),
                openingBag,
              ),
              3,
            )
          : null,
      cosineOpeningToCard: voice
        ? round(cosine(openingBag, voiceBag), 3)
        : null,
      cosineLatestToCard:
        voice && latest.length ? round(cosine(latestBag, voiceBag), 3) : null,
      topRepeats: phrases,
      latestRepeats: repeatedIn(latest),
      hourly,
      samples: latest,
    };
    c.flags = flags(c);
    characters.push(c);
  }
  characters.sort(
    (a, b) =>
      b.flags.length - a.flags.length || b.latest.lines - a.latest.lines,
  );
  return { latestHour, byHour, characters };
}

/**
 * The same for monologue, by real hour. A retried tool call repeats its
 * monologue word for word within moments: only the first counts.
 */
export function measureMonologue(items, { opening = 10, since } = {}) {
  const last = new Map();
  // Against the last one kept: a monologue said again every few minutes is
  // said again, not retried.
  const kept = items.filter((m) => {
    const prev = last.get(m.sender);
    const retry =
      prev && prev.text === m.text && m.real - prev.real < 5 * 60_000;
    if (!retry) last.set(m.sender, m);
    return !retry;
  });
  const phraseUse = annotate(kept);
  const latestHour = kept.length ? hourOf(kept.at(-1).real) : null;
  const inLatest = (m) =>
    since !== undefined ? m.real >= since : hourOf(m.real) === latestHour;
  const hours = new Map();
  for (const m of kept) {
    const h = hourOf(m.real);
    if (!hours.has(h)) hours.set(h, []);
    hours.get(h).push(m);
  }
  const byHour = [...hours].map(([hour, ms]) => ({
    hour,
    speakers: new Set(ms.map((m) => m.sender)).size,
    ...windowStats(ms),
  }));
  const bySender = new Map();
  for (const m of kept) {
    if (!bySender.has(m.sender)) bySender.set(m.sender, []);
    bySender.get(m.sender).push(m);
  }
  const characters = [...bySender].map(([id, ms]) => {
    const latest = ms.filter(inLatest);
    return {
      id,
      count: ms.length,
      opening: windowStats(ms.slice(0, opening)),
      latest: windowStats(latest),
      topRepeats: topPhrases(phraseUse, id),
      latestRepeats: repeatedIn(latest),
      samples: latest,
    };
  });
  characters.sort(
    (a, b) =>
      b.latest.pctRepeating - a.latest.pctRepeating ||
      b.latest.lines - a.latest.lines,
  );
  return { byHour, characters };
}

/** At most `n` items of `items`, evenly spaced, the last always among them. */
export function spread(items, n) {
  if (items.length <= n) return items;
  return Array.from(
    { length: n },
    (_, i) => items[Math.round(((i + 1) * items.length) / n) - 1],
  );
}

/**
 * Why a character looks to be drifting, opening against latest. Thresholds are
 * set from the 2026-11-26..28 run (46,740 lines): bag-of-words cosines between
 * small windows are low for everyone (median ~0.15), so vocabulary alone only
 * flags at the far end.
 */
export function flags(c) {
  const out = [];
  const { opening: o, latest: n } = c;
  if (n.lines < 8 || c.lines <= o.lines) return out;
  if (n.slopPer100w >= 2 && n.slopPer100w >= Math.max(o.slopPer100w, 0.6) * 2)
    out.push(`slop ${o.slopPer100w}→${n.slopPer100w}/100w`);
  if (n.pctRepeating >= 20)
    out.push(`repeats own phrases in ${n.pctRepeating}% of lines`);
  if (o.words && (n.words >= o.words * 1.8 || n.words <= o.words * 0.5))
    out.push(`line length ${o.words}→${n.words} words`);
  if (
    c.cosineLatestToOpening !== null &&
    n.lines >= 15 &&
    c.cosineLatestToOpening < 0.08
  )
    out.push(`vocabulary far from opening (cos ${c.cosineLatestToOpening})`);
  if (
    c.cosineLatestToCard !== null &&
    c.cosineOpeningToCard !== null &&
    n.lines >= 15 &&
    c.cosineLatestToCard < c.cosineOpeningToCard * 0.5
  )
    out.push(
      `further from card voice (cos ${c.cosineOpeningToCard}→${c.cosineLatestToCard})`,
    );
  const top = c.latestRepeats[0];
  if (top && top.uses >= 3)
    out.push(`"${top.phrase}" ×${top.uses} this window`);
  return out;
}

// ------------------------------------------------------------------ report

function pick(list, n) {
  if (list.length <= n) return list;
  const step = list.length / n;
  return Array.from({ length: n }, (_, i) => list[Math.floor(i * step)]);
}

export function report(
  result,
  { samples = 4, window, monologue, problems = [] },
) {
  const fmt = (s) =>
    `${s.lines} | ${s.words} | ${s.slopPer100w} | ${s.pctRepeating}%`;
  const md = [
    "# Chat drift",
    "",
    `Window: ${window}. Lines: ${result.characters.reduce((s, c) => s + c.lines, 0)} from ${result.characters.length} characters.`,
    "",
    "## By sim hour",
    "",
    "| Hour (UTC) | Speakers | Lines | Words/line | Slop/100w | Repeating | " +
      SLOP_FAMILIES.join(" | ") +
      " |",
    "| --- | ---: | ---: | ---: | ---: | ---: | " +
      SLOP_FAMILIES.map(() => "---:").join(" | ") +
      " |",
    ...result.byHour.map(
      (h) =>
        `| ${h.hour.slice(5, 16)} | ${h.speakers} | ${h.lines} | ${h.words} | ${h.slopPer100w} | ${h.pctRepeating}% | ${SLOP_FAMILIES.map((f) => h.families[f]).join(" | ")} |`,
    ),
    "",
    "## Characters (opening → latest window)",
    "",
    "Columns: lines | words/line | slop/100w | lines repeating an earlier own phrase.",
    "",
    "| Character | Opening | Latest | Cos latest→opening | Cos card (opening→latest) | Flags |",
    "| --- | --- | --- | ---: | --- | --- |",
    ...result.characters
      .filter((c) => c.latest.lines)
      .map(
        (c) =>
          `| ${c.name} | ${fmt(c.opening)} | ${fmt(c.latest)} | ${c.cosineLatestToOpening ?? "–"} | ${c.cosineOpeningToCard ?? "–"} → ${c.cosineLatestToCard ?? "–"} | ${c.flags.join("; ") || ""} |`,
      ),
    "",
    "## Most repeated own phrases",
    "",
    ...result.characters
      .filter((c) => c.topRepeats.length)
      .slice(0, 20)
      .map(
        (c) =>
          `- **${c.name}**: ${c.topRepeats
            .slice(0, 4)
            .map((p) => `"${p.phrase}" ×${p.uses}`)
            .join(", ")}`,
      ),
    "",
    ...(monologue ? monologueReport(monologue, samples, problems) : []),
    "## Samples from the latest window",
    "",
  ];
  for (const c of result.characters
    .filter((c) => c.samples.length)
    .slice(0, 12)) {
    md.push(
      `### ${c.name}${c.flags.length ? ` — ${c.flags.join("; ")}` : ""}`,
      "",
    );
    for (const l of pick(c.samples, samples)) {
      const marks = [
        ...Object.values(l.slop)
          .flat()
          .map((w) => `[${w}]`),
        ...(l.repeated.length ? [`[repeats: ${l.repeated[0]}]`] : []),
      ];
      const text = l.type === "action" ? `*${l.text}*` : l.text;
      md.push(
        `- ${new Date(l.sim).toISOString().slice(11, 16)} ${text.replace(/\s+/g, " ").slice(0, 300)} ${marks.join(" ")}`.trimEnd(),
      );
    }
    md.push("");
  }
  return md.join("\n");
}

function monologueReport(m, samples, problems = []) {
  const md = [
    "## Monologue (tool-call `monologue`, by real hour)",
    "",
    ...(problems.length
      ? [
          "**Incomplete:** some transcripts couldn't be read.",
          "",
          ...problems.map((problem) => `- ${problem}`),
          "",
        ]
      : []),
    "| Hour (UTC, real) | Characters | Monologues | Words | Slop/100w | Repeating |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...m.byHour
      .slice(-12)
      .map(
        (h) =>
          `| ${h.hour.slice(5, 16)} | ${h.speakers} | ${h.lines} | ${h.words} | ${h.slopPer100w} | ${h.pctRepeating}% |`,
      ),
    "",
    "Most self-repeating in the latest window (at least 4 monologues):",
    "",
  ];
  for (const c of m.characters
    .filter((c) => c.latest.lines >= 4)
    .slice(0, 10)) {
    md.push(
      `- **${c.id}**: ${c.latest.pctRepeating}% of ${c.latest.lines} repeat (opening ${c.opening.pctRepeating}%), slop ${c.opening.slopPer100w}→${c.latest.slopPer100w}/100w${
        c.latestRepeats.length
          ? `; ${c.latestRepeats
              .slice(0, 3)
              .map((p) => `"${p.phrase}" ×${p.uses}`)
              .join(", ")}`
          : ""
      }`,
    );
    for (const l of pick(c.samples, Math.min(2, samples)))
      md.push(`  - ${l.text.replace(/\s+/g, " ").slice(0, 240)}`);
  }
  md.push("");
  return md;
}

// ------------------------------------------------------------------ main

function parseArgs(argv) {
  const args = {
    world: "apps/kazusa/world",
    out: "exports/drift",
    opening: 15,
    samples: 4,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--world") args.world = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--opening") args.opening = Number(argv[++i]);
    else if (a === "--samples") args.samples = Number(argv[++i]);
    else if (a === "--json") args.json = true;
    else if (a === "--since") {
      const v = argv[++i];
      args.since = /^\d+$/.test(v) ? Number(v) : Date.parse(v);
      if (!Number.isFinite(args.since)) throw new Error(`Bad --since ${v}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const world = path.resolve(args.world);
  const lines = readLines(world);
  const cards = new Map();
  const card = (id) => {
    if (!cards.has(id)) cards.set(id, cardVoice(world, id));
    return cards.get(id);
  };
  const result = measure(lines, {
    opening: args.opening,
    since: args.since,
    card,
  });
  const problems = [];
  const monologue = measureMonologue(readMonologue(world, problems), {
    since: args.since,
  });
  for (const problem of problems) console.warn(`chat-drift: ${problem}`);
  const window =
    args.since !== undefined
      ? `lines written since ${new Date(args.since).toISOString()} (real time)`
      : `last sim hour ${result.latestHour ?? "(none)"}`;
  const out = path.resolve(args.out);
  mkdirSync(out, { recursive: true });
  const json = {
    world,
    window,
    generatedAt: new Date().toISOString(),
    byHour: result.byHour,
    characters: result.characters.map(({ samples, ...c }) => ({
      ...c,
      samples: samples.length,
    })),
    monologue: {
      incomplete: problems,
      byHour: monologue.byHour,
      characters: monologue.characters.map(({ samples, ...c }) => ({
        ...c,
        samples: samples.length,
      })),
    },
  };
  writeFileSync(
    path.join(out, "drift.json"),
    JSON.stringify(json, null, 2) + "\n",
  );
  const md = report(result, {
    samples: args.samples,
    window,
    monologue,
    problems,
  });
  writeFileSync(path.join(out, "drift.md"), md + "\n");
  if (args.json) console.log(JSON.stringify(json));
  else
    console.log(
      `${lines.length} lines; wrote ${path.join(out, "drift.md")} and drift.json`,
    );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
