// Scores replayed speech calls with the code that would have run them: each
// call is parsed by that checkout's `conversations.ts` (its repairs too, where
// it has them), turned into bubbles as delivery would, and written out one row
// per call; a run with no speech call gets one row with its closing text.
//
// Usage: node score.mjs <rows.jsonl> <out.jsonl> <variant>=<conversations.ts> ...
//   rows: {runId, agentId, variant, sample, calls: [{name, arguments}], closing}
//   e.g. old=/tmp/main-conversations.ts new=<worktree>/apps/kazusa/plugins/kazusa/src/messaging/conversations.ts
//   (an older file: `git show main:<path>`, its relative imports made absolute)
import fs from "node:fs";

const [, , rowsPath, outPath, ...pairs] = process.argv;
const code = {};
for (const pair of pairs) {
  const [variant, file] = pair.split("=");
  code[variant] = await import(file);
}
/** Every mood a portrait set may have: a face is taken off a line either way. */
const MOODS = (process.env.MOODS ?? "happy,sad,angry,annoyed,smug,neutral,calm,excited,surprised,worried,flustered,laughing,shy,sleepy,determined,teasing,panicked,pouting,scared,mischievous,content").split(",");
const SPEECH = new Set(["speak", "send_message"]);
const MAX_LINES = Number(process.env.MAX_LINES ?? 9);

function reason(error, args) {
  const issues = error.issues.map((i) => `${i.path.join(".")}:${i.code}`);
  if (issues.some((i) => i.startsWith("sessionKey:")))
    return args?.sessionKey === undefined ? "missing-sessionKey" : "bad-sessionKey";
  if (issues.some((i) => i.startsWith("to."))) return "bad-id";
  if (issues.some((i) => /^(messages|text)/.test(i))) return "bad-speech-shape";
  return `other:${issues.join(",")}`;
}

function score(C, name, argumentsText) {
  let args;
  try {
    args = JSON.parse(argumentsText ?? "");
  } catch {
    return { ok: false, reason: "unparseable" };
  }
  const aloud = name === "speak";
  const made = aloud ? C.speakSchema : C.sendMessageSchema;
  const schema = typeof made === "function" ? made(15) : made;
  const listShape = typeof C.repairSpeechArguments === "function";
  const input = listShape ? C.repairSpeechArguments(args) : args;
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: reason(parsed.error, input) };
  const raw = listShape ? parsed.data.messages : C.lines(parsed.data.text);
  // The tool's cap on lines (`messaging.maxBubbles`, 9 by default).
  if (!listShape && raw.length > MAX_LINES) return { ok: false, reason: "too-many-lines" };
  if (listShape && C.stillWrapped(raw)) return { ok: false, reason: "speech-markup" };
  const bubbles = C.tidyBubbles(raw, aloud).map((line) => C.written(line, MOODS, aloud));
  const kept = aloud ? bubbles.filter((b) => !("sticker" in b)) : bubbles;
  if (!kept.length)
    return { ok: false, reason: bubbles.length ? "speak-sticker" : "speak-empty" };
  return { ok: true, bubbles: kept };
}

const out = fs.createWriteStream(outPath);
for (const line of fs.readFileSync(rowsPath, "utf8").split("\n")) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  const C = code[row.variant];
  if (!C) continue;
  const head = { runId: row.runId, ...(row.key ? { key: row.key } : {}), agentId: row.agentId, variant: row.variant, sample: row.sample };
  const calls = row.calls.filter((c) => SPEECH.has(c.name));
  for (const c of calls)
    out.write(
      `${JSON.stringify({ ...head, step: c.step, name: c.name, args: c.arguments, ...score(C, c.name, c.arguments) })}\n`,
    );
  if (!calls.length) out.write(`${JSON.stringify({ ...head, name: null, closing: row.closing })}\n`);
}
out.end();
