/**
 * Native Gateway replays. --fake makes no external requests. --run forwards
 * only the selected v2 fixtures to the configured DeepSeek/Isoquant route.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdtemp,
  realpath,
  mkdir,
  readFile,
  writeFile,
  cp,
  symlink,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { randomUUID } from "node:crypto";
import { bundledSkillText } from "../../../apps/kazusa/plugins/kazusa/src/skill-text.ts";
const repo = path.resolve(import.meta.dirname, "../../..");
const args = process.argv.slice(2),
  option = (key, fallback) =>
    args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const fake = args.includes("--fake");
if (!fake && !args.includes("--run")) throw Error("Choose --fake or --run.");
const source = path.join(repo, "exports/roleplay-v3-evaluation");
const out = path.resolve(
  option("--out", path.join(repo, "exports/roleplay-native-tools-replay")),
);
let specs = JSON.parse(
  await readFile(path.join(source, "cases.json"), "utf8"),
).filter((s) => !args.includes("--case") || s.id === option("--case"));
if (args.includes("--skip-complete")) {
  const pending = [];
  for (const spec of specs) {
    let done = false;
    try {
      done =
        JSON.parse(
          await readFile(path.join(out, spec.id, "result.json"), "utf8"),
        ).nativeModelResponded === true;
    } catch {}
    if (!done) pending.push(spec);
  }
  specs = pending;
}
const world = path.join(repo, "apps/kazusa/world");
const cfg = JSON.parse(
  await readFile(path.join(world, "openclaw.json"), "utf8"),
);
const provider = cfg.models.providers.isoquant,
  model = provider.models[0].id;
const endpoint = provider.baseUrl.replace(/\/$/u, "") + "/chat/completions";
let key;
if (!fake) {
  const env = {
    ...parseEnv(await readFile(path.join(world, ".state/.env"), "utf8")),
    ...process.env,
  };
  key = provider.apiKey.replace(/\$\{([^}]+)\}/gu, (_a, n) => env[n] ?? "");
  if (key.startsWith("env:")) key = env[key.slice(4)];
  // Config apiKey can name a native stored profile rather than contain a key.
  process.env.OPENCLAW_STATE_DIR = path.join(world, ".state");
  process.env.OPENCLAW_CONFIG_PATH = path.join(world, "openclaw.json");
  const { findPersistedAuthProfileCredential } =
    await import("openclaw/plugin-sdk/agent-runtime");
  const stored = findPersistedAuthProfileCredential({
    agentDir: path.join(world, ".state/agents/arona/agent"),
    profileId: provider.apiKey,
  });
  if (stored?.type === "api_key" && typeof stored.key === "string")
    key = stored.key;
  if (!key) throw Error("No configured provider key.");
}
console.log(
  JSON.stringify({
    mode: fake ? "local fake" : "native DeepSeek replay",
    upstream: fake ? "loopback only" : endpoint,
    model,
    cases: specs.map((s) => s.id),
  }),
);
async function run(spec, index) {
  const f = JSON.parse(
    await readFile(path.join(source, "fixtures", spec.id + ".json"), "utf8"),
  );
  const target = path.join(out, spec.id + (fake ? ".fake" : ""));
  await mkdir(target, { recursive: true });
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), `kazusa-replay-${spec.id}-`)),
  );
  const sourcePlugin = path.join(repo, "apps/kazusa/plugins/kazusa");
  const plugin = path.join(root, "plugin");
  await mkdir(plugin);
  await cp(
    path.join(sourcePlugin, "openclaw.plugin.json"),
    path.join(plugin, "openclaw.plugin.json"),
  );
  await writeFile(
    path.join(plugin, "package.json"),
    JSON.stringify({
      name: "@kazusa/replay-fixture",
      version: "0.0.0",
      type: "module",
      openclaw: { extensions: ["./index.mjs"] },
    }),
  );
  await writeFile(
    path.join(plugin, "index.mjs"),
    `export { default } from ${JSON.stringify(path.join(repo, "scripts/testing/roleplay/replay-plugin.mjs"))};\n`,
  );
  await cp(path.join(world, "shared/wiki"), path.join(root, "shared/wiki"), {
    recursive: true,
  });
  await cp(
    path.join(repo, "apps/kazusa/shared/skills"),
    path.join(root, "shared/skills"),
    { recursive: true },
  );
  await cp(
    path.join(world, "shared/stats.json"),
    path.join(root, "shared/stats.json"),
  );
  // Names and known contacts use the canon. The target card in the model is the
  // frozen original; the temporary map places the actor at its recorded scene.
  const cardPath = path.join(root, "shared/wiki/characters", f.agent + ".md");
  const oldCardPath = path.join(
    root,
    "shared/wiki/entities/characters",
    f.agent + ".md",
  );
  const actorFile = await readFile(cardPath, "utf8").then(
    () => cardPath,
    () => oldCardPath,
  );
  const actorText = await readFile(actorFile, "utf8");
  await writeFile(
    actorFile,
    actorText.replace(/^home:.*$/mu, `home: ${f.place}`),
  );
  const characters = await readdir(path.dirname(actorFile));
  const entries = {};
  for (const file of characters.filter((x) => x.endsWith(".md"))) {
    const id = file.slice(0, -3);
    entries[id] = { workspace: path.join(root, "workspaces", id) };
  }
  for (const peer of f.chats.find((c) => c.id === `huddle:${f.huddle}`)
    ?.members ?? []) {
    if (!entries[peer]) continue;
    const p = path.join(path.dirname(actorFile), peer + ".md");
    const t = await readFile(p, "utf8");
    await writeFile(p, t.replace(/^home:.*$/mu, `home: ${f.place}`));
  }
  const workspace = path.join(root, "workspaces", f.agent);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "MEMORY.md"), f.authoredMemory);
  // Empty existing subject pages establish the identities already in the
  // historical roster, without importing present-day/future private memories.
  await mkdir(path.join(workspace, "wiki/characters"), { recursive: true });
  for (const match of (f.roster + "\n" + f.onYourMind).matchAll(
    /`([a-z][a-z0-9_-]+)`/gu,
  )) {
    if (!entries[match[1]]) continue;
    await writeFile(
      path.join(workspace, "wiki/characters", match[1] + ".md"),
      `# ${f.names[match[1]] ?? match[1]}\n`,
    );
  }
  for (const folder of ["portraits", "stickers"])
    await symlink(
      path.join(world, "workspaces", f.agent, folder),
      path.join(workspace, folder),
    );
  // The production assembler cleans the labels around history; leave quoted
  // incoming speech untouched while replacing only its generated routing label.
  f.cleanPrompt = f.prompt;
  if (f.prompt.includes("(chat:"))
    f.cleanPrompt +=
      "\n\n" + bundledSkillText()("kazusa-deliveries#before-replying");
  const firstAddress = /\((chat:direct:[^)]+)\)/u.exec(f.prompt)?.[1];
  const sleeping = f.id.includes("bedtime");
  const activity = {
    name: "start_task",
    arguments: JSON.stringify({
      type: sleeping ? "sleeping" : "working",
      description: sleeping
        ? "settling down for the night"
        : "taking a quiet moment at my desk",
      where: f.place,
      duration: sleeping ? 480 : 30,
      afterwards: {},
    }),
  };
  const address = f.huddle ? `chat:huddle:${f.huddle}` : firstAddress;
  const fakeActions = sleeping
    ? [
        activity,
        {
          name: "reflect",
          arguments: JSON.stringify({
            about: "today",
            view: "A long day left me tired.",
          }),
        },
      ]
    : address
      ? [
          {
            name: "send_message",
            arguments: JSON.stringify({
              sessionKey: address,
              messages: ["A short reply for the local wiring check."],
            }),
          },
        ]
      : [activity];
  const fixturePath = path.join(root, "fixture.json");
  await writeFile(fixturePath, JSON.stringify(f));
  const requests = [];
  let inFlight = 0;
  const providerErrors = [];
  const server = createServer(async (req, res) => {
    let body, turn;
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      body = JSON.parse(raw);
      turn = requests.length + 1;
      if (turn > 12) throw Error("Replay model-call ceiling exceeded.");
      requests.push(body);
      await writeFile(
        path.join(target, `turn-${String(turn).padStart(2, "0")}.request.json`),
        JSON.stringify(body, null, 2) + "\n",
      );
      console.log(
        `${spec.id}: model call ${turn}, ${JSON.stringify(body.messages).length} message characters`,
      );
      ++inFlight;
      if (fake) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const tool = fakeActions[turn - 1];
        const base = {
          id: "fake-" + turn,
          object: "chat.completion.chunk",
          created: 1,
          model,
        };
        const delta = tool
          ? {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "fake" + turn,
                  type: "function",
                  function: tool,
                },
              ],
            }
          : { role: "assistant", content: "NO_REPLY" };
        const sse = `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`;
        res.end(sse);
        await writeFile(
          path.join(
            target,
            `turn-${String(turn).padStart(2, "0")}.response.sse`,
          ),
          sse,
        );
      } else {
        // Credentials stay in this process, never in fixture files or captures.
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${key}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(180000),
        });
        if (!response.ok)
          providerErrors.push({ turn, status: response.status });
        res.writeHead(response.status, {
          "content-type":
            response.headers.get("content-type") ?? "text/event-stream",
        });
        let sse = "";
        const decoder = new TextDecoder();
        for await (const chunk of response.body) {
          sse += decoder.decode(chunk, { stream: true });
          res.write(chunk);
        }
        sse += decoder.decode();
        res.end();
        await writeFile(
          path.join(
            target,
            `turn-${String(turn).padStart(2, "0")}.response.sse`,
          ),
          sse,
        );
      }
    } catch (error) {
      await writeFile(
        path.join(target, `turn-${turn ?? "unknown"}.error.txt`),
        String(error),
      );
      if (!res.headersSent) res.writeHead(502);
      res.end(String(error));
    } finally {
      --inFlight;
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const gatewayPort = Number(option("--port", "18998")) + index;
  const config = {
    agents: {
      ownership: "explicit",
      defaults: {
        workspace: path.join(root, "workspaces"),
        skipBootstrap: true,
        userTimezone: "UTC",
        model: { primary: `replay/${model}` },
        thinkingDefault: "low",
        compaction: { enabled: false },
        heartbeat: { every: "0m" },
        timeoutSeconds: 240,
      },
      entries,
    },
    models: {
      providers: {
        replay: {
          baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
          api: "openai-completions",
          apiKey: "loopback-replay",
          models: [
            {
              ...provider.models[0],
              id: model,
              contextWindow: 131072,
              maxTokens: 8192,
            },
          ],
        },
      },
    },
    tools: {
      profile: "minimal",
      deny: ["group:sessions", "message", "gateway"],
      alsoAllow: [
        "send_message",
        "start_task",
        "remember",
        "reflect",
        "talk",
        "create_group",
      ],
      toolSearch: false,
      codeMode: { enabled: false },
    },
    plugins: {
      allow: ["kazusa", "openai"],
      slots: { contextEngine: "kazusa", memory: "none" },
      load: { paths: [plugin] },
      entries: {
        kazusa: {
          enabled: true,
          hooks: { allowConversationAccess: true },
          config: {
            user: { id: "user:tester", name: "Replay Tester" },
            clock: { startAt: new Date(f.simTime).toISOString(), speed: 1 },
            stage: { defaultOnstage: false, cast: [f.agent] },
            taskman: { supervisor: { enabled: false } },
            memory: {
              wikiDir: path.join(root, "shared/wiki"),
              embedding: { provider: "no-replay-embedding-key", model: "none" },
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
      port: gatewayPort,
      bind: "loopback",
      auth: { mode: "token", token: randomUUID() },
    },
    logging: { file: path.join(root, "gateway.log") },
  };
  const configPath = path.join(root, "openclaw.json");
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n");
  const child = spawn(
    process.execPath,
    [
      path.join(repo, "node_modules/openclaw/openclaw.mjs"),
      "gateway",
      "run",
      "--port",
      String(gatewayPort),
      "--bind",
      "loopback",
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        OPENCLAW_CONFIG_PATH: configPath,
        OPENCLAW_STATE_DIR: path.join(root, ".state"),
        KAZUSA_REPLAY_FIXTURE_PATH: fixturePath,
        OPENCLAW_NO_RESPAWN: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let logs = "",
    status;
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => {
      status = { code, signal };
      resolve(status);
    }),
  );
  child.stdout.on("data", (d) => (logs += d));
  child.stderr.on("data", (d) => (logs += d));
  const timer = setTimeout(() => child.kill("SIGTERM"), 600000);
  let outcome;
  try {
    const until = Date.now() + 420000;
    while (!status && Date.now() < until) {
      try {
        const s = JSON.parse(
          await readFile(path.join(root, "replay-status.json"), "utf8"),
        );
        if (["done", "error"].includes(s.phase)) {
          outcome = s;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!outcome) throw Error("Replay did not complete: " + logs.slice(-3000));
    if (outcome.phase === "error") throw Error(outcome.error);
    while (inFlight > 0) await new Promise((r) => setTimeout(r, 50));
    if (providerErrors.length)
      throw Error(`Provider errors: ${JSON.stringify(providerErrors)}`);
    try {
      await cp(
        path.join(root, "tool-events.jsonl"),
        path.join(target, "tool-events.jsonl"),
      );
    } catch {}
    if (fake && f.huddle) {
      const events = (
        await readFile(path.join(target, "tool-events.jsonl"), "utf8")
      )
        .trim()
        .split("\n")
        .map(JSON.parse);
      const heard = events.find((event) => event.toolName === "send_message")
        ?.result?.details;
      const expected = f.chats
        .find((chat) => chat.id === `huddle:${f.huddle}`)
        .members.filter((member) => member !== f.agent)
        .sort();
      if (
        JSON.stringify(heard?.recipients?.toSorted()) !==
        JSON.stringify(expected)
      )
        throw Error("Native huddle speech did not reach its audience");
    }
    for (let i = 1; i <= requests.length; i++) {
      const sse = await readFile(
        path.join(target, `turn-${String(i).padStart(2, "0")}.response.sse`),
        "utf8",
      );
      if (!/"choices"\s*:/u.test(sse))
        throw Error(`Model call ${i} produced no completion`);
    }
    const first = requests[0];
    if (!first) throw Error("No model request captured");
    const toolNames = first.tools.map((t) => t.function.name).sort();
    if (
      JSON.stringify(toolNames) !==
      JSON.stringify([
        "create_group",
        "reflect",
        "remember",
        "send_message",
        "start_task",
        "talk",
      ])
    )
      throw Error("Unexpected tool surface: " + toolNames.join(","));
    const system = first.messages.find((m) => m.role === "system")?.content;
    if (!system?.includes(f.characterPage.trim().split("\n").slice(-1)[0]))
      throw Error("Authored final character section missing");
    await writeFile(
      path.join(target, "full-prompt.md"),
      first.messages
        .map(
          (m) =>
            `===== ${m.role.toUpperCase()} =====\n${typeof m.content === "string" ? m.content : JSON.stringify(m.content, null, 2)}`,
        )
        .join("\n\n") +
        "\n\n===== TOOL DEFINITIONS =====\n" +
        JSON.stringify(first.tools, null, 2) +
        "\n",
    );
    await writeFile(
      path.join(target, "result.json"),
      JSON.stringify(
        {
          ...outcome,
          nativeModelResponded: !fake,
          root,
          fixture: path.join(source, "fixtures", spec.id + ".json"),
          upstream: fake ? "loopback only" : endpoint,
          model,
          requests: requests.length,
          tools: toolNames,
          inference:
            "single exploratory replay; canonical-history reconstruction; native host and real tools in a temporary world",
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`${spec.id}: DONE, ${requests.length} native model calls`);
  } catch (error) {
    await writeFile(
      path.join(target, "failure.json"),
      JSON.stringify(
        { error: String(error), root, model, requests: requests.length },
        null,
        2,
      ),
    );
    throw error;
  } finally {
    clearTimeout(timer);
    if (!status) {
      child.kill("SIGTERM");
      const killTimer = setTimeout(() => child.kill("SIGKILL"), 15000);
      await exited;
      clearTimeout(killTimer);
    }
    await writeFile(path.join(target, "runtime.log"), logs);
    server.closeIdleConnections();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
// Keep a small initial case selectable for harness verification; sequential
// worlds avoid shared registration caches or accidental cross-case delivery.
for (const [i, spec] of specs.entries()) await run(spec, i);
