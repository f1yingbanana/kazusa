import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type * as Fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { zstdDecompressSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { openOpenClawAgentDatabase } from "openclaw/plugin-sdk/sqlite-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMessageDatabase } from "../messaging/message-database.ts";
import { CHUNKS, MESSAGES } from "../messaging/message-tables.ts";
import { planUpdate } from "../world-update/plan.ts";
import { commitTree } from "../world-update/tree.ts";
import { GAME_STORES, OWN_STORES, writtenAs } from "./game-data.ts";
import { findGit, repoGit, text, type Git } from "./git.ts";
import {
  forgetOpened,
  initWorld,
  isClone,
  isUntrusted,
  openedWorld,
  originOf,
  PLAY,
  registryEntry,
  setRegistryEntry,
  STARTER_ORIGIN,
} from "./repo.ts";
import { plainArt } from "./plain-picture.ts";
import { loadGame, newSaveRef, saveGame, SHARED_DB } from "./saves.ts";
import { clearAway } from "./old-worlds.ts";
import {
  clearPlaced,
  forgetPacked,
  isNewer,
  openWorldFile,
  PACKED,
  packedWith,
  packSave,
  placeGame,
  readPacked,
} from "./world-file.ts";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return { ...fs, statfsSync: vi.fn(fs.statfsSync) };
});

const bin = findGit(process.cwd())!;
const ORIGIN = "https://git.example/harbor.git";
const KEYS = {
  provider: "planted-provider-key-0001",
  bridge: "planted-bridge-token-0002",
  gateway: "planted-gateway-token-0003",
  pasted: "sk-planted00000000000000004",
  // OpenClaw itself takes the one above out of what it keeps, but not this.
  other: `nvapi-planted${"0".repeat(48)}5`,
  // One JSON writes otherwise than it is.
  quoted: 'planted-"quoted\\key"-0006',
  member: "planted-access-code-0007",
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

/**
 * What the installed OpenClaw makes of Bo's database in the world at `dir`: Bo
 * is told each of `lines`, and what they then have is read back.
 */
function openclaw(dir: string, lines: readonly string[]): string[] {
  const at = path.join(dir, ".state/agents/bo");
  const stateDir = mkdtempSync(path.join(root, "openclaw-"));
  const own = path.join(stateDir, "agents/bo");
  if (existsSync(at)) cpSync(at, own, { recursive: true });
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { patchSessionEntry } from "openclaw/plugin-sdk/session-store-runtime";
      import {
        appendSessionTranscriptMessageByIdentityStrict as append,
        readVisibleSessionTranscriptMessageEntries as read,
      } from "openclaw/plugin-sdk/session-transcript-runtime";
      const target = { agentId: "bo", sessionKey: "agent:bo:chat:group:g", sessionId: "told" };
      const lines = JSON.parse(process.argv[1]);
      if (lines.length)
        await patchSessionEntry({ ...target, fallbackEntry: { sessionId: "told", updatedAt: 1 }, update: () => ({ sessionId: "told" }) });
      for (const [n, text] of lines.entries())
        await append({ ...target, message: { role: "user", content: [{ type: "text", text }], timestamp: n + 1, idempotencyKey: "k" + n } });
      const entries = await read(target);
      process.stdout.write(JSON.stringify(entries.map(({ message }) => message.content[0].text)));
      `,
      JSON.stringify(lines),
    ],
    {
      env: {
        ...process.env,
        OPENCLAW_STATE_DIR: stateDir,
        OPENCLAW_CONFIG_PATH: path.join(root, "none.json"),
      },
      encoding: "utf8",
    },
  );
  cpSync(own, at, { recursive: true });
  return JSON.parse(out) as string[];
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
  put(".state/kazusa/sent-pictures/abc.gif", "a picture");
  put(
    ".state/kazusa/access.json",
    JSON.stringify({ public: false, members: [{ code: KEYS.member }] }),
  );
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
    ["models", "world", { model: "m1", apiKey: KEYS.quoted }],
  ]);
  await say([
    [direct("amy", "user:player"), "Here is my key, console."],
    [direct("amy", "bo"), "Only you."],
    ["group:g", `The lighthouse! ${KEYS.pasted}`],
    ["group:g", `Come in with ${KEYS.member}`],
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
  const { commit } = await packSave(bin, world, ref, {
    kazusaVersion,
    newAgentDatabase,
  });
  return written(readPacked(bin, world, commit));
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

const place = async (
  into: string,
  trusted: boolean,
  offered: readonly string[] = [],
) => {
  const stores: Record<string, Record<string, unknown>> = {};
  const settings = await placeGame(bin, into, {
    expected: openedWorld(into)!.commit,
    trusted,
    isOffered: (address) => offered.some((one) => address.startsWith(one)),
    newAgentDatabase,
    putStore: async (store, key, value) => {
      (stores[store] ??= {})[key] = value;
    },
  });
  return { settings, stores };
};

const ZSTD = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** A file's text, a database's row by row and unpacked. */
function readable(content: Buffer): string {
  if (!content.subarray(0, 15).equals(Buffer.from("SQLite format 3")))
    return content.toString("latin1");
  const file = path.join(root, "readable.sqlite");
  for (const suffix of ["", "-wal", "-shm"])
    rmSync(`${file}${suffix}`, { force: true });
  writeFileSync(file, content);
  const db = new DatabaseSync(file);
  const values = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .flatMap(({ name }) => db.prepare(`SELECT * FROM "${String(name)}"`).all())
    .flatMap((row) => Object.values(row));
  db.close();
  return [
    content.toString("latin1"),
    ...values.map((value) =>
      !(value instanceof Uint8Array)
        ? String(value)
        : (ZSTD.equals(value.subarray(0, 4))
            ? zstdDecompressSync(value)
            : Buffer.from(value)
          ).toString("latin1"),
    ),
  ].join("\n");
}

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
      .map((file) => readable(readFileSync(file))),
    ...objects.map((line) => {
      const [id, type] = line.split(" ");
      return readable(repo(["cat-file", type, id]));
    }),
  ].join("\n");
}

/** What must never leave this machine that is in `all`. */
const leaked = (all: string) =>
  [...Object.values(KEYS), world].filter((one) => all.includes(one));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "kazusa-world-file-"));
  world = path.join(root, "world");
  mkdirSync(world);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Every one runs git, and most the Gateway's databases.
vi.setConfig({ testTimeout: 40_000 });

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
    expect(read(into, ".state/kazusa/sent-pictures/abc.gif")).toBe("a picture");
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

    expect(openedWorld(into)?.savedAt).toMatch(/^20\d\d-.*Z$/);
    forgetOpened(opened, into);
    expect(openedWorld(into)).toBeUndefined();
  });

  it("takes no key with it, nor where the world was", async () => {
    await play();
    const file = await download();
    const into = await open(file);
    await place(into, true);
    const all = everything(into) + readFileSync(file, "latin1");
    expect(leaked(all)).toEqual([]);
    expect(all).not.toContain("between us");
    expect(all).not.toContain("the console thought");
    expect(all).not.toContain("Here is my key");
    expect(all).toContain("The lighthouse! [key removed]");
    expect(all).toContain("Come in with [key removed]");
  });

  it("cleans what OpenClaw keeps compressed", async () => {
    await play();
    const long = (text: string) =>
      `${text} ${"and so it went on, ".repeat(99)}`;
    const said = [
      long("The tide came in."),
      long(`The key is ${KEYS.provider}, or ${KEYS.other}.`),
      long(`It is in ${world}/shared.`),
    ];
    expect(openclaw(world, said)).toEqual(said);
    const file = "agents/bo/agent/openclaw-agent.sqlite";
    const packed = (dir: string) => {
      const db = new DatabaseSync(path.join(dir, ".state", file));
      const rows = db
        .prepare(
          "SELECT event_zstd IS NOT NULL packed FROM transcript_events WHERE event_utf8_bytes > 1024 ORDER BY seq",
        )
        .all();
      db.close();
      return rows.map((row) => row.packed);
    };
    // Else this shows nothing.
    expect(packed(world)).toEqual([1, 1, 1]);

    const into = await open(await download());
    await place(into, false);
    const all = everything(into);
    expect(leaked(all)).toEqual([]);
    expect(all).toContain("The tide came in.");
    expect(packed(into)).toEqual([1, 0, 0]);
    expect(openclaw(into, [])).toEqual([
      said[0],
      long("The key is [key removed], or [key removed]."),
      long(`It is in ${into}/shared.`),
    ]);
  });

  it("finds a key after whatever JSON writes before it", async () => {
    await play();
    const lines = ["\n", "\t", "\u000b", "\r\n"].flatMap((before) =>
      [KEYS.other, KEYS.quoted, KEYS.provider].map(
        (key) => `Mine:${before}${key}`,
      ),
    );
    const all = [...lines, JSON.stringify({ lines })];
    // Short ones, and ones OpenClaw keeps compressed.
    const said = ["", "and so on, ".repeat(120)].flatMap((rest) =>
      all.map((line) => `${line} ${rest}`),
    );
    expect(openclaw(world, said)).toHaveLength(said.length);
    const db = new DatabaseSync(
      path.join(world, ".state/state/openclaw.sqlite"),
    );
    db.prepare(
      "INSERT INTO plugin_state_entries VALUES ('kazusa', '@retained.desires', 'bo', ?)",
    ).run(JSON.stringify({ lines: all }));
    db.close();
    const file = await download();
    const into = await open(file);
    const { stores } = await place(into, true);
    const out = everything(into) + JSON.stringify(stores);
    const forms = Object.values(KEYS).flatMap(writtenAs);
    expect(forms.filter((one) => out.includes(one))).toEqual([]);
    expect(out).toContain("Mine:\\n[key removed]");
  });

  it("takes out what a sent photo says of where it was taken", async () => {
    await play();
    const part = (marker: number, data: string) => {
      const head = Buffer.from([0xff, marker, 0, 0]);
      head.writeUInt16BE(data.length + 2, 2);
      return Buffer.concat([head, Buffer.from(data, "latin1")]);
    };
    const photo = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      part(0xe1, "Exif\0\0 taken at home"),
      part(0xdb, "table"),
      Buffer.from([0xff, 0xd9]),
    ]);
    const sent = ".state/kazusa/sent-pictures";
    writeFileSync(path.join(world, sent, "photo.jpg"), photo);
    put(`${sent}/broken.jpg`, "no picture, taken at home");
    const into = await open(await download());
    await place(into, false);
    expect(readFileSync(path.join(into, sent, "photo.jpg"))).toEqual(
      plainArt("photo.jpg", photo),
    );
    expect(existsSync(path.join(into, sent, "broken.jpg"))).toBe(false);
    expect(everything(into)).not.toContain("taken at home");
  });

  it("isn't made when the pictures it stores again would fill the disk", async () => {
    await play();
    const MB = 1024 ** 2;
    for (const name of ["a", "b", "c"])
      writeFileSync(
        path.join(world, `.state/kazusa/sent-pictures/${name}.jpg`),
        Buffer.alloc(9 * MB, name),
      );
    // As much as Kazusa leaves free, and room for two of them.
    const bavail = 220 * MB;
    vi.mocked(statfsSync).mockReturnValueOnce({
      ...statfsSync(world),
      bavail,
      bsize: 1,
    });
    const refused = await download().catch((error: unknown) => error);
    expect(refused).toMatchObject({
      about: { problem: "no-room", free: bavail },
    });
    // And one more, while it's on its way into git.
    const { needed } = (refused as { about: { needed: number } }).about;
    expect(needed).toBeGreaterThan((200 + 4 * 9) * MB);
    expect(needed).toBeLessThan((200 + 5 * 9) * MB);
  });

  it("isn't made with nobody in it, since nobody could open that", async () => {
    await play();
    for (const id of readdirSync(path.join(world, "workspaces")))
      rmSync(path.join(world, "workspaces", id), { recursive: true });
    // What Kazusa would run is no character.
    put("workspaces/amy/skills/greet/SKILL.md", "x");
    await expect(download()).rejects.toMatchObject({
      about: { problem: "empty" },
    });
  });

  it("isn't made while a page holds a key", async () => {
    await play();
    for (const [file, holds] of [
      ["workspaces/bo/notes.md", `Mine: ${KEYS.provider}\n`],
      ["shared/stats.json", JSON.stringify({ note: `Mine:\n${KEYS.other}` })],
      ["shared/stats.json", JSON.stringify({ note: `Mine: ${KEYS.quoted}` })],
      ["workspaces/amy/skills/dance/settings.toml", `KEY=${KEYS.pasted}\n`],
      // Across the first part of one too big to read whole.
      [
        "shared/plugins/mine/data.bin",
        `${"-".repeat(32 * 1024 ** 2 - 10)} ${KEYS.pasted}`,
      ],
    ] as const) {
      put(file, holds);
      await expect(download()).rejects.toMatchObject({
        about: { problem: "key", file },
      });
      rmSync(path.join(world, file));
    }
  });

  it("isn't made while a version since its release holds a key", async () => {
    await play();
    const notes = "workspaces/amy/notes.md";
    const commit = (holds: string) => {
      put(notes, holds);
      git(["add", notes]);
      git(["commit", "--quiet", "-m", "Notes"]);
      git(["update-ref", `refs/heads/${PLAY}`, "HEAD"]);
      return text(git, ["rev-parse", "--short", "HEAD"]);
    };
    const held = commit(`Mine: ${KEYS.provider}\n`);
    commit("Mine.\n");
    const refused = () =>
      expect(download()).rejects.toMatchObject({
        about: { problem: "key", file: `${notes} (commit ${held})` },
      });
    await refused();
    // A tag made by hand releases nothing at a registry, nor from the starter.
    git(["tag", "v1.1.0"]);
    git(["update-ref", "refs/remotes/usb/main", "HEAD"]);
    await refused();
    for (const as of ["published", "installed"] as const)
      setRegistryEntry(git, as, { registry: "", world: "" });
    git(["config", "remote.origin.url", STARTER_ORIGIN]);
    await refused();
    // At a git address it does, so that is no secret any more.
    git(["config", "remote.origin.url", ORIGIN]);
    await expect(download()).resolves.toBeTruthy();
    git(["tag", "vacation", "v1.1.0"]);
    git(["tag", "-d", "v1.1.0"]);
    await refused();
  });

  it("isn't read out once another was made", async () => {
    await play();
    await download();
    expect(() => readPacked(bin, world, "a".repeat(40))).toThrow("no file");
    const made = text(git, ["for-each-ref", "--format=%(objectname)", PACKED]);
    forgetPacked(git, "a".repeat(40));
    expect(text(git, ["for-each-ref", PACKED])).toContain(made);
    forgetPacked(git, made);
    expect(text(git, ["for-each-ref", PACKED])).toBe("");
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
    // As a kill leaves it.
    put(".git/kazusa-file-index.lock", "", into);
    await place(into, true);
    for (const one of runs) expect(existsSync(path.join(into, one))).toBe(true);
    // Setup failed there, and they thought better of it.
    await place(into, false);
    for (const one of runs)
      expect(existsSync(path.join(into, one))).toBe(false);
  });

  it("updates from its own address only for someone trusted, else from one Kazusa offers", async () => {
    await play();
    const into = await open(await download());
    const opened = repoGit(bin, into);
    const from = () => [
      originOf(opened),
      registryEntry(opened, "installed")?.registry,
    ];
    expect(from()).toEqual([undefined, undefined]);
    await place(into, true);
    expect(from()).toEqual([ORIGIN, "https://registry.example"]);
    // The registry says whether they may publish it, so it's no more than what
    // a copy started there has.
    expect(registryEntry(opened, "published")).toBeUndefined();
    expect(registryEntry(opened, "installed")).toEqual({
      registry: "https://registry.example",
      world: "w1",
      page: "https://registry.example/w1",
    });
    await place(into, false);
    expect(from()).toEqual([undefined, undefined]);
    expect(isClone(into)).toBe(true);
    await place(into, false, ["https://registry.example"]);
    expect(from()).toEqual([
      "https://registry.example",
      "https://registry.example",
    ]);
  });

  it("has no address of this machine's network", async () => {
    await play();
    git(["config", "remote.origin.url", "https://192.168.0.5/harbor.git"]);
    setRegistryEntry(git, "published", {
      registry: "https://10.0.0.9",
      world: "w1",
    });
    const file = await download();
    expect(readFileSync(file, "latin1")).not.toContain("192.168.0.5");
    const into = await open(file);
    await place(into, true);
    expect(originOf(repoGit(bin, into))).toBeUndefined();
    expect(registryEntry(repoGit(bin, into), "installed")).toBeUndefined();
  });

  it("dresses the console as nobody unless someone trusted made it", async () => {
    await play();
    const into = await open(await download());
    const kazusa = () =>
      (JSON.parse(read(into, "package.json")) as { kazusa: unknown }).kazusa;
    await place(into, false);
    expect(kazusa()).toEqual({ config: { world: { title: "Harbor" } } });
    const opened = repoGit(bin, into);
    expect(isUntrusted(opened)).toBe(true);
    // Its own creator's next version says who it is, and isn't listened to.
    const theirs = {
      ...(JSON.parse(text(opened, ["show", "v1.0.0:package.json"])) as {
        kazusa: object;
      }),
      description: "Now with a harbor.",
    };
    const input = JSON.stringify(theirs);
    const blob = text(opened, ["hash-object", "-w", "--stdin"], { input });
    const next = text(opened, ["mktree"], {
      input: `100644 blob ${blob}\tpackage.json\n`,
    });
    const release = text(opened, ["commit-tree", next, "-m", "2.0.0"]);
    const update = () => {
      const tree = commitTree(opened, release);
      return planUpdate(into, tree, tree, {
        layout: "keep",
        keepConsole: isUntrusted(opened),
      }).changes.find(({ path: file }) => file === "package.json");
    };
    expect(JSON.parse(update()!.text!)).toEqual({
      ...theirs,
      kazusa: { config: { world: { title: "Harbor" } } },
    });
    // Nor after a save is loaded, which brings the files of its time.
    put("openclaw.json", "{}", into);
    const ref = newSaveRef(opened);
    saveGame(opened, into, ref, { kind: "save", kazusaVersion: "0.11.0" });
    put("workspaces/amy/MEMORY.md", "# Later\n", into);
    loadGame(opened, into, ref);
    expect(read(into, "workspaces/amy/MEMORY.md")).toContain("went dark");
    expect(kazusa()).not.toHaveProperty("systemAgent");
    expect(isUntrusted(opened)).toBe(true);
    // Whom its owner picks is theirs, and stays.
    put(
      "package.json",
      JSON.stringify({ name: "harbor", kazusa: { systemAgent: "bo" } }),
      into,
    );
    expect(JSON.parse(update()!.text!)).toMatchObject({
      kazusa: { systemAgent: "bo" },
    });

    // Ticked, had it been set up again.
    rmSync(path.join(into, "openclaw.json"));
    await place(into, true);
    expect(kazusa()).toMatchObject({ systemAgent: "amy" });
    expect(isUntrusted(opened)).toBe(false);
  });

  describe("whose world was never set up", () => {
    /** Puts the game in `into`'s own databases, after `at` each part of it. */
    const placing = (into: string, at: (part: string) => void) => {
      const db = new DatabaseSync(path.join(into, SHARED_DB));
      const insert = db.prepare(
        "INSERT OR REPLACE INTO plugin_state_entries VALUES ('kazusa', ?, ?, ?)",
      );
      return placeGame(bin, into, {
        expected: openedWorld(into)!.commit,
        trusted: false,
        isOffered: () => false,
        newAgentDatabase: (id, file) => {
          at(id);
          // Each try is a process of its own, and OpenClaw's keeps them open.
          const made = path.join(
            mkdtempSync(path.join(root, "db-")),
            "a.sqlite",
          );
          newAgentDatabase(id, made).exec("PRAGMA wal_checkpoint(TRUNCATE)");
          cpSync(made, file);
          return new DatabaseSync(file);
        },
        putStore: async (store, key, value) => {
          at(store);
          insert.run(`@retained.${store}`, key, JSON.stringify(value));
        },
      }).finally(() => db.close());
    };
    const dying = (part: string) => (at: string) => {
      if (at === part) throw new Error("killed");
    };
    /** What is in `.state/`: its files, and what the shared database holds. */
    const kept = (into: string) => {
      const db = new DatabaseSync(path.join(into, SHARED_DB));
      const rows = [
        ...db
          .prepare("SELECT namespace, entry_key FROM plugin_state_entries")
          .all(),
        ...db.prepare("SELECT value_json FROM config_machine_state").all(),
      ].map((row) => Object.values(row).join(" "));
      db.close();
      return [
        ...readdirSync(path.join(into, ".state"), {
          recursive: true,
          encoding: "utf8",
        }).filter((file) => !/-(?:wal|shm)$/.test(file)),
        ...rows,
      ].toSorted();
    };
    /** The file opened, where there are keys and something of another's. */
    const opened = async () => {
      const into = await open(await download());
      const file = path.join(into, SHARED_DB);
      mkdirSync(path.dirname(file), { recursive: true });
      cpSync(path.join(world, SHARED_DB), file);
      const db = new DatabaseSync(file);
      db.exec(`DELETE FROM plugin_state_entries WHERE namespace <> '@retained.models';
        INSERT INTO plugin_state_entries VALUES ('kazusa', '@retained.desires', 'zed', '{}');`);
      db.close();
      put(".state/.env", "OPENCLAW_GATEWAY_TOKEN=t\n", into);
      put(".state/agents/zed/agent/openclaw-agent.sqlite", "zed's", into);
      put(".state/kazusa/sent-pictures/zed.gif", "zed's", into);
      return into;
    };

    it.each(["amy", "chats", "desires"])(
      "leaves nothing for the next one when it ended at %s",
      async (part) => {
        await play();
        const into = await opened();
        const opening = repoGit(bin, into);
        const before = kept(into);
        expect(before.join()).toContain(KEYS.provider);
        await expect(placing(into, dying(part))).rejects.toThrow("killed");
        expect(kept(into)).not.toEqual(before);
        clearPlaced(opening, into);
        expect(kept(into)).toEqual(before);

        // Tried again it is all there, and stays once its world is set up.
        await placing(into, () => {});
        const placed = kept(into);
        expect(placed.join()).toContain("@retained.chats group:g");
        await expect(placing(into, dying(part))).rejects.toThrow("killed");
        await placing(into, () => {});
        expect(kept(into)).toEqual(placed);
        forgetOpened(opening, into);
        clearPlaced(opening, into);
        expect(kept(into)).toEqual(placed);
      },
    );

    it("can go without a copy after a Start that didn't finish, unless edited", async () => {
      await play();
      const into = await opened();
      for (const file of ["agents/zed", "kazusa/sent-pictures"])
        rmSync(path.join(into, ".state", file), { recursive: true });
      const shared = new DatabaseSync(path.join(into, SHARED_DB));
      shared.exec("DELETE FROM plugin_state_entries WHERE entry_key = 'zed'");
      shared.close();
      const pkg = path.join(into, "package.json");
      const asOpened = readFileSync(pkg, "utf8");
      const away = (dir: string) =>
        clearAway(bin, dir, {
          appDir: root,
          trash: path.join(dir, ".state/arriving/old"),
          isLive: true,
        });

      await expect(placing(into, dying("desires"))).rejects.toThrow("killed");
      put(".state/state/openclaw-quarantine.sqlite", "OpenClaw's", into);
      expect(readFileSync(pkg, "utf8")).not.toBe(asOpened);
      const edited = path.join(root, "edited");
      cpSync(into, edited, { recursive: true });
      put("package.json", `${readFileSync(pkg, "utf8")}\n`, edited);
      for (const dir of [into, edited]) clearPlaced(repoGit(bin, dir), dir);
      expect(readFileSync(pkg, "utf8")).toBe(asOpened);
      expect(await away(into)).toBeUndefined();
      expect(readdirSync(into)).toEqual([".state"]);
      expect(await away(edited)).toContain("old-worlds");
    });

    it("goes by the file, whatever is left of the world", async () => {
      await play();
      const into = await opened();
      const before = kept(into);
      await placing(into, () => {});
      rmSync(path.join(into, "workspaces"), { recursive: true });
      clearPlaced(repoGit(bin, into), into);
      expect(kept(into)).toEqual(before);
    });

    it("never touches a world that is set up, however late it's asked", async () => {
      await play();
      const into = await opened();
      await placing(into, () => {});
      put("openclaw.json", "{}", into);
      const played = kept(into);
      await expect(placing(into, () => {})).rejects.toThrow("set up already");
      expect(kept(into)).toEqual(played);
    });

    it("goes on when it ended before OpenClaw had made its tables", async () => {
      await play();
      const into = await open(await download());
      const file = path.join(into, SHARED_DB);
      mkdirSync(path.dirname(file), { recursive: true });
      new DatabaseSync(file).close();
      put(".git/kazusa-placing", "", into);
      clearPlaced(repoGit(bin, into), into);
      expect(existsSync(path.join(into, ".git/kazusa-placing"))).toBe(false);
    });

    it("takes nothing away before any of it was put there", async () => {
      await play();
      const into = await opened();
      // As a game of somebody's has it, with the same people in it.
      put(".state/agents/amy/agent/openclaw-agent.sqlite", "hers", into);
      put(".state/kazusa/messages.sqlite", "theirs", into);
      const before = kept(into);
      clearPlaced(repoGit(bin, into), into);
      expect(kept(into)).toEqual(before);
    });

    it("stops when another is picked meanwhile", async () => {
      await play();
      const into = await opened();
      const before = kept(into);
      const put = placing(into, (at) => {
        // Only what was on its way in already still gets there.
        if (at === "chats") clearPlaced(repoGit(bin, into), into);
      });
      await expect(put).rejects.toThrow("another world");
      expect(kept(into).filter((one) => !before.includes(one))).toHaveLength(1);
    });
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

  const somebody = () =>
    tree([["40000", "amy", tree([["100644", "IDENTITY.md", blob("# Amy")]])]]);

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

  it("is refused when its game isn't one, before any of it is put in place", async () => {
    const game = (value: unknown) => {
      const file = blob(JSON.stringify(value));
      const kazusa = tree([["100644", "game.json", file]]);
      return fileOf([
        ["40000", ".state", tree([["40000", "kazusa", kazusa]])],
        ["100644", "package.json", blob(PACKAGE)],
        ["40000", "workspaces", somebody()],
      ]);
    };
    const user = { id: "user:me", name: "Me" };
    await open(await game({ settings: { user }, stores: {} }));
    for (const bad of [
      { settings: { user: { ...user, id: "../me" } }, stores: {} },
      { settings: { user }, stores: { desires: [[{}, 1]] } },
      { settings: { user }, stores: { chats: [["direct:x", {}]] } },
    ])
      await expect(open(await game(bad))).rejects.toThrow(
        "its game can't be read",
      );
  });

  it("is refused with nobody in it", async () => {
    const pkg = ["100644", "package.json", blob(PACKAGE)] as const;
    const readme = tree([["100644", "README.md", blob("x")]]);
    for (const entries of [
      [pkg],
      [pkg, ["100644", "workspaces", blob("x")] as const],
      [pkg, ["40000", "workspaces", readme] as const],
    ])
      await expect(open(await fileOf(entries))).rejects.toThrow(
        "there is nobody in it",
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
        ["40000", "workspaces", somebody()],
      ]),
    );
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
