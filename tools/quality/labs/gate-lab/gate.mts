// The attention gate on real moments: rebuilds the decisions a run made from
// its databases, asks Jev again with the shipped rubric or a variant, and
// scores the answers against blind labels. Nothing touches a world: the
// databases are read from copies.
//
// Usage, from the repo root:
//   node tools/quality/labs/gate-lab/gate.mts cases <world> <db dir> <out> \
//     --actions <run export>/actions.jsonl
//     Picks the cases: decisions the run recorded (only ignored and deferred
//     ones were kept), in strata, from <db dir>'s copies of `decisions.sqlite`
//     and `messages.sqlite` (with their -wal files), and <world>'s wiki,
//     memories and `openclaw.json`. Writes <out>/cases.jsonl.
//   node tools/quality/labs/gate-lab/gate.mts packets <world> <db dir> <out>
//     Writes <out>/packets/*.md: each case as a person would see it, for the
//     blind judges (no rubric, no Jev answer, no facts the code adds).
//   OPENCLAW_STATE_DIR=<lab>/.state OPENCLAW_CONFIG_PATH=<lab>/openclaw.json \
//   node tools/quality/labs/gate-lab/gate.mts run <world> <db dir> <out> \
//     --name <variant> --rubric <SKILL.md> [--facts]
//     Asks Jev (TypeSafe's `jev-latest`, the key from that world's auth
//     profiles) once per case; writes <out>/runs/<variant>.jsonl. `--facts`
//     adds what this PR's code adds: whether each line is meant for them and
//     how often its sender has tried.
//   node tools/quality/labs/gate-lab/gate.mts score <out>
//     Compares every run in <out>/runs with the judges' labels in
//     <out>/labels/*.json.
//
// Limits: the character's MEMORY.md and wiki are the world's as they are now,
// not as they were at that moment; what came to mind (personal wiki) is left
// out; every case is judged as an idle brain (`wake_decision`), since the run
// did not record whether the brain was busy.
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { parseArgs } from "node:util";

const SRC = new URL(
  "../../../../apps/kazusa/plugins/kazusa/src/",
  import.meta.url,
);
const dc = await import(
  new URL("context-engine/decision-context.ts", SRC).href
);
const { CONTEXT_ENGINE_CONFIG } = await import(
  new URL("context-engine/config.ts", SRC).href
);
const { readCharacterCard } = await import(
  new URL("characters/card.ts", SRC).href
);
const { heardAs } = await import(
  new URL("messaging/conversations.ts", SRC).href
);
const { readCharacterFiles } = await import(
  new URL("context-engine/decision-sources.ts", SRC).href
);

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: "string" },
    rubric: { type: "string" },
    facts: { type: "boolean", default: false },
    per: { type: "string", default: "30" },
    seed: { type: "string", default: "6" },
    concurrency: { type: "string", default: "6" },
    actions: { type: "string" },
  },
});
const [command] = positionals;
// `score <out>` reads only its own folder; the rest read a world.
const [world, dbDir, out] =
  command === "score" ? ["", "", positionals[1]] : positionals.slice(1);

interface Line {
  readonly messageId: string;
  readonly chatId: string;
  readonly sender: string;
  readonly excerpt: string;
  readonly count?: number;
}
interface Activity {
  readonly type: string;
  readonly description: string;
  readonly endAt: number;
}
interface Case {
  readonly id: string;
  readonly stratum: string;
  readonly agentId: string;
  readonly simTime: number;
  readonly outcome: string;
  readonly lines: readonly Line[];
  readonly activity?: Activity;
  /** When that activity began, from the run's actions (`cases --actions`). */
  readonly startedAt?: number;
}
interface Message {
  readonly n: number;
  readonly id: string;
  readonly sequence: number;
  readonly chat: number;
  readonly sender: string;
  readonly senderName: string;
  readonly timestamp: number;
  readonly text: string;
  readonly audience: readonly string[];
}

/** A small seeded generator, so a set is the same every time. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Written whole or not at all: a temporary file beside it, then renamed. */
function writeAtomic(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

function open(name: string): DatabaseSync {
  return new DatabaseSync(path.join(dbDir, name), { readOnly: true });
}

const config = (() => {
  if (command === "score") return CONTEXT_ENGINE_CONFIG.parse({});
  const json = JSON.parse(
    readFileSync(path.join(world, "openclaw.json"), "utf8"),
  );
  return CONTEXT_ENGINE_CONFIG.parse(
    json.plugins?.entries?.kazusa?.config?.contextEngine ?? {},
  );
})();
const wikiDir = path.join(world, "shared", "wiki");
const namesFor = new Map<string, string[]>();
const names = (agentId: string): string[] => {
  let found = namesFor.get(agentId);
  if (!found) {
    found = dc.namesOf(agentId, readCharacterCard(wikiDir, agentId)?.page);
    namesFor.set(agentId, found!);
  }
  return found!;
};

const messages =
  command === "score" ? new DatabaseSync(":memory:") : open("messages.sqlite");
if (command === "score")
  messages.exec(
    "CREATE TABLE chats (n INTEGER, chat_id TEXT); CREATE TABLE messages (n INTEGER, id TEXT, sequence INTEGER, chat INTEGER, sender TEXT, sender_name TEXT, timestamp INTEGER, body TEXT); CREATE TABLE received (participant TEXT, chat INTEGER, sequence INTEGER, n INTEGER, own INTEGER, timestamp INTEGER);",
  );
const chatNumber = messages.prepare("SELECT n FROM chats WHERE chat_id = ?");
const byId = messages.prepare(
  "SELECT n, id, sequence, chat, sender, sender_name AS senderName, timestamp, body FROM messages WHERE id = ?",
);
const decode = (row: Record<string, unknown>): Message => {
  const body = JSON.parse(String(row.body));
  return {
    n: Number(row.n),
    id: String(row.id),
    sequence: Number(row.sequence),
    chat: Number(row.chat),
    sender: String(row.sender),
    senderName: String(row.senderName),
    timestamp: Number(row.timestamp),
    text: heardAs(body.params),
    audience: body.audience ?? [],
  };
};
/** What `agentId` received in a chat, oldest first, up to `sequence`. */
const receivedBefore = messages.prepare(
  `SELECT m.n, m.id, m.sequence, m.chat, m.sender, m.sender_name AS senderName,
     m.timestamp, m.body, r.own
   FROM received r JOIN messages m ON m.n = r.n
   WHERE r.participant = ? AND r.chat = ? AND r.sequence <= ? AND m.timestamp >= ?
   ORDER BY r.sequence DESC LIMIT ?`,
);
const lastOwn = messages.prepare(
  `SELECT max(sequence) AS sequence, max(timestamp) AS timestamp FROM received
   WHERE participant = ? AND chat = ? AND own = 1 AND sequence < ?`,
);
const since = messages.prepare(
  `SELECT m.sender AS sender, m.timestamp AS timestamp FROM received r
   JOIN messages m ON m.n = r.n
   WHERE r.participant = ? AND r.chat = ? AND r.sequence > ? AND r.sequence <= ?
   ORDER BY r.sequence`,
);
/** A burst: this message and the sender's next `count - 1` in the chat. */
const burst = messages.prepare(
  `SELECT n, id, sequence, chat, sender, sender_name AS senderName, timestamp, body
   FROM messages WHERE chat = ? AND sender = ? AND sequence >= ?
   ORDER BY sequence LIMIT ?`,
);

const ledgerKey = (
  agentId: string,
  chatId: string,
  audience: readonly string[],
) => {
  const [kind, rest] = chatId.split(/:(.*)/s);
  if (kind === "direct") {
    const peer = audience.find((who) => who !== agentId) ?? "unknown";
    return `agent:${agentId}:chat:direct:${peer}`;
  }
  return `agent:${agentId}:chat:${kind}:${rest}`;
};

/** A case's incoming lines as Perception had them, bursts folded. */
function incoming(item: Case) {
  return item.lines.flatMap((line) => {
    const first = byId.get(line.messageId);
    if (!first) return [];
    const head = decode(first);
    const rows = (
      burst.all(
        head.chat,
        head.sender,
        head.sequence,
        line.count ?? 1,
      ) as Record<string, unknown>[]
    ).map(decode);
    const last = rows.at(-1) ?? head;
    return [
      {
        head,
        last,
        ids: rows.map((row) => row.id),
        stimulus: {
          id: head.id,
          sessionKey: ledgerKey(item.agentId, line.chatId, head.audience),
          sender: head.sender,
          senderName: head.senderName,
          text: rows.map((row) => row.text).join("\n"),
          timestamp: head.timestamp,
        },
      },
    ];
  });
}

/** Where they started what they are doing: the last activity before then. */
const actions = (() => {
  const starts = new Map<string, number[]>();
  try {
    for (const line of readFileSync(values.actions ?? "", "utf8").split("\n")) {
      if (!line) continue;
      const action = JSON.parse(line);
      if (action.kind !== "DO") continue;
      const list = starts.get(action.actor) ?? [];
      list.push(action.sim_time);
      starts.set(action.actor, list);
    }
  } catch {
    // No export: activities show no elapsed time.
  }
  for (const list of starts.values()) list.sort((a, b) => a - b);
  return starts;
})();
const startedAt = (agentId: string, at: number): number | undefined =>
  (actions.get(agentId) ?? []).filter((time) => time <= at).at(-1);

/** Everything the gate saw for a case, as the assembler wants it. */
function evidence(item: Case) {
  const bundle = incoming(item);
  if (!bundle.length) return undefined;
  const cutoff = item.simTime - config.decisionShortTermHours * 3_600_000;
  const sessionsContext: Record<string, unknown[]> = {};
  const chats = [];
  for (const { head, stimulus } of bundle) {
    if (sessionsContext[stimulus.sessionKey]) continue;
    // The chat's last line in the whole bundle bounds its history and counts.
    const last = bundle
      .filter((entry) => entry.stimulus.sessionKey === stimulus.sessionKey)
      .map((entry) => entry.last)
      .reduce((a, b) => (b.sequence > a.sequence ? b : a));
    const rows = (
      receivedBefore.all(
        item.agentId,
        head.chat,
        last.sequence,
        cutoff,
        config.decisionHistoryItems + 16,
      ) as Record<string, unknown>[]
    )
      .map((row) => ({ ...decode(row), own: Number(row.own) === 1 }))
      .reverse();
    sessionsContext[stimulus.sessionKey] = rows.map((row) => ({
      id: row.id,
      type: row.own ? "agentMessage" : "userMessage",
      text: row.text,
      timestamp: new Date(row.timestamp).toISOString(),
      sender: { identity: { id: row.sender } },
    }));
    const own = lastOwn.get(item.agentId, head.chat, head.sequence) as {
      sequence: number | null;
      timestamp: number | null;
    };
    const after = since.all(
      item.agentId,
      head.chat,
      own.sequence ?? -1,
      last.sequence,
    ) as { sender: string; timestamp: number }[];
    const unansweredBy: Record<string, number> = {};
    for (const row of after)
      unansweredBy[row.sender] = (unansweredBy[row.sender] ?? 0) + 1;
    chats.push({
      sessionKey: stimulus.sessionKey,
      title: null,
      memberCount: head.audience.length,
      lastSpokeAt: own.timestamp,
      joinedAt: null,
      unanswered: after.length,
      waitingSince: after[0]?.timestamp ?? null,
      unansweredBy,
    });
  }
  const start = item.activity
    ? (item.startedAt ?? startedAt(item.agentId, item.simTime) ?? item.simTime)
    : undefined;
  return {
    bundle,
    sessionsContext,
    chats: chats.map((chat) => ({
      ...chat,
      kind: chat.sessionKey.split(":")[3],
    })),
    activeTask: item.activity
      ? {
          id: "task",
          type: item.activity.type,
          description: item.activity.description,
          duration: Math.round((item.activity.endAt - start!) / 60_000),
          startedAt: new Date(start!).toISOString(),
          endAt: new Date(item.activity.endAt).toISOString(),
        }
      : undefined,
  };
}

function textOf(lines: readonly Line[]): string {
  return lines.map((line) => line.excerpt).join("\n");
}

function stratumOf(record: {
  agentId: string;
  lines: Line[];
  activity?: Activity;
}): string | undefined {
  const { lines, agentId } = record;
  if (!lines.length) return undefined;
  const text = textOf(lines);
  const group = lines.every((line) => line.chatId.startsWith("group:"));
  const huddle = lines.every((line) => line.chatId.startsWith("huddle:"));
  const direct = lines.some((line) => line.chatId.startsWith("direct:"));
  const named = dc.addressesThem(
    text,
    { kind: "group", memberCount: 3 },
    names(agentId),
  );
  if (record.activity?.type === "sleeping" && (direct || named))
    return "asleep-addressed";
  if (lines.some((line) => line.sender.startsWith("guest:"))) return "guest";
  if (/^\s*(\[sticker=[^\]]*\]\s*)+$/.test(text)) return "sticker";
  if (direct) return "direct";
  if (huddle) return named ? "huddle-named" : "huddle-unaddressed";
  if (!group) return undefined;
  if (named) return "group-named";
  if (lines.length >= 3) return "group-banter";
  return text.includes("?")
    ? "group-question-unaddressed"
    : "group-unaddressed";
}

function pickCases(): Case[] {
  const decisions = open("decisions.sqlite");
  const rows = decisions
    .prepare("SELECT n, agent_id AS agentId, record FROM decisions ORDER BY n")
    .all() as { n: number; agentId: string; record: string }[];
  const strata = new Map<string, Case[]>();
  for (const row of rows) {
    const record = JSON.parse(row.record);
    if (!record.outcome) continue;
    const stratum = stratumOf({ ...record, agentId: row.agentId });
    if (!stratum) continue;
    const list = strata.get(stratum) ?? [];
    list.push({
      id: `d${row.n}`,
      stratum,
      agentId: row.agentId,
      simTime: record.simTime,
      outcome: record.outcome,
      lines: record.lines,
      ...(record.activity ? { activity: record.activity } : {}),
    });
    strata.set(stratum, list);
  }
  const next = random(Number(values.seed));
  const per = Number(values.per);
  const picked: Case[] = [];
  for (const [stratum, list] of [...strata].sort()) {
    const pool = [...list];
    const chosen: Case[] = [];
    // At most three cases a character per stratum, so no one voice decides.
    const perAgent = new Map<string, number>();
    while (pool.length && chosen.length < per) {
      const [item] = pool.splice(Math.floor(next() * pool.length), 1);
      if ((perAgent.get(item.agentId) ?? 0) >= 3 && stratum !== "guest")
        continue;
      perAgent.set(item.agentId, (perAgent.get(item.agentId) ?? 0) + 1);
      const start = item.activity
        ? startedAt(item.agentId, item.simTime)
        : undefined;
      const kept = start === undefined ? item : { ...item, startedAt: start };
      if (evidence(kept)) chosen.push(kept);
    }
    console.log(`${stratum}: ${chosen.length} of ${list.length}`);
    picked.push(...chosen);
  }
  return picked;
}

function readCases(): Case[] {
  return readFileSync(path.join(out, "cases.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const clock = (time: number) =>
  new Date(time).toISOString().slice(0, 16).replace("T", " ");

/** A case as a person would see it: who, doing what, the chat, the new lines. */
function packet(item: Case, index: number): string {
  const found = evidence(item)!;
  const card = readCharacterCard(wikiDir, item.agentId);
  const label = (id: string, name?: string) =>
    id === item.agentId
      ? `${card?.page.name ?? id} (them)`
      : name && name !== id
        ? `${name}`
        : id;
  const parts = [
    `## Case ${index + 1}`,
    `Character: ${card?.page.name ?? item.agentId}. ${card?.page.summary ?? ""}`,
    `Time: ${clock(item.simTime)} (world time).`,
    found.activeTask
      ? `Doing now: ${found.activeTask.type}, "${found.activeTask.description}", until ${clock(Date.parse(found.activeTask.endAt))}.`
      : "Doing now: nothing in particular.",
  ];
  for (const [sessionKey, items] of Object.entries(found.sessionsContext)) {
    const [, , , kind] = sessionKey.split(":");
    const chat = found.chats.find((entry) => entry.sessionKey === sessionKey);
    const where =
      kind === "direct"
        ? "a direct text chat (phone)"
        : kind === "huddle"
          ? `a conversation in person with ${chat?.memberCount ?? "?"} people`
          : `a group text chat (phone) with ${chat?.memberCount ?? "?"} members`;
    const fresh = new Set(found.bundle.flatMap(({ ids }) => ids));
    const earlier = (
      items as {
        id: string;
        text: string;
        timestamp: string;
        sender: { identity: { id: string } };
      }[]
    )
      .filter((entry) => !fresh.has(entry.id))
      .slice(-10);
    parts.push(`Chat: ${where}. Earlier lines:`);
    parts.push(
      earlier.length
        ? earlier
            .map(
              (entry) =>
                `- [${entry.timestamp.slice(11, 16)}] ${label(entry.sender.identity.id)}: ${entry.text.replace(/\s+/g, " ").slice(0, 300)}`,
            )
            .join("\n")
        : "- (nothing in the last hours)",
    );
  }
  parts.push("NEW, just arrived:");
  parts.push(
    found.bundle
      .map(
        ({ stimulus }) =>
          `- [${clock(stimulus.timestamp).slice(11)}] ${label(stimulus.sender, stimulus.senderName)}: ${stimulus.text.replace(/\s+/g, " ").slice(0, 500)}`,
      )
      .join("\n"),
  );
  return parts.join("\n\n");
}

async function runVariant(): Promise<void> {
  const name = values.name;
  const rubric = values.rubric;
  if (!name || !rubric) throw new Error("run needs --name and --rubric");
  const { resolveApiKeyForProvider } =
    await import("openclaw/plugin-sdk/agent-runtime");
  const key = (await resolveApiKeyForProvider({ provider: "typesafe" }))
    ?.apiKey;
  if (!key) throw new Error("No typesafe key in that world's auth profiles.");
  const skill = readFileSync(rubric, "utf8");
  const cases = readCases();
  mkdirSync(path.join(out, "runs"), { recursive: true });
  const file = path.join(out, "runs", `${name}.jsonl`);
  const done = new Set(
    (() => {
      try {
        return (
          readFileSync(file, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
            // A case with no answer (every try refused) is asked again.
            .filter((row) => row.choice)
            .map((row) => row.id)
        );
      } catch {
        return [];
      }
    })(),
  );
  const queue = cases.filter((item) => !done.has(item.id));
  const lines: string[] = [];
  const work = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const found = evidence(item)!;
      const workspace = path.join(world, "workspaces", item.agentId);
      const characterFiles = await readCharacterFiles(
        workspace,
        readCharacterCard(wikiDir, item.agentId)?.text,
      );
      const batch = dc.assembleDecisionBatch({
        agentId: item.agentId,
        simTime: item.simTime,
        brainStatus: "idle",
        activeTask: found.activeTask,
        incomingBundle: found.bundle.map(({ stimulus }) => stimulus),
        pendingQueue: [],
        sessionsContext: found.sessionsContext,
        characterFiles,
        wiki: [],
        chats: values.facts
          ? found.chats
          : found.chats.map(({ unansweredBy: _, ...chat }) => chat),
        ...(values.facts ? { names: names(item.agentId) } : {}),
        config,
        rubric: skill,
      });
      if (!values.facts)
        for (const line of batch.state.incomingBundle as Record<
          string,
          unknown
        >[])
          delete line.addressesYou;
      let answer: unknown;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const response = await fetch("https://api.typesafe.ai/v1/systemone", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "jev-latest",
              state: batch.state,
              questions: Object.fromEntries(
                Object.entries(batch.questions).map(([id, question]) => [
                  id,
                  {
                    ...(question as object),
                    instructions:
                      (question as { instructions?: string }).instructions ??
                      "Judge this from the state.",
                  },
                ]),
              ),
            }),
            signal: AbortSignal.timeout(30_000),
          });
          if (response.status === 429 || response.status >= 500) {
            await new Promise((resolve) =>
              setTimeout(resolve, 2_000 * (attempt + 1)),
            );
            continue;
          }
          answer = await response.json();
          break;
        } catch (error) {
          answer = { error: String(error) };
        }
      }
      const answers = (
        answer as {
          answers?: Record<
            string,
            { choice?: string; score?: number; probabilities?: unknown }
          >;
        }
      )?.answers;
      const line = JSON.stringify({
        id: item.id,
        stratum: item.stratum,
        choice: answers?.wake_decision?.choice ?? null,
        probabilities: answers?.wake_decision?.probabilities ?? null,
        latency: answers?.response_latency?.score ?? null,
        // Each line with its own chat's facts: any meant for them counts.
        addressed: found.bundle.some(({ stimulus }) =>
          dc.addressesThem(
            stimulus.text,
            found.chats.find(
              (chat) => chat.sessionKey === stimulus.sessionKey,
            ) ?? { kind: "group", memberCount: 3 },
            names(item.agentId),
          ),
        ),
        ...(answers ? {} : { error: answer }),
      });
      lines.push(line);
      writeFileSync(file, `${line}\n`, { flag: "a" });
    }
  };
  await Promise.all(
    Array.from({ length: Number(values.concurrency) }, () => work()),
  );
  console.log(
    `${name}: ${lines.length} answered, ${done.size} kept from before`,
  );
}

function score(): void {
  const cases = new Map(readCases().map((item) => [item.id, item]));
  // Each judge file: { "<case id>": "REACT_NOW" | "LATER" | "LET_PASS" }.
  const labels = new Map<string, string[]>();
  const labelDir = path.join(out, "labels");
  for (const file of readdirSync(labelDir).filter((name) =>
    name.endsWith(".json"),
  ))
    for (const [id, label] of Object.entries(
      JSON.parse(readFileSync(path.join(labelDir, file), "utf8")) as Record<
        string,
        string
      >,
    ))
      labels.set(id, [...(labels.get(id) ?? []), label]);
  const majority = (id: string): string | undefined => {
    const votes = labels.get(id) ?? [];
    const counts = new Map<string, number>();
    for (const vote of votes) counts.set(vote, (counts.get(vote) ?? 0) + 1);
    const [best] = [...counts].sort((a, b) => b[1] - a[1]);
    return best && best[1] >= 2 ? best[0] : undefined;
  };
  const asJev: Record<string, string> = {
    REACT_NOW: "WAKE",
    LATER: "DEFER",
    LET_PASS: "IGNORE",
  };
  const report: Record<string, unknown> = {};
  for (const file of readdirSync(path.join(out, "runs")).filter((name) =>
    name.endsWith(".jsonl"),
  )) {
    const rows = readFileSync(path.join(out, "runs", file), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((row) => row.choice && cases.has(row.id))
      // A case asked again after a failure: its answer, once.
      .filter(
        (row, index, all) =>
          all.findIndex((other) => other.id === row.id) === index,
      );
    const share = (subset: typeof rows, choices: string[]) =>
      subset.length
        ? `${Math.round((100 * subset.filter((row) => choices.includes(row.choice)).length) / subset.length)}% of ${subset.length}`
        : "n/a";
    const judged = rows.filter((row) => majority(row.id));
    const wanted = judged.filter((row) => majority(row.id) !== "LET_PASS");
    const notWanted = judged.filter((row) => majority(row.id) === "LET_PASS");
    const byStratum: Record<string, string> = {};
    for (const stratum of [...new Set(rows.map((row) => row.stratum))].sort())
      byStratum[stratum] = `IGNORE ${share(
        rows.filter((row) => row.stratum === stratum),
        ["IGNORE"],
      )}`;
    report[file.replace(/\.jsonl$/, "")] = {
      answered: rows.length,
      "addressed: WAKE or DEFER": share(
        rows.filter((row) => row.addressed),
        ["WAKE", "DEFER"],
      ),
      "unaddressed: IGNORE or DEFER": share(
        rows.filter((row) => !row.addressed),
        ["IGNORE", "DEFER"],
      ),
      "judges want a reaction: WAKE or DEFER": share(wanted, ["WAKE", "DEFER"]),
      "judges let it pass: IGNORE or DEFER": share(notWanted, [
        "IGNORE",
        "DEFER",
      ]),
      "exact agreement with judges": judged.length
        ? `${Math.round((100 * judged.filter((row) => asJev[majority(row.id)!] === row.choice).length) / judged.length)}% of ${judged.length}`
        : "n/a",
      byStratum,
    };
  }
  const agreed = [...labels.values()].filter(
    (votes) => new Set(votes).size === 1,
  ).length;
  console.log(
    JSON.stringify(
      {
        cases: cases.size,
        labelled: labels.size,
        judgesUnanimous: agreed,
        report,
      },
      null,
      2,
    ),
  );
}

if (command === "cases") {
  const cases = pickCases();
  mkdirSync(out, { recursive: true });
  writeAtomic(
    path.join(out, "cases.jsonl"),
    cases.map((item) => JSON.stringify(item)).join("\n") + "\n",
  );
} else if (command === "packets") {
  const cases = readCases();
  const next = random(Number(values.seed) + 1);
  // Shuffled, so a judge never reads a stratum in a row.
  const order = [...cases].sort(() => next() - 0.5);
  mkdirSync(path.join(out, "packets"), { recursive: true });
  const size = 40;
  for (let at = 0; at < order.length; at += size) {
    const chunk = order.slice(at, at + size);
    writeAtomic(
      path.join(
        out,
        "packets",
        `p${String(at / size + 1).padStart(2, "0")}.md`,
      ),
      chunk
        .map((item, index) =>
          packet(item, index).replace(
            `## Case ${index + 1}`,
            `## Case ${item.id}`,
          ),
        )
        .join("\n\n---\n\n") + "\n",
    );
  }
  console.log(`${Math.ceil(order.length / size)} packets`);
} else if (command === "run") await runVariant();
else if (command === "score") score();
else throw new Error("command: cases | packets | run | score");
