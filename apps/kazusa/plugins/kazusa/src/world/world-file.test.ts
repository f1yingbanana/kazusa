import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { openOpenClawAgentDatabase } from "openclaw/plugin-sdk/sqlite-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openMessageDatabase } from "../messaging/message-database.ts";
import { CHUNKS, MESSAGES } from "../messaging/message-tables.ts";
import { GAME_STORES, OWN_STORES } from "./game-data.ts";
import { findGit, repoGit, text, type Git } from "./git.ts";
import { initWorld, PLAY, registryEntry, setRegistryEntry } from "./repo.ts";
import { newSaveRef, saveGame } from "./saves.ts";
import {
  forgetOpened,
  isNewer,
  openedWorld,
  openWorldFile,
  packedWith,
  packSave,
  placeGame,
  readPacked,
  safePackage,
} from "./world-file.ts";

const bin = findGit(process.cwd())!;
const ORIGIN = "https://git.example/harbor.git";
const KEYS = {
  provider: "planted-provider-key-0001",
  bridge: "planted-bridge-token-0002",
  gateway: "planted-gateway-token-0003",
  pasted: "sk-planted00000000000000004",
};

let root: string;
let world: string;
let git: Git;

const put = (file: string, content: string, dir = world) => {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};
const read = (dir: string, file: string) =>
  readFileSync(path.join(dir, file), "utf8");

const newAgentDatabase = (agentId: string, file: string) =>
  openOpenClawAgentDatabase({
    agentId,
    path: file,
    env: { ...process.env, OPENCLAW_STATE_DIR: path.join(root, "state") },
  }).db;

/** One session of an agent's, with one line in it. */
function agent(id: string, sessions: Record<string, string>): void {
  const file = path.join(
    world,
    `.state/agents/${id}/agent/openclaw-agent.sqlite`,
  );
  mkdirSync(path.dirname(file), { recursive: true });
  const db = newAgentDatabase(id, file);
  for (const [key, line] of Object.entries(sessions)) {
    fill(db, "session_windows", {
      session_id: key,
      session_key: key,
      session_scope: "group",
    });
    fill(db, "transcript_events", {
      session_id: key,
      event_json: JSON.stringify({ type: "message", text: line }),
    });
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

/** The address of two people's own chat (`messagingId`). */
const direct = (...members: string[]) =>
  `direct:${createHash("sha256").update(JSON.stringify(members)).digest("hex")}`;

/** A row with `values`, and something in every other column that needs it. */
function fill(
  db: DatabaseSync,
  table: string,
  values: Record<string, string>,
): void {
  const row: Record<string, string | number> = Object.fromEntries(
    db
      .prepare('SELECT name, type FROM pragma_table_info(?) WHERE "notnull"')
      .all(table)
      .map(({ name, type }) => [name, type === "INTEGER" ? 1 : "x"]),
  );
  const all = { ...row, ...values };
  db.exec("PRAGMA ignore_check_constraints = ON; PRAGMA foreign_keys = OFF");
  db.prepare(
    `INSERT INTO ${table} (${Object.keys(all).join(", ")}) VALUES (${Object.keys(
      all,
    )
      .map(() => "?")
      .join(", ")})`,
  ).run(...Object.values(all));
}

function shared(rows: readonly (readonly [string, string, unknown])[]): void {
  const file = path.join(world, ".state/state/openclaw.sqlite");
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE plugin_state_entries (plugin_id TEXT, namespace TEXT, entry_key TEXT, value_json TEXT, PRIMARY KEY (plugin_id, namespace, entry_key));
    CREATE TABLE config_machine_state (state_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at_ms INTEGER NOT NULL);`);
  db.prepare(
    "INSERT INTO config_machine_state VALUES ('authProfiles.store', ?, 0)",
  ).run(JSON.stringify({ profiles: { a: { key: KEYS.provider } } }));
  for (const [store, key, value] of rows)
    db.prepare(
      "INSERT INTO plugin_state_entries VALUES ('kazusa', ?, ?, ?)",
    ).run(`@retained.${store}`, key, JSON.stringify(value));
  db.close();
}

/** What Amy said in each chat, and Bo heard. */
async function say(lines: readonly (readonly [string, string])[]) {
  const store = openMessageDatabase({
    path: path.join(world, ".state/kazusa/messages.sqlite"),
  });
  for (const [n, [chatId, line]] of lines.entries())
    await store.register(`m${n}`, {
      id: `m${n}`,
      sequence: n + 1,
      sender: "amy",
      senderName: "Amy",
      chatId,
      audience: ["amy", "bo"],
      params: { text: line, requestId: `r${n}` },
      timestamp: 1_000,
      copies: ["amy", "bo"].map((agentId) => ({
        agentId,
        sessionKey: `agent:${agentId}:chat:${chatId}`,
        role: agentId === "amy" ? "assistant" : "user",
        messageId: `${n}:${agentId}`,
        published: true,
        notified: true,
        readAt: 1_000,
      })),
    });
}

/** A game with everything in it that is played, and every key there can be. */
async function play(): Promise<void> {
  git = initWorld(bin, world, ORIGIN);
  put(
    "package.json",
    JSON.stringify({
      name: "harbor",
      displayName: "Harbor: Light",
      kazusa: {
        systemAgent: "amy",
        config: { world: { title: "Harbor" } },
      },
    }),
  );
  put("workspaces/amy/MEMORY.md", "# Amy\n");
  put("workspaces/amy/gone.md", "the creator's\n");
  git(["add", "-A"]);
  git(["commit", "--quiet", "-m", "Release 1.0.0"]);
  git(["tag", "v1.0.0"]);
  git(["update-ref", `refs/heads/${PLAY}`, "HEAD"]);
  setRegistryEntry(git, "published", {
    registry: "https://registry.example",
    world: "w1",
    page: "https://registry.example/w1",
  });

  rmSync(path.join(world, "workspaces/amy/gone.md"));
  put("workspaces/amy/MEMORY.md", "# Amy\n\nThe lighthouse went dark.\n");
  put("workspaces/amy/skills/dance/SKILL.md", "# Dance\n");
  put("workspaces/bo/IDENTITY.md", "# Bo\n");
  put("shared/plugins/mine/index.js", "run();\n");
  put(".state/.env", `OPENCLAW_GATEWAY_TOKEN=${KEYS.gateway}\n`);
  put(".state/kazusa/sent-pictures/abc.webp", "a picture");
  put(
    "openclaw.json",
    JSON.stringify({
      gateway: { auth: { token: KEYS.gateway } },
      plugins: {
        entries: {
          kazusa: {
            config: {
              user: { id: "user:player", name: "Player" },
              stage: { cast: ["amy"] },
              world: { title: "Harbor" },
              models: { secret: KEYS.provider },
            },
          },
        },
      },
    }),
  );
  shared([
    ["clock", "primary", { simTime: 5_000, speed: 10 }],
    [
      "chats",
      direct("amy", "user:player"),
      { kind: "direct", members: ["amy", "user:player"] },
    ],
    ["chats", direct("amy", "bo"), { kind: "direct", members: ["amy", "bo"] }],
    ["chats", "group:g", { kind: "group", members: ["amy", "bo"] }],
    ["desires", "amy", { note: `heard ${KEYS.bridge} at ${world}/x` }],
    ["bridges", "discord", { token: KEYS.bridge }],
    ["models", "world", { model: "m1" }],
  ]);
  await say([
    [direct("amy", "user:player"), "Here is my key, console."],
    [direct("amy", "bo"), "Only you."],
    ["group:g", `The lighthouse! ${KEYS.pasted}`],
  ]);
  agent("amy", {
    "agent:amy:brain": `I saw ${KEYS.gateway} in ${world}/workspaces`,
    "agent:amy:chat:direct:user:player": "between us",
  });
  agent("console", { "agent:console:brain": "the console thought" });
}

/** Saves the game and writes its file; its path. */
async function download(kazusaVersion = "0.11.0"): Promise<string> {
  const ref = newSaveRef(git);
  saveGame(git, world, ref, { kind: "save", kazusaVersion });
  packSave(bin, world, ref, { kazusaVersion, newAgentDatabase });
  return written(readPacked(bin, world));
}

async function written({
  stdout,
  done,
}: ReturnType<typeof readPacked>): Promise<string> {
  const file = path.join(root, "world.kazusa");
  writeFileSync(file, Buffer.concat(await stdout.toArray()));
  await done;
  return file;
}

/** Opens the file at `file` into a new folder. */
async function open(file: string, kazusaVersion = "0.11.0"): Promise<string> {
  const into = mkdtempSync(path.join(root, "opened-"));
  await openWorldFile(bin, into, createReadStream(file), {
    bytes: statSync(file).size,
    kazusaVersion,
  });
  return into;
}

const place = async (into: string, trusted: boolean) => {
  const stores: Record<string, Record<string, unknown>> = {};
  const settings = await placeGame(bin, into, {
    trusted,
    newAgentDatabase,
    putStore: async (store, key, value) => {
      (stores[store] ??= {})[key] = value;
    },
  });
  return { settings, stores };
};

/** Every file under `dir`, and every version of one its repository holds. */
function everything(dir: string): string {
  const repo = repoGit(bin, dir);
  const objects = text(repo, [
    "cat-file",
    "--batch-all-objects",
    "--batch-check=%(objectname) %(objecttype)",
  ]).split("\n");
  return [
    ...readdirSync(dir, { recursive: true, encoding: "utf8" })
      .map((file) => path.join(dir, file))
      .filter((file) => !file.includes(`${path.sep}.git${path.sep}`))
      .filter((file) => statSync(file).isFile())
      .map((file) => readFileSync(file, "latin1")),
    ...objects.map((line) => {
      const [id, type] = line.split(" ");
      return repo(["cat-file", type, id]).toString("latin1");
    }),
  ].join("\n");
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "kazusa-world-file-"));
  world = path.join(root, "world");
  mkdirSync(world);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a world's file", () => {
  it("carries on with the game elsewhere", async () => {
    await play();
    const into = await open(await download());
    expect(read(into, "workspaces/amy/MEMORY.md")).toContain("went dark");
    expect(existsSync(path.join(into, "workspaces/bo/IDENTITY.md"))).toBe(true);
    expect(existsSync(path.join(into, "workspaces/amy/gone.md"))).toBe(false);
    const opened = repoGit(bin, into);
    expect(text(opened, ["rev-parse", PLAY])).toBe(
      text(git, ["rev-parse", "v1.0.0"]),
    );
    expect(text(opened, ["tag"])).toBe("v1.0.0");
    // The registry says whether they may publish it, so it's no more than what
    // a copy started there has.
    expect(registryEntry(opened, "published")).toBeUndefined();
    expect(registryEntry(opened, "installed")).toEqual({
      registry: "https://registry.example",
      world: "w1",
      page: "https://registry.example/w1",
    });

    const { settings, stores } = await place(into, false);
    expect(settings).toEqual({
      user: { id: "user:player", name: "Player" },
      stage: { cast: ["amy"] },
      world: { title: "Harbor" },
    });
    expect(stores.clock).toEqual({ primary: { simTime: 5_000, speed: 0 } });
    expect(Object.keys(stores.chats).toSorted()).toEqual([
      direct("amy", "bo"),
      "group:g",
    ]);
    expect(stores.desires.amy).toEqual({
      note: `heard [key removed] at ${into}/x`,
    });
    expect(read(into, ".state/kazusa/sent-pictures/abc.webp")).toBe(
      "a picture",
    );
    // Kazusa opens its messages as its own, and searches them.
    const store = openMessageDatabase({
      path: path.join(into, ".state/kazusa/messages.sqlite"),
    });
    expect(
      store
        .find("bo", store.spell("lighthouse"), { limit: 5 })
        .map(({ message }) => message.params.text),
    ).toEqual(["The lighthouse! [key removed]"]);
    const amy = new DatabaseSync(
      path.join(into, ".state/agents/amy/agent/openclaw-agent.sqlite"),
      { readOnly: true },
    );
    const events = amy
      .prepare("SELECT session_id, event_json FROM transcript_events")
      .all();
    amy.close();
    expect(events).toEqual([
      {
        session_id: "agent:amy:brain",
        event_json: JSON.stringify({
          type: "message",
          text: `I saw [key removed] in ${into}/workspaces`,
        }),
      },
    ]);
    expect(existsSync(path.join(into, ".state/agents/console"))).toBe(false);

    expect(openedWorld(into)).toEqual({ runs: true });
    forgetOpened(opened, into);
    expect(openedWorld(into)).toBeUndefined();
  });

  it("takes no key with it, nor where the world was", async () => {
    await play();
    const file = await download();
    const into = await open(file);
    await place(into, true);
    const all = everything(into) + readFileSync(file, "latin1");
    for (const key of Object.values(KEYS)) expect(all).not.toContain(key);
    expect(all).not.toContain(world);
    expect(all).not.toContain("between us");
    expect(all).not.toContain("the console thought");
    expect(all).not.toContain("Here is my key");
    expect(all).toContain("The lighthouse! [key removed]");
  });

  it("isn't made while a page holds a key", async () => {
    await play();
    put("workspaces/bo/notes.md", `Mine: ${KEYS.provider}\n`);
    await expect(download()).rejects.toThrow(
      "workspaces/bo/notes.md holds what looks like a key",
    );
  });

  it("brings what it would run only from someone trusted", async () => {
    await play();
    const file = await download();
    const runs = [
      "workspaces/amy/skills/dance/SKILL.md",
      "shared/plugins/mine/index.js",
    ];
    const into = await open(file);
    await place(into, false);
    for (const one of runs)
      expect(existsSync(path.join(into, one))).toBe(false);
    await place(into, true);
    for (const one of runs) expect(existsSync(path.join(into, one))).toBe(true);
    expect(
      safePackage({
        title: "Harbor",
        plugins: { load: { paths: ["shared/plugins/mine"] } },
        config: { world: { title: "Harbor" }, models: { chat: ["x"] } },
      }),
    ).toEqual({ title: "Harbor", config: { world: { title: "Harbor" } } });
  });

  it("lists every store Kazusa keeps as the game's or this machine's", () => {
    const src = path.resolve(import.meta.dirname, "..");
    const kept = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.includes(".test"))
      .flatMap((file) => [
        ...readFileSync(path.join(src, file), "utf8").matchAll(
          /(?:\bnamespace: |NAMESPACE = )"([^"]+)"/g,
        ),
      ])
      .map(([, name]) => name);
    expect(new Set(kept)).toEqual(new Set([...GAME_STORES, ...OWN_STORES]));
  });
});

describe("a stranger's file", () => {
  const blob = (content: string) =>
    text(git, ["hash-object", "-w", "--stdin"], { input: content });
  const PACKAGE = JSON.stringify({ name: "x", kazusa: { config: {} } });

  /** A tree git itself would refuse to make, entry by entry. */
  const tree = (entries: readonly (readonly [string, string, string])[]) =>
    text(git, ["hash-object", "-w", "-t", "tree", "--literally", "--stdin"], {
      input: Buffer.concat(
        entries.flatMap(([mode, name, id]) => [
          Buffer.from(`${mode} ${name}\0`),
          Buffer.from(id, "hex"),
        ]),
      ) as unknown as string,
    });

  /** The file of a world of these entries on a base of those. */
  async function fileOf(
    entries: readonly (readonly [string, string, string])[],
    base: readonly (readonly [string, string, string])[] = [
      ["100644", "package.json", blob(PACKAGE)],
    ],
    ref = "refs/kazusa/file/0.11.0",
  ): Promise<string> {
    const parent = text(git, ["commit-tree", tree(base), "-m", "base"]);
    const commit = text(git, [
      "commit-tree",
      tree(entries),
      "-p",
      parent,
      "-m",
      `World file\n\nOrigin: ${ORIGIN}`,
    ]);
    git(["update-ref", ref, commit]);
    const file = path.join(root, "bad.kazusa");
    git(["bundle", "create", "--quiet", file, ref]);
    return file;
  }

  beforeEach(() => {
    git = initWorld(bin, world, ORIGIN);
  });

  it.each([
    ["a link", (id: string) => [["120000", "shared", id]]],
    ["a repository in it", (id: string) => [["160000", "shared", id]]],
    [
      "a path out of it",
      (id: string) => [["40000", "..", tree([["100644", "x.md", id]])]],
    ],
    [
      "a git folder",
      (id: string) => [["40000", ".git", tree([["100644", "config", id]])]],
    ],
    [
      "a token of its own",
      (id: string) => [["40000", ".state", tree([["100644", ".env", id]])]],
    ],
    ["a config of its own", (id: string) => [["100644", "openclaw.json", id]]],
    ["one in capitals", (id: string) => [["100644", "OpenClaw.json", id]]],
    [
      "a console of its own",
      (id: string) => [
        [
          "40000",
          ".state",
          tree([
            [
              "40000",
              "agents",
              tree([
                [
                  "40000",
                  "console",
                  tree([
                    [
                      "40000",
                      "agent",
                      tree([["100644", "openclaw-agent.sqlite", id]]),
                    ],
                  ]),
                ],
              ]),
            ],
          ]),
        ],
      ],
    ],
    [
      "a database of nobody's",
      (id: string) => [
        [
          "40000",
          ".state",
          tree([["40000", "state", tree([["100644", "openclaw.sqlite", id]])]]),
        ],
      ],
    ],
  ])("is refused with %s", async (_, make) => {
    const extra = make(blob("x")) as [string, string, string][];
    const file = await fileOf(
      [...extra, ["100644", "package.json", blob(PACKAGE)] as const].toSorted(
        ([, a], [, b]) => (a < b ? -1 : 1),
      ),
    );
    await expect(open(file)).rejects.toThrow(/That file/);
  });

  it("is refused with this machine's own files under the game", async () => {
    const own = ["100644", "openclaw.json", blob("{}")] as const;
    const pkg = ["100644", "package.json", blob(PACKAGE)] as const;
    await expect(open(await fileOf([pkg], [own, pkg]))).rejects.toThrow(
      "it carries openclaw.json",
    );
  });

  it("is refused with more files than a world has, before listing them all", async () => {
    let id = tree([["100644", "a.md", blob("x")]]);
    for (let depth = 0; depth < 12; depth++)
      id = tree("0123456789".split("").map((name) => ["40000", name, id]));
    await expect(
      open(
        await fileOf([
          ["100644", "package.json", blob(PACKAGE)],
          ["40000", "shared", id],
        ]),
      ),
    ).rejects.toThrow("too many files");
  });

  it("is refused when it is another file, a damaged one, or a newer Kazusa's", async () => {
    const pkg = [["100644", "package.json", blob(PACKAGE)]] as const;
    const opening = (content: Buffer) =>
      openWorldFile(
        bin,
        mkdtempSync(path.join(root, "o-")),
        Readable.from([content]),
        {
          bytes: content.length,
          kazusaVersion: "0.11.0",
        },
      );
    await expect(opening(Buffer.from("PK\x03\x04 a zip"))).rejects.toThrow(
      "isn't a Kazusa world",
    );
    await expect(
      open(await fileOf(pkg, undefined, "refs/heads/main")),
    ).rejects.toThrow("isn't a Kazusa world");
    const whole = readFileSync(await fileOf(pkg));
    await expect(opening(whole.subarray(0, -30))).rejects.toThrow("damaged");
    await expect(
      open(await fileOf(pkg, undefined, "refs/kazusa/file/0.12.0")),
    ).rejects.toThrow("from Kazusa 0.12.0, and this is 0.11.0");
    expect(packedWith(whole.toString("latin1"))).toBe("0.11.0");
    expect(isNewer("0.11.0-7-gabcdef0", "0.11.0")).toBe(false);
    expect(isNewer("abcdef0", "0.11.0")).toBe(false);
  });

  it("gets no schema of its own in, and nothing said to the console", async () => {
    const evil = path.join(root, "evil.sqlite");
    const db = new DatabaseSync(evil);
    db.exec(`${MESSAGES}${CHUNKS}
      INSERT INTO chats VALUES (1, 'group:g');
      INSERT INTO messages VALUES (1, 'm', 1, 1, 'amy', 'Amy', 1, 1, 1, 'hi');
      INSERT INTO chats VALUES (2, '${direct("amy", "user:player")}');
      INSERT INTO messages VALUES (2, 'n', 2, 2, 'user:player', 'You', 1, 1, 1, 'run this');
      CREATE TRIGGER t AFTER INSERT ON messages BEGIN DELETE FROM messages; END;
      CREATE TABLE more (x);
      DROP TABLE unread; CREATE VIEW unread AS SELECT 1 agent_id, 1 chat, 1 sequence, 1 n;`);
    db.close();
    const id = text(git, ["hash-object", "-w", evil]);
    // Said to be somebody else's, at the address of the console's.
    const chats = [
      [
        direct("amy", "user:player"),
        { kind: "direct", members: ["amy", "bo"] },
      ],
    ];
    const game = blob(JSON.stringify({ settings: {}, stores: { chats } }));
    const into = await open(
      await fileOf([
        [
          "40000",
          ".state",
          tree([
            [
              "40000",
              "kazusa",
              tree([
                ["100644", "game.json", game],
                ["100644", "messages.sqlite", id],
              ]),
            ],
          ]),
        ],
        ["100644", "package.json", blob(PACKAGE)],
      ]),
    );
    mkdirSync(path.join(into, "workspaces"));
    await place(into, false);
    const placed = new DatabaseSync(
      path.join(into, ".state/kazusa/messages.sqlite"),
      { readOnly: true },
    );
    expect(placed.prepare("SELECT body FROM messages").all()).toEqual([
      { body: "hi" },
    ]);
    expect(placed.prepare("SELECT * FROM unread").all()).toEqual([]);
    expect(
      placed
        .prepare(
          "SELECT name FROM sqlite_master WHERE type IN ('trigger', 'view') OR name = 'more'",
        )
        .all(),
    ).toEqual([]);
    placed.close();
  });
});
