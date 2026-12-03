#!/usr/bin/env node
// Embeds texts with the live world's own embedding model and key
// (openai/text-embedding-3-small, the model the world's memory uses), into a
// local cache keyed by sha1 of the text. Usage:
//   OPENCLAW_STATE_DIR=<world>/.state OPENCLAW_CONFIG_PATH=<world>/openclaw.json \
//     node embed.mjs <texts.json> <cache.sqlite>
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [, , input, cacheFile] = process.argv;
const texts = JSON.parse(readFileSync(input, "utf8"));
const db = new DatabaseSync(cacheFile);
db.exec("CREATE TABLE IF NOT EXISTS vectors (hash TEXT PRIMARY KEY, vec BLOB)");
const has = db.prepare("SELECT 1 FROM vectors WHERE hash = ?");
const put = db.prepare(
  "INSERT OR REPLACE INTO vectors (hash, vec) VALUES (?, ?)",
);
const sha = (t) => createHash("sha1").update(t).digest("hex");

const missing = [...new Set(texts)].filter((t) => !has.get(sha(t)));
if (!missing.length) process.exit(0);

const { resolveApiKeyForProvider } =
  await import("openclaw/plugin-sdk/agent-runtime");
const apiKey = (await resolveApiKeyForProvider({ provider: "openai" }))?.apiKey;
if (!apiKey) throw new Error("No openai key in the world's auth profiles.");

const BATCH = 256;
let done = 0;
for (let i = 0; i < missing.length; i += BATCH) {
  const batch = missing.slice(i, i + BATCH).map((t) => t.slice(0, 6000));
  let response;
  for (let attempt = 0; attempt < 4; attempt++) {
    response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: "text-embedding-3-small", input: batch }),
    });
    if (response.ok) break;
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  if (!response.ok)
    throw new Error(
      `Embeddings failed: HTTP ${response.status} ${await response.text()}`,
    );
  const { data } = await response.json();
  db.exec("BEGIN");
  for (const { index, embedding } of data)
    put.run(
      sha(missing[i + index]),
      Buffer.from(new Float32Array(embedding).buffer),
    );
  db.exec("COMMIT");
  done += batch.length;
}
console.error(`embedded ${done} texts`);
