/** Recover frozen v2 cases read-only. No provider calls or live-world writes. */
import { DatabaseSync } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePage } from "../../../apps/kazusa/plugins/kazusa/src/memory/page.ts";
const repo = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const out = path.join(repo, "exports/roleplay-v3-evaluation");
mkdirSync(path.join(out, "fixtures"), { recursive: true });
const source = path.join(repo, "exports/brain-prompt-comparison");
const names = {};
const wiki = path.join(repo, "apps/kazusa/world/shared/wiki");
function scan(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scan(p);
    else if (e.name.endsWith(".md")) {
      const page = parsePage(readFileSync(p, "utf8"), path.relative(wiki, p));
      names[page.id] = page.name;
      for (const a of page.aliases) names[a] = page.name;
    }
  }
}
scan(wiki);
const specs = [
  { id: "hibiki-idle", file: "01-hibiki-nekozuka", kind: "idle wake" },
  {
    id: "subaru-completed",
    file: "04-subaru-kakehashi",
    kind: "completed task",
  },
  { id: "iori-completed", file: "06-iori-shiromi", kind: "completed task" },
  {
    id: "hiyori-interrupted",
    file: "11-hiyori-tsuchinaga",
    kind: "incoming stimulus during activity",
  },
  {
    id: "subaru-interrupted",
    file: "12-subaru-kakehashi",
    kind: "incoming stimulus during activity",
  },
  {
    id: "seia-bedtime",
    file: "07-seia-yurizono",
    kind: "completed task leading to sleep",
  },
  {
    id: "kikyou-huddle",
    agent: "kikyou-kiryuu",
    run: "0e1d07d00b95f6561fca7ddbb996f577ed868b7f6bf41ad0c6f5b2281d91cf44",
    kind: "four-person huddle after almost 14 hours",
  },
];
const date = (text) =>
  new Date(
    text.replace(/^[A-Za-z]{3} /u, "").replace(" ", "T") + ":00Z",
  ).getTime();
for (const spec of specs) {
  let submitted, events;
  if (spec.file) {
    submitted = JSON.parse(
      readFileSync(path.join(source, `${spec.file}.json`)),
    );
    events = JSON.parse(
      readFileSync(path.join(source, `${spec.file}-run.json`)),
    );
  } else {
    const db = new DatabaseSync(
      path.join(
        repo,
        `apps/kazusa/world/.state/agents/${spec.agent}/agent/openclaw-agent.sqlite`,
      ),
      { readOnly: true },
    );
    events = db
      .prepare(
        "SELECT event_json FROM trajectory_runtime_events WHERE run_id=? ORDER BY seq",
      )
      .all(spec.run)
      .map((r) => JSON.parse(r.event_json));
    submitted = events.find((e) => e.type === "prompt.submitted");
    db.close();
  }
  const agent = submitted.sessionKey.split(":")[1],
    data = submitted.data;
  const scene = data.messages.find(
    (m) =>
      typeof m.content === "string" &&
      m.content.includes("] Current simulation time\n"),
  );
  if (!scene) throw Error(`No intact historical situation for ${spec.id}`);
  const simTime = scene.timestamp,
    at = Date.parse(submitted.ts);
  const section = (name) =>
    new RegExp(`^### ${name}\\n([\\s\\S]*?)(?=^### |$(?![\\s\\S]))`, "mu")
      .exec(scene.content)?.[1]
      .trim() ?? "";
  const state = section("Current activity");
  const get = (name) => new RegExp(`^${name}: (.*)$`, "mu").exec(state)?.[1];
  const unquote = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return s;
    }
  };
  const task =
    get("Started") && get("Planned check-in")
      ? {
          id: `historical-${spec.id}`,
          type: unquote(get("Activity")),
          description: unquote(get("Description")),
          startedAt: new Date(date(get("Started"))).toISOString(),
          endAt: new Date(date(get("Planned check-in"))).toISOString(),
          duration:
            (date(get("Planned check-in")) - date(get("Started"))) / 60000,
        }
      : null;
  const system = data.systemPrompt;
  const card =
    /^## IDENTITY\.md\n([\s\S]*?)(?=^## MEMORY\.md|^<!-- \/openclaw:attempt:STABLE -->)/mu
      .exec(system)?.[1]
      ?.trim();
  if (!card?.includes(`# ${names[agent]}`))
    throw Error(`No full historical card for ${agent}`);
  const memoryPart = system.split(/^## MEMORY\.md\n/mu)[1] ?? "";
  const memory = memoryPart
    .split(/^<!--|^# Kazusa Character Perspective/mu)[0]
    .trim();
  const db = new DatabaseSync(
    path.join(
      repo,
      `apps/kazusa/world/.state/agents/${agent}/agent/openclaw-agent.sqlite`,
    ),
    { readOnly: true },
  );
  const sessions = db
    .prepare("SELECT session_key,current_session_id FROM session_nodes")
    .all()
    .filter(
      (r) =>
        r.session_key.endsWith(":tasks") || r.session_key.includes(":chat:"),
    );
  const streams = {},
    ledgerCutoff =
      Math.floor((simTime - 16 * 3600000) / (4 * 3600000)) * (4 * 3600000);
  for (const s of sessions) {
    const rows = db
      .prepare(
        "SELECT event_json,event_zstd FROM transcript_events WHERE session_id=? AND created_at<=? ORDER BY seq",
      )
      .all(s.current_session_id, at);
    const items = [];
    for (const row of rows) {
      const e = JSON.parse(
        row.event_json ?? zstdDecompressSync(row.event_zstd).toString("utf8"),
      );
      const m = e.message;
      if (
        e.type !== "message" ||
        !m ||
        m.timestamp < ledgerCutoff ||
        m.timestamp > simTime
      )
        continue;
      const text =
        typeof m.content === "string"
          ? m.content
          : Array.isArray(m.content)
            ? m.content
                .filter((b) => b.type === "text")
                .map((b) => b.text)
                .join("\n")
            : "";
      if (!text.trim() || text.trim() === "NO_REPLY") continue;
      const who = m.__openclaw?.senderIdentity;
      items.push({
        type: "agentMessage",
        timestamp: new Date(m.timestamp).toISOString(),
        text: text.slice(0, 6000),
        ...(who
          ? { sender: { identity: who, label: m.__openclaw?.senderName } }
          : {}),
      });
    }
    if (items.length) streams[s.session_key] = items;
  }
  db.close();
  const where = section("Where you are"),
    place = /`([^`]+)`/u.exec(where)?.[1];
  if (!place) throw Error(`No authoritative current place for ${spec.id}`);
  const prompt = data.prompt
    .replace(/\n\n\(Speak only if it adds something new;[\s\S]*$/u, "")
    .replace(/\n\n\(Respond as yourself,[\s\S]*$/u, "");
  const huddle = /\(chat:huddle:([a-z0-9_-]+)\)/u.exec(prompt)?.[1];
  const messagesDB = new DatabaseSync(
    path.join(repo, "apps/kazusa/world/.state/kazusa/messages.sqlite"),
    { readOnly: true },
  );
  const chats = [];
  for (const r of messagesDB.prepare("SELECT chat_id FROM chats").all()) {
    const last = messagesDB
      .prepare(
        "SELECT m.body FROM messages m JOIN chats c ON c.n=m.chat WHERE c.chat_id=? AND m.timestamp<=? AND m.created_at<=? ORDER BY m.sequence DESC LIMIT 1",
      )
      .get(r.chat_id, simTime, at);
    if (!last) continue;
    const body = JSON.parse(last.body);
    if (!body.audience.includes(agent)) continue;
    if (r.chat_id.startsWith("group:") || r.chat_id.startsWith("huddle:"))
      chats.push({
        id: r.chat_id,
        members: body.audience,
        title: body.params.title ?? undefined,
      });
  }
  messagesDB.close();
  const baseline = events.filter((e) =>
    ["tool.call", "tool.result", "model.completed"].includes(e.type),
  );
  const fixture = {
    ...spec,
    agent,
    source: {
      sessionId: submitted.sessionId,
      runId: submitted.runId,
      capturedAt: submitted.ts,
      simTime: new Date(simTime).toISOString(),
      history:
        "Reconstructed read-only from canonical per-agent chat/task ledgers as of the original host capture; 16-hour window rounded to 4-hour grid; native 6000-character catalog text limit. Not a bit-identical recovery of redacted late diagnostic snapshots.",
    },
    simTime,
    characterPage: card + "\n",
    authoredMemory: memory + "\n",
    feelings: section("How you feel"),
    states: section("Your state"),
    whereabouts: where,
    onYourMind: section("On your mind"),
    roster: section("People you know"),
    activeTask: task,
    place,
    prompt,
    huddle,
    chats,
    names,
    sessionsContext: streams,
    baseline,
  };
  writeFileSync(
    path.join(out, "fixtures", `${spec.id}.json`),
    JSON.stringify(fixture, null, 2) + "\n",
  );
  writeFileSync(
    path.join(out, "fixtures", `${spec.id}.original-prompt.json`),
    JSON.stringify(submitted, null, 2) + "\n",
  );
  console.log(
    spec.id,
    agent,
    new Date(simTime).toISOString(),
    Object.values(streams).reduce((n, a) => n + a.length, 0),
    "records",
    huddle ? "huddle" : "",
    task?.type ?? "idle",
  );
}
writeFileSync(
  path.join(out, "cases.json"),
  JSON.stringify(specs, null, 2) + "\n",
);
