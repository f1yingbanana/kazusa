#!/usr/bin/env node
/**
 * Direct provider replay; tools are definitions only and are never executed.
 * node scripts/testing/roleplay/compare.mjs [--run] [--repeats 2] [--out DIR]
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { createHash } from "node:crypto";
import { roleplayRequest } from "./prompt.mjs";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const args = process.argv.slice(2);
const option = (key, fallback) =>
  args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const execute = args.includes("--run");
const repeats = Number(option("--repeats", "1"));
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5)
  throw Error("repeats must be 1–5");
const out = path.resolve(
  option("--out", path.join(ROOT, "exports/roleplay-first-test")),
);
const source = path.resolve(
  option(
    "--source",
    path.join(ROOT, "scripts/testing/state-lab/corpus/lab-2026-11-17.jsonl"),
  ),
);
const world = path.resolve(
  option("--world", path.join(ROOT, "apps/kazusa/world")),
);
const cfg = JSON.parse(readFileSync(path.join(world, "openclaw.json"), "utf8"));
const provider = cfg.models?.providers?.isoquant;
if (!provider?.baseUrl || !provider.models?.[0]?.id)
  throw Error("No configured isoquant model.");
const endpoint = new URL(
  provider.baseUrl.replace(/\/$/u, "") + "/chat/completions",
);
if (endpoint.username || endpoint.password || endpoint.search)
  throw Error("Endpoint must not contain credentials or query parameters.");
const model = option("--model", provider.models[0].id);
const template = readFileSync(
  new URL("./roleplay-first.md", import.meta.url),
  "utf8",
);
const lines = readFileSync(source, "utf8").trim().split("\n");
const specs = [
  { id: "koyuki-broken-promise", line: 5, expectedName: "Koyuki Kurosaki" },
  { id: "yuuka-kept-promise", line: 9, expectedName: "Yuuka Hayase" },
  { id: "koyuki-breakfast-banter", line: 44, expectedName: "Koyuki Kurosaki" },
];
mkdirSync(out, { recursive: true });
const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const cases = [];
const markdown = (body) =>
  body.messages
    .map((m, i) => `## ${i + 1}. ${m.role}\n\n${m.content}`)
    .join("\n\n");
for (const spec of specs) {
  const capture = JSON.parse(lines[spec.line - 1]);
  if (!capture.body?.tools?.every((t) => typeof t?.function?.name === "string"))
    throw Error("Incomplete captured tools.");
  const projected = roleplayRequest(capture.body, template);
  if (projected.name !== spec.expectedName)
    throw Error(`Unexpected character at source line ${spec.line}.`);
  const inference = {
    model,
    stream: false,
    tool_choice: "auto",
    max_completion_tokens: 4096,
    reasoning_effort: "low",
  };
  const baseline = {
    ...inference,
    messages: capture.body.messages,
    tools: capture.body.tools,
  };
  const clean = {
    ...inference,
    messages: projected.body.messages,
    tools: capture.body.tools,
  };
  if (sha(baseline.tools) !== sha(clean.tools))
    throw Error("Tools changed across arms.");
  const info = {
    ...spec,
    character: projected.name,
    source,
    capturedAt: capture.at,
    capturedModel: capture.body.model,
    testModel: model,
    toolCount: baseline.tools.length,
    toolsSha256: sha(clean.tools),
    baselineChars: baseline.messages.reduce((n, m) => n + m.content.length, 0),
    cleanChars: clean.messages.reduce((n, m) => n + m.content.length, 0),
  };
  cases.push({ info, baseline, clean });
  for (const [arm, body] of Object.entries({ baseline, clean })) {
    writeFileSync(
      path.join(out, `${spec.id}.${arm}.request.json`),
      JSON.stringify(body, null, 2) + "\n",
    );
    writeFileSync(
      path.join(out, `${spec.id}.${arm}.prompt.md`),
      `# ${projected.name}: ${arm}\n\nFrozen historical replay; not a live-world turn. Tool definitions are in the adjacent request JSON.\n\n${markdown(body)}\n`,
    );
  }
}
const manifest = {
  createdAt: new Date().toISOString(),
  endpoint: endpoint.href,
  model,
  repeats,
  toolExecution: false,
  cases: cases.map((c) => c.info),
  limitations: [
    "Historical full HTTP captures from the state lab; not the redacted v2 SQLite diagnostics.",
    "The source was captured on November 17; its simulation clock is November 5.",
    "Both arms use the same current configured DeepSeek model, parameters and full captured tool definitions.",
    "The clean arm removes procedural skills and past tool-call digest, cleans source metadata, foregrounds existing state and keeps autobiographical/dialogue evidence.",
    "No supplied scenes, remembered events or feelings are generated or rewritten. Location options are moved to tool routing context.",
    "A few independent initial completions measure a prompt response, not multi-day drift or successful tool execution.",
  ],
};
writeFileSync(
  path.join(out, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      out,
      execute,
      cases: manifest.cases.map((c) => ({
        id: c.id,
        character: c.character,
        baselineChars: c.baselineChars,
        cleanChars: c.cleanChars,
        toolCount: c.toolCount,
      })),
    },
    null,
    2,
  ),
);
if (!execute) process.exit(0);
const envFile = path.join(world, ".state/.env");
const env = { ...parseEnv(readFileSync(envFile, "utf8")), ...process.env };
let key = provider.apiKey;
if (typeof key !== "string")
  throw Error(
    "This replay requires the configured inline or environment API key.",
  );
key = key.replace(/\$\{([^}]+)\}/gu, (_all, name) => env[name] ?? "");
if (key.startsWith("env:")) key = env[key.slice(4)];
if (!key || key.includes("REDACTED"))
  throw Error("Configured provider key is unavailable.");
// Capture actual outbound bodies through the same undici boundary the lab uses.
process.env.KAZUSA_LLM_LOG = path.join(out, "wire-requests.jsonl");
await import("../../llm-capture.mjs");
const results = [];
const jobs = [];
for (let repetition = 1; repetition <= repeats; repetition++)
  for (const c of cases) {
    // Reverse arm order every other repetition to reduce ordering effects.
    for (const arm of repetition % 2
      ? ["baseline", "clean"]
      : ["clean", "baseline"])
      jobs.push({ c, arm, repetition });
  }
async function worker() {
  for (;;) {
    const job = jobs.shift();
    if (!job) return;
    const { c, arm, repetition } = job;
    const started = Date.now();
    const id = `${c.info.id}.${arm}.${repetition}`;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(c[arm]),
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok)
        throw Error(`Provider returned HTTP ${response.status}`);
      const data = await response.json();
      const choice = data.choices?.[0];
      if (
        !choice ||
        !["stop", "tool_calls", "function_call"].includes(choice.finish_reason)
      )
        throw Error("Completion did not finish normally.");
      const result = {
        id,
        case: c.info.id,
        arm,
        repetition,
        elapsedMs: Date.now() - started,
        response: data,
      };
      results.push(result);
      writeFileSync(
        path.join(out, `${id}.response.json`),
        JSON.stringify(result, null, 2) + "\n",
      );
      console.log(
        JSON.stringify({
          id,
          elapsedMs: result.elapsedMs,
          finish: choice.finish_reason,
          tools: (choice.message?.tool_calls ?? []).map(
            (t) => t.function?.name,
          ),
          usage: data.usage,
        }),
      );
    } catch (error) {
      const result = {
        id,
        case: c.info.id,
        arm,
        repetition,
        elapsedMs: Date.now() - started,
        error: error instanceof Error ? error.message : "Request failed",
      };
      results.push(result);
      writeFileSync(
        path.join(out, `${id}.response.json`),
        JSON.stringify(result, null, 2) + "\n",
      );
      console.log(JSON.stringify(result));
    }
  }
}
await Promise.all([worker(), worker()]);
results.sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(
  path.join(out, "results.json"),
  JSON.stringify(results, null, 2) + "\n",
);
if (results.some((r) => r.error)) process.exitCode = 1;
