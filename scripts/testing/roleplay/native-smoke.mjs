/**
 * Real embedded host + real Kazusa handlers, with only synthetic data and a
 * loopback fake model. No private world, provider credentials, or paid model.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repo = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const root = await realpath(
  await mkdtemp(path.join(tmpdir(), "kazusa-roleplay-native-")),
);
const output = path.join(repo, "exports/roleplay-native-tools-smoke");
await mkdir(output, { recursive: true });
const wiki = path.join(root, "shared/wiki");
const character = `---\nname: Alice Lin\nhome: cafe\nknown:\n  everyone: knows\ncustom: USER_FRONTMATTER_KEPT\n---\n# Alice Lin\n\nAlice enjoys the [[cafe|old label]] and knows [[bob]].\n\n## Private voice\nKnown by: alice\n\nI get excited about tiny things. USER_FINAL_SECTION_KEPT\n`;
const memory = "# Memory\n\nMy own words about [[bob]]. USER_MEMORY_KEPT\n";
const files = {
  "shared/wiki/characters/alice.md": character,
  "shared/wiki/characters/bob.md":
    "---\nname: Bob Chen\nhome: cafe\nknown:\n  everyone: knows\n---\n# Bob Chen\n\nA friend who likes lunch.\n",
  "shared/wiki/concepts/cafe.md":
    "---\nplace_id: cafe\nname: Corner Cafe\nknown:\n  everyone: knows\n---\n# Corner Cafe\n\nA cheerful little cafe.\n",
  "workspaces/alice/MEMORY.md": memory,
  "workspaces/bob/MEMORY.md": "# Memory\n",
};
for (const [name, text] of Object.entries(files)) {
  const target = path.join(root, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
}
const actions = [
  [
    "send_message",
    { sessionKey: "chat:direct:bob", messages: ["See you for lunch!"] },
  ],
  [
    "start_task",
    {
      type: "eating",
      description: "enjoying a sandwich",
      where: "cafe",
      duration: 30,
      afterwards: { energy: "not-a-transition" },
    },
  ],
  [
    "start_task",
    {
      type: "eating",
      description: "enjoying a sandwich",
      where: "cafe",
      duration: 30,
      afterwards: {},
    },
  ],
  ["remember", { about: "me", note: "Meet Bob for lunch.", on: "2026-11-26" }],
];
const captures = [];
const server = createServer(async (req, res) => {
  try {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    captures.push(body);
    await writeFile(
      path.join(output, "wire-requests.json"),
      JSON.stringify(captures, null, 2) + "\n",
    );
    const i = captures.length - 1;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const tool = actions[i];
    const delta = tool
      ? {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: `smoke_${i}`,
              type: "function",
              function: { name: tool[0], arguments: JSON.stringify(tool[1]) },
            },
          ],
        }
      : { role: "assistant", content: "NO_REPLY" };
    const base = {
      id: `local_${i}`,
      object: "chat.completion.chunk",
      created: 1,
      model: "roleplay-smoke",
    };
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
    );
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 2000, completion_tokens: 50, total_tokens: 2050 } })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
const config = {
  agents: {
    ownership: "explicit",
    defaults: {
      workspace: path.join(root, "workspaces"),
      skipBootstrap: true,
      model: { primary: "local-smoke/roleplay-smoke" },
      compaction: { enabled: false },
      heartbeat: { every: "0m" },
      timeoutSeconds: 90,
    },
    entries: {
      alice: { workspace: path.join(root, "workspaces/alice") },
      bob: { workspace: path.join(root, "workspaces/bob") },
    },
  },
  models: {
    providers: {
      "local-smoke": {
        baseUrl: endpoint,
        api: "openai-completions",
        apiKey: "local-synthetic-only",
        models: [
          {
            id: "roleplay-smoke",
            name: "Synthetic local model",
            contextWindow: 64000,
            maxTokens: 4096,
          },
        ],
      },
    },
  },
  tools: {
    profile: "minimal",
    deny: ["group:sessions", "message", "gateway"],
    alsoAllow: ["talk", "send_message", "start_task", "remember"],
    toolSearch: false,
    codeMode: { enabled: false },
  },
  plugins: {
    allow: ["kazusa", "openai"],
    slots: { contextEngine: "kazusa", memory: "none" },
    load: { paths: [path.join(repo, "apps/kazusa/plugins/kazusa")] },
    entries: {
      kazusa: {
        enabled: true,
        config: {
          user: { id: "user:tester", name: "Local Tester" },
          perception: { maxModelCalls: 8 },
          clock: { startAt: "2026-11-26T12:00:00Z", speed: 1 },
          stage: { defaultOnstage: false, cast: ["alice"] },
          taskman: {
            supervisor: {
              enabled: true,
              intervalMs: 600000,
              maxAgentsPerTick: 1,
            },
          },
          memory: {
            wikiDir: wiki,
            embedding: { provider: "no-such-local-key", model: "none" },
          },
        },
      },
    },
  },
  skills: {
    allowBundled: ["kazusa:no-bundled-skills"],
    load: { watch: false },
  },
  gateway: {
    mode: "local",
    port: 18997,
    auth: { mode: "token", token: "local-synthetic-smoke-token" },
  },
};
const configPath = path.join(root, "openclaw.json");
await writeFile(configPath, JSON.stringify(config, null, 2));
console.log(`Synthetic smoke world: ${root}`);
const child = spawn(
  process.execPath,
  [
    path.join(repo, "node_modules/openclaw/openclaw.mjs"),
    "gateway",
    "run",
    "--port",
    "18997",
    "--bind",
    "loopback",
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      OPENCLAW_CONFIG_PATH: configPath,
      OPENCLAW_STATE_DIR: path.join(root, ".state"),
      OPENCLAW_NO_RESPAWN: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let logs = "";
child.stdout.on("data", (d) => (logs += d));
child.stderr.on("data", (d) => (logs += d));
const timer = setTimeout(() => child.kill("SIGTERM"), 120000);
try {
  let status;
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => {
      status = { code, signal };
      resolve(status);
    }),
  );
  const until = Date.now() + 90000;
  while (captures.length < actions.length + 1 && !status && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 250));
  // Allow the room-event turn to settle after its last streamed completion.
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(status, undefined, logs.slice(-9000));
  child.kill("SIGTERM");
  await exited;
  await writeFile(path.join(output, "runtime.log"), logs);
  assert.ok(
    captures.length >= actions.length + 1,
    "Expected four native tool calls and a final completion",
  );
  const first = captures[0];
  const text = first.messages
    .filter((m) => ["system", "developer"].includes(m.role))
    .map((m) => m.content)
    .join("\n");
  const expectedCard = character
    .replace("[[cafe|old label]]", "Corner Cafe")
    .replace("[[bob]]", "Bob Chen");
  assert.ok(
    text.includes(expectedCard.trimEnd()),
    "Full authored wiki page must survive",
  );
  const expectedMemory = memory.replace("[[bob]]", "Bob Chen").trimEnd();
  const firstContext = first.messages.find(
    (message) => message.role === "user",
  );
  assert.ok(
    !text.includes("USER_MEMORY_KEPT"),
    "Mutable memory entered system text",
  );
  assert.ok(
    firstContext?.content.includes(expectedMemory),
    "Full authored memory must be the first context message",
  );
  for (const capture of captures.slice(1, actions.length + 1)) {
    assert.deepEqual(
      capture.messages.slice(0, first.messages.length),
      first.messages,
      "Opening context changed during the tool loop",
    );
    assert.deepEqual(
      capture.tools,
      first.tools,
      "Unchanged tool schemas drifted",
    );
  }
  assert.ok(
    !/Current model identity|Tooling|Workspace Files|OpenClaw|SCHALE Office Duty/u.test(
      text,
    ),
    "Host boilerplate leaked into system text",
  );
  assert.deepEqual(
    first.tools.map((t) => t.function.name).sort(),
    ["talk", "send_message", "start_task", "remember"].sort(),
  );
  for (const [i, [name]] of actions.entries()) {
    const call = captures[i + 1].messages
      .flatMap((m) => m.tool_calls ?? [])
      .findLast((t) => t.function.name === name);
    const result = captures[i + 1].messages.find(
      (m) => m.role === "tool" && m.tool_call_id === call?.id,
    );
    assert.ok(result, `Missing native ${name} result in continuation`);
    assert.ok(
      !/"(?:isError|error)"\s*:/u.test(JSON.stringify(result)),
      JSON.stringify(result),
    );
  }
  assert.match(
    captures[2].messages.findLast((m) => m.role === "tool").content,
    // Kazusa validates desire transitions itself (the schema only says they
    // are strings) and names the valid ones.
    /Task not started: invalid afterwards:.*"low→full"/su,
    "The deliberately invalid activity must be rejected",
  );
  assert.match(
    captures[3].messages.findLast((m) => m.role === "tool").content,
    /Started eating/u,
    "A rejected activity must not block its corrected retry",
  );
  assert.ok(
    captures.every((r) =>
      r.messages.every(
        (m) =>
          !/OpenClaw runtime context|\d{2}:\d{2} (?:PST|PDT|UTC)\]/u.test(
            typeof m.content === "string" ? m.content : "",
          ),
      ),
    ),
    "Generic runtime context or automatic timestamp leaked",
  );
  assert.ok(
    captures[1].messages
      .filter((m) => m.role === "user")
      .every((m) => !JSON.stringify(m.content).includes("See you for lunch!")),
    "A current-turn send was echoed back as historical chat",
  );
  const savedMemory = await readFile(
    path.join(root, "workspaces/alice/MEMORY.md"),
    "utf8",
  );
  assert.ok(
    savedMemory.includes("Meet Bob for lunch."),
    "Native remember did not persist the plan",
  );
  await writeFile(
    path.join(output, "full-prompt.txt"),
    first.messages
      .map(
        (m) =>
          `===== ${m.role.toUpperCase()} =====\n${typeof m.content === "string" ? m.content : JSON.stringify(m.content, null, 2)}`,
      )
      .join("\n\n") +
      "\n\n===== TOOLS =====\n" +
      JSON.stringify(first.tools, null, 2) +
      "\n",
  );
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        status: "passed",
        syntheticWorld: root,
        provider: endpoint,
        requests: captures.length,
        mainLoopRequests: actions.length + 1,
        additionalFollowupRequests: captures.length - actions.length - 1,
        tools: first.tools.map((t) => t.function.name),
        checks: [
          "full authored page",
          "readable wiki names",
          "authored memory",
          "no host system boilerplate",
          "original messaging and task tool names",
          "native tool-loop continuations",
          "rejected activity can be corrected",
          "durable plan",
        ],
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "PASS: actual provider payload, native tool loop, and persisted memory.",
  );
} finally {
  await writeFile(path.join(output, "runtime.log"), logs);
  clearTimeout(timer);
  child.kill("SIGTERM");
  await new Promise((resolve) => server.close(resolve));
}
