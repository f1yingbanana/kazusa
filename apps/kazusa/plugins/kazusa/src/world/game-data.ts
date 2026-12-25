import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DatabaseSync as Database } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";
import {
  CHUNKS,
  MESSAGES,
  MESSAGES_VERSION,
} from "../messaging/message-tables.ts";
import { SECRET } from "./publish.ts";

/**
 * What of a game's databases goes in a world's file (`world-file.ts`), and how:
 * always as rows of the tables and stores listed here, put into a new database
 * with a schema of our own. So nothing unlisted leaves this machine with one,
 * and none of a stranger's schema gets in with one. Node's own modules only,
 * like `saves.ts`.
 */

/** The stores (`openKeyedStore`) that are the game's. */
export const GAME_STORES: readonly string[] = [
  "chats",
  "clock",
  "desires",
  "familiarity",
  "friends",
  "inbox",
  "location",
  "memory",
  "migrations",
  "milestones",
  "records",
  "stage",
  "stats",
  "tasks",
  "turn-notes",
];

/**
 * The rest, which stay: this machine's keys, links and settings, what sending a
 * message is in the middle of, and what the models cost.
 */
export const OWN_STORES: readonly string[] = [
  "bridges",
  "contextSettings",
  "decisions",
  "models",
  "outbox",
  "providerSettings",
  "userSettings",
];

/** The console's own agent, as setup names it. */
const CONSOLE = "console";

/** What the world's chats and characters' stores keep, by store and key. */
export type GameStores = Readonly<
  Record<string, readonly (readonly [key: string, value: unknown])[]>
>;

/** Text to put in place of other text, wherever it is. */
export type Replacements = ReadonlyMap<string, string>;

const SECRETS = new RegExp(SECRET, "g");

/**
 * `text` inside JSON that is a string of JSON's, inside JSON, and as it is: the
 * longest first, or taking out a shorter one would leave half an escape.
 */
export function writtenAs(text: string): string[] {
  const inside = JSON.stringify(text).slice(1, -1);
  return [JSON.stringify(inside).slice(1, -1), inside, text];
}

/** With what looks like a key taken out too, whoever's it is. */
export function replaceIn(value: string, replacements: Replacements): string {
  let out = value;
  for (const [from, to] of replacements) out = out.replaceAll(from, to);
  return out.replace(SECRETS, REMOVED);
}

/** What stands where a key was. */
export const REMOVED = "[key removed]";

/**
 * The game's stores less what is the console's, which runs commands for its
 * owner and may have been given a key: what is kept of it, and its chat, the
 * only one a person has (`brainFor`). Asked of a stranger's too, whose word on
 * what was said there the console would take for its owner's.
 */
export const withoutConsole = (stores: GameStores): GameStores =>
  Object.fromEntries(
    GAME_STORES.map((name) => [
      name,
      (stores[name] ?? []).filter(([key, value]) => {
        if (key === CONSOLE) return false;
        if (name !== "chats" || !key.startsWith("direct:")) return true;
        const { members } = value as { members: string[] };
        const id = createHash("sha256")
          .update(JSON.stringify(members.toSorted()))
          .digest("hex");
        return (
          key === `direct:${id}` &&
          !members.some((member) => member.startsWith("user:"))
        );
      }),
    ]).filter(([, entries]) => entries.length),
  ) as GameStores;

/** The game's stores from OpenClaw's shared database, as they are. */
export function readStores(shared: DatabaseSync): GameStores {
  const read = shared.prepare(
    "SELECT entry_key, value_json FROM plugin_state_entries WHERE plugin_id = 'kazusa' AND namespace = ? ORDER BY entry_key",
  );
  return withoutConsole(
    Object.fromEntries(
      GAME_STORES.map((name) => [
        name,
        read
          .all(`@retained.${name}`)
          .map(({ entry_key: key, value_json: json }) => [
            String(key),
            JSON.parse(String(json)) as unknown,
          ]),
      ]),
    ),
  );
}

/** Takes the entries of `stores` out of OpenClaw's shared database again. */
export function removeStores(shared: DatabaseSync, stores: GameStores): void {
  // Ended before OpenClaw had made its tables.
  if (
    !shared
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE name = 'plugin_state_entries'",
      )
      .get()
  )
    return;
  const remove = shared.prepare(
    "DELETE FROM plugin_state_entries WHERE plugin_id = 'kazusa' AND namespace = ? AND entry_key = ?",
  );
  for (const [name, entries] of Object.entries(stores))
    for (const [key] of entries) remove.run(`@retained.${name}`, key);
}

/** The strings under a key's or a token's name in some JSON, wherever. */
export function secretsOf(value: unknown, secret = false): string[] {
  if (typeof value === "string")
    // Not one that only names where it is.
    return secret && value.length >= 16 && !value.startsWith("${")
      ? [value]
      : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, inner]) =>
    secretsOf(
      inner,
      secret ||
        /^(key|access|refresh)$|api_?key|token|secret|password/i.test(name),
    ),
  );
}

/** Every secret this machine keeps in OpenClaw's shared database. */
export function secretsIn(shared: DatabaseSync): string[] {
  const secrets = new Set<string>();
  for (const sql of [
    "SELECT value_json FROM config_machine_state WHERE state_key LIKE 'authProfiles.%'",
    `SELECT value_json FROM plugin_state_entries WHERE plugin_id = 'kazusa'
       AND namespace IN (${OWN_STORES.map((name) => `'@retained.${name}'`).join(", ")})`,
  ])
    for (const { value_json: json } of shared.prepare(sql).all())
      try {
        for (const secret of secretsOf(JSON.parse(String(json))))
          secrets.add(secret);
      } catch {
        // Not JSON, so not where a key is kept.
      }
  return [...secrets];
}

/** Puts `file`'s tables beside `db`'s, as `old`, for `run`. */
function beside(db: DatabaseSync, file: string, run: () => void): void {
  // What a stranger's views may call is only what can't do harm.
  db.exec("PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = OFF;");
  db.prepare("ATTACH DATABASE ? AS old").run(file);
  try {
    db.exec("BEGIN");
    run();
    db.exec("COMMIT");
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.exec("DETACH DATABASE old");
  }
}

const columnsOf = (db: DatabaseSync, schema: string, table: string) =>
  db
    .prepare("SELECT name, type FROM pragma_table_info(?, ?)")
    .all(table, schema)
    .map(({ name, type }) => ({ name: String(name), type: String(type) }));

/** Whether `old` has that table: a view of its name could be anything. */
const hasTable = (db: DatabaseSync, table: string): boolean =>
  db
    .prepare(
      "SELECT 1 FROM old.sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(table) !== undefined;

/**
 * Copies a table's rows from `old`: the columns both have, by name, with every
 * text of them `replaced`.
 */
function copyTable(db: DatabaseSync, table: string, where: string): void {
  if (!hasTable(db, table)) return;
  const had = new Set(columnsOf(db, "old", table).map(({ name }) => name));
  const columns = columnsOf(db, "main", table).filter(({ name }) =>
    had.has(name),
  );
  db.exec(
    `INSERT OR REPLACE INTO main.${table} (${columns.map(({ name }) => name).join(", ")})
     SELECT ${columns.map(({ name, type }) => (type === "TEXT" ? `replaced(${name})` : name)).join(", ")}
     FROM old.${table} WHERE ${where}`,
  );
}

const MESSAGE_TABLES = [
  ["chats", "n"],
  ["messages", "chat"],
  ["received", "chat"],
  ["unread", "chat"],
  ["chunks", "chat"],
] as const;

/**
 * The message database at `from` as a new one at `to`, with only the direct
 * chats in `stores`.
 */
export function copyMessages(
  from: string,
  to: string,
  stores: GameStores,
  replacements: Replacements,
): void {
  const db = new Database(to);
  try {
    db.exec(MESSAGES);
    db.exec(CHUNKS);
    replacing(db, replacements);
    beside(db, from, () => {
      db.exec(
        "CREATE TEMP TABLE left_out AS SELECT n, chat_id FROM old.chats WHERE chat_id LIKE 'direct:%'",
      );
      const keep = db.prepare("DELETE FROM left_out WHERE chat_id = ?");
      for (const [chat] of stores.chats ?? []) keep.run(chat);
      for (const [table, chat] of MESSAGE_TABLES)
        copyTable(db, table, `${chat} NOT IN (SELECT n FROM temp.left_out)`);
      copyTable(db, "unsettled", "n IN (SELECT n FROM main.messages)");
      copyTable(db, "chunk_audience", "chunk IN (SELECT n FROM main.chunks)");
      copyTable(db, "chunk_vectors", "hash IN (SELECT hash FROM main.chunks)");
      copyTable(db, "chunk_progress", "1");
    });
    db.exec(`PRAGMA user_version = ${MESSAGES_VERSION}`);
  } finally {
    db.close();
  }
}

/** Gives `db` the function `replaced`, which does `replaceIn`. */
const replacing = (db: DatabaseSync, replacements: Replacements): void =>
  db.function("replaced", { deterministic: true }, (value) =>
    typeof value === "string" ? replaceIn(value, replacements) : value,
  );

/**
 * What of an agent's own database is the game: what they were told, thought and
 * did, session by session. OpenClaw makes its indexes of it again. Sessions it
 * has put away as archives stay: nothing in the game reads them.
 */
const AGENT_TABLES = [
  "conversations",
  "session_nodes",
  "session_windows",
  "session_conversations",
  "session_participants",
  "session_key_contract",
  "transcript_events",
  "transcript_event_identities",
  "transcript_rewrite_watermarks",
] as const;

/** The most OpenClaw packs of one entry (`transcript-payload.ts`). */
const MAX_PACKED = 4 * 1024 ** 2;

/** An entry's own text, of which OpenClaw keeps one over 1 KB compressed. */
function entryText(row: {
  readonly event_json: string | null;
  readonly event_zstd: Uint8Array | null;
  readonly event_utf8_bytes: number | null;
}): string {
  if (row.event_json !== null) return row.event_json;
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    zstdDecompressSync(row.event_zstd!, {
      maxOutputLength: Math.min(row.event_utf8_bytes!, MAX_PACKED),
    }),
  );
}

/**
 * Copies transcript entries. A compressed one with something to replace goes in
 * as plain text, as OpenClaw keeps a short one: what it notes beside a
 * compressed one is made from the text too, and is its own to make. One that
 * can't be read ends it all, since nobody could say what is in it.
 */
function copyEntries(
  db: DatabaseSync,
  where: string,
  replacements: Replacements,
): void {
  if (!hasTable(db, "transcript_events")) return;
  const columns = [
    "session_id",
    "seq",
    "event_json",
    "event_zstd",
    "event_utf8_bytes",
    "navigation_json",
    "created_at",
  ] as const;
  type Row = Record<(typeof columns)[number], string | number | null> &
    Parameters<typeof entryText>[0];
  const insert = db.prepare(
    `INSERT OR REPLACE INTO main.transcript_events (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  );
  for (const row of db
    .prepare(
      `SELECT ${columns.join(", ")} FROM old.transcript_events WHERE ${where}`,
    )
    .iterate() as Iterable<Row>) {
    const text = entryText(row);
    const cleaned = replaceIn(text, replacements);
    const notes = String(row.navigation_json);
    const isClean =
      cleaned === text && replaceIn(notes, replacements) === notes;
    const kept: Row = {
      ...row,
      session_id: replaceIn(String(row.session_id), replacements),
      ...(isClean
        ? {}
        : {
            event_json: cleaned,
            event_zstd: null,
            event_utf8_bytes: Buffer.byteLength(cleaned),
            navigation_json: null,
          }),
    };
    insert.run(...columns.map((name) => kept[name]));
  }
}

/**
 * An agent's database at `from` into `db`, a new one of OpenClaw's own making,
 * without the chat the console may have as them.
 */
export function copyAgent(
  db: DatabaseSync,
  agentId: string,
  from: string,
  replacements: Replacements,
): void {
  replacing(db, replacements);
  beside(db, from, () => {
    const versions = ["main", "old"].map(
      (schema) =>
        db.prepare(`PRAGMA ${schema}.user_version`).get()!
          .user_version as number,
    );
    if (versions[1] > versions[0])
      throw new Error("Its game is from a newer Kazusa than this one.");
    const own = `session_key LIKE 'agent:${agentId.replaceAll("'", "''")}:chat:direct:user:%'`;
    for (const table of AGENT_TABLES) {
      const columns = columnsOf(db, "main", table).map(({ name }) => name);
      const where = columns.includes("session_key")
        ? `NOT ${own}`
        : columns.includes("session_id")
          ? `session_id NOT IN (SELECT session_id FROM old.session_windows WHERE ${own})`
          : "1";
      if (table === "transcript_events") copyEntries(db, where, replacements);
      else copyTable(db, table, where);
    }
  });
}
