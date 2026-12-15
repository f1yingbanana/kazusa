#!/usr/bin/env node
/**
 * Gives every character a recording of their voice from a MediaWiki voice-line
 * page (bluearchive.wiki's `<Name>/audio`), in two steps:
 *
 * - `fetch <world>` reads each workspace's wiki page, takes the line named
 *   `--line` (`Gachaget`, the self-introduction: long and in their usual voice),
 *   keeps the original in `.cache/voices/<wiki host>/<File>` (git-ignored, or
 *   `--cache`) and writes `<world>/art-sources/voices/voices.json`: per id the
 *   wiki, page, file, line and its words (`ja`, `en`) and how long it plays.
 *   The page is `art-sources/portraits/<id>.json`'s `source.given`, else the
 *   id's first word, capitalised. Ids with no such line are listed under
 *   `missing` with why. Picks made by hand, in `voices/_by-hand.json`
 *   (`{ "<id>": { wiki, file, page?, line?, ja?, en?, why } }`, or
 *   `{ "<id>": { line, page?, why } }` for another row of the wiki's page, or
 *   `{ "<id>": { none: why } }` for someone nobody voices), are fetched too
 *   and win over the wiki's line.
 * - `lines <world> <id>` lists every line on their page with how long it
 *   plays, longest first, to choose another.
 * - `place <voices.json> <world>...` writes each pick to
 *   `<world>/workspaces/<id>/voice/reference.wav` (mono 16-bit WAVE at the
 *   original's rate, through ffmpeg) and sets `voice.json`'s `recording` to
 *   `{ source: "recording", file }`, keeping the rest of the file. Ids with no
 *   workspace in a world are skipped. `--keep` leaves a recording already
 *   there alone.
 *
 * A re-run reads the cache and fetches only what is missing.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AGENT = "kazusa-voices/1.0 (character voice import)";
const WIKI = "https://bluearchive.wiki/w";
const WORKERS = 4;

async function get(url, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { "User-Agent": AGENT } });
      if (response.ok) return response;
      if (attempt >= tries || (response.status < 500 && response.status !== 429))
        throw new Error(`${response.status} for ${url}`);
    } catch (error) {
      if (attempt >= tries) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
  }
}

const api = (wiki, query) =>
  `${wiki.replace(/\/$/, "")}/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...query })}`;

/** A wiki page's wikitext, or undefined when there is no such page. */
async function wikitext(wiki, page) {
  const data = await (
    await get(api(wiki, { action: "parse", page, prop: "wikitext", redirects: "1" }))
  ).json();
  return data.parse?.wikitext;
}

/** `<p>a<br>b</p><p>c</p>` → `a\nb\nc`. */
const words = (cell) =>
  cell
    .replace(/^\s*lang="[^"]*"\s*\|/, "")
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<\/p>\s*<p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n+/g, "\n")
    .trim();

/** Every row of a voice-line table: name, file and the words in each language. */
export function voiceLines(text) {
  const lines = [];
  for (const row of text.split(/\n\|-/)) {
    const cells = row
      .split(/\n\|\s?/)
      .slice(1)
      .map((cell) => cell.trim());
    const at = cells.findIndex((cell) => /\[\[File:[^\]]+\.(ogg|mp3|wav)/i.test(cell));
    if (at < 1) continue;
    const file = cells[at].match(/\[\[File:([^\]|]+)/i)[1].trim();
    lines.push({
      line: cells[at - 1],
      file,
      ja: words(cells[at + 1] ?? ""),
      en: words(cells[at + 2] ?? ""),
    });
  }
  return lines;
}

function pageOf(world, id) {
  const plan = path.join(world, "art-sources", "portraits", `${id}.json`);
  const given = existsSync(plan)
    ? JSON.parse(readFileSync(plan, "utf8")).source?.given
    : undefined;
  return given || id[0].toUpperCase() + id.split("-")[0].slice(1);
}

const cacheDir = (cache, wiki) => {
  const url = new URL(wiki);
  return path.join(cache, url.host + url.pathname.replace(/\/w\/?$/, "").replace(/\//g, "_"));
};

/** The original, from the cache or else the wiki. */
async function original(cache, wiki, file) {
  const dir = cacheDir(cache, wiki);
  const out = path.join(dir, file);
  if (existsSync(out)) return out;
  const data = await (
    await get(api(wiki, { action: "query", titles: `File:${file}`, prop: "imageinfo", iiprop: "url" }))
  ).json();
  const url = data.query?.pages?.[0]?.imageinfo?.[0]?.url;
  if (!url) throw new Error(`no file ${file} on ${wiki}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(out, Buffer.from(await (await get(url)).arrayBuffer()));
  return out;
}

const seconds = (file) =>
  Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])
      .toString()
      .trim(),
  );

async function pool(items, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

async function fetchAll(world, { cache, line }) {
  const dir = path.join(world, "art-sources", "voices");
  mkdirSync(dir, { recursive: true });
  const byHandFile = path.join(dir, "_by-hand.json");
  const byHand = existsSync(byHandFile) ? JSON.parse(readFileSync(byHandFile, "utf8")) : {};
  const ids = readdirSync(path.join(world, "workspaces")).filter((id) =>
    existsSync(path.join(world, "workspaces", id, "MEMORY.md")),
  );
  const voices = {};
  const missing = {};
  await pool(ids, async (id) => {
    try {
      const hand = byHand[id];
      if (hand?.none) {
        missing[id] = { why: hand.none, by: "hand" };
        console.log(`${id}: none by hand`);
        return;
      }
      if (hand?.file) {
        const file = await original(cache, hand.wiki, hand.file);
        voices[id] = { ...hand, by: "hand", seconds: seconds(file) };
        console.log(`${id}: by hand ${hand.file}`);
        return;
      }
      const page = hand?.page ?? `${pageOf(world, id)}/audio`;
      const want = hand?.line ?? line;
      const text = await wikitext(WIKI, page);
      if (!text) {
        missing[id] = { page, why: "no page" };
        console.log(`${id}: no page ${page}`);
        return;
      }
      const lines = voiceLines(text);
      const pick = lines.find((l) => l.line.toLowerCase() === want.toLowerCase());
      if (!pick) {
        missing[id] = { page, why: `no ${want} line (${lines.length} lines)` };
        console.log(`${id}: no ${want} on ${page}`);
        return;
      }
      const file = await original(cache, WIKI, pick.file);
      voices[id] = {
        wiki: WIKI,
        page,
        ...pick,
        by: hand?.line ? "hand" : "wiki",
        ...(hand?.why ? { why: hand.why } : {}),
        seconds: seconds(file),
      };
      console.log(`${id}: ${pick.file} ${voices[id].seconds.toFixed(1)} s`);
    } catch (error) {
      missing[id] = { why: String(error.message ?? error) };
      console.log(`${id}: failed ${error.message ?? error}`);
    }
  });
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  const out = path.join(dir, "voices.json");
  writeFileSync(out, `${JSON.stringify({ line, voices: sorted(voices), missing: sorted(missing) }, null, 1)}\n`);
  console.log(`\n${Object.keys(voices).length} voices, ${Object.keys(missing).length} missing → ${out}`);
}

/** Every line on a character's page with how long it plays, longest first. */
async function listLines(world, id, { cache }) {
  const page = `${pageOf(world, id)}/audio`;
  const text = await wikitext(WIKI, page);
  if (!text) throw new Error(`no page ${page}`);
  const lines = voiceLines(text);
  await pool(lines, async (l) => {
    try {
      l.seconds = seconds(await original(cache, WIKI, l.file));
    } catch {
      l.seconds = 0;
    }
  });
  for (const l of lines.sort((a, b) => b.seconds - a.seconds))
    console.log(`${l.seconds.toFixed(1).padStart(5)} s  ${l.line}  ${l.ja.replace(/\n/g, " ")}  | ${l.en.replace(/\n/g, " ")}`);
}

function placeAll(plan, worlds, { cache, keep }) {
  const { voices } = JSON.parse(readFileSync(plan, "utf8"));
  for (const world of worlds) {
    let placed = 0;
    for (const [id, voice] of Object.entries(voices)) {
      const workspace = path.join(world, "workspaces", id);
      if (!existsSync(workspace)) continue;
      const dir = path.join(workspace, "voice");
      const wav = path.join(dir, "reference.wav");
      if (keep && existsSync(wav)) continue;
      mkdirSync(dir, { recursive: true });
      const source = path.join(cacheDir(cache, voice.wiki), voice.file);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", source, "-ac", "1", "-c:a", "pcm_s16le", "-map_metadata", "-1", wav]);
      const settings = path.join(dir, "voice.json");
      const current = existsSync(settings) ? JSON.parse(readFileSync(settings, "utf8")) : {};
      const { style, voices: picks = {} } = current;
      writeFileSync(
        settings,
        `${JSON.stringify({ ...(style ? { style } : {}), recording: { source: "recording", file: voice.file }, voices: picks }, null, 2)}\n`,
      );
      placed++;
    }
    console.log(`${world}: ${placed} recordings`);
  }
}

const [command, ...rest] = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === "--keep") flags.keep = true;
  else if (rest[i].startsWith("--")) flags[rest[i].slice(2)] = rest[++i];
  else args.push(rest[i]);
}
const options = {
  cache: flags.cache ?? path.join(ROOT, ".cache", "voices"),
  line: flags.line ?? "Gachaget",
  keep: flags.keep ?? false,
};
if (command === "lines" && args.length === 2) await listLines(path.resolve(args[0]), args[1], options);
else if (command === "fetch" && args.length === 1) await fetchAll(path.resolve(args[0]), options);
else if (command === "place" && args.length >= 2)
  placeAll(path.resolve(args[0]), args.slice(1).map((w) => path.resolve(w)), options);
else {
  console.error("usage: voices.mjs fetch <world> | lines <world> <id> | place <voices.json> <world>... [--keep] [--cache dir] [--line Gachaget]");
  process.exit(1);
}
