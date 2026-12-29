import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Answers, Line } from "./stories.ts";

/** A story kept for one character. */
export interface Story {
  readonly n: number;
  readonly agentId: string;
  /** Sim times of its first and last line, and of the look that kept it. */
  readonly from: number;
  readonly to: number;
  readonly keptAt: number;
  readonly about: string;
  readonly ended: string;
  /** False when it was kept as it stood, still going. */
  readonly over: boolean;
  readonly telling: string;
  /** How many of its lines were theirs. */
  readonly ownLines: number;
  /** Absent until the questions about it are answered. */
  readonly answers?: Answers;
  /** What it started out at, 0 to 100 (`strengthOf`). */
  readonly strength?: number;
  /** Its page in their wiki, when it was strong enough for one. */
  readonly page?: string;
}

/** What its questions and its page need; forgotten once they are answered. */
export interface StorySource {
  /** Its lines. */
  readonly excerpt: string;
  /** Who spoke in it, themselves aside. */
  readonly cast: readonly { readonly id: string; readonly name: string }[];
  /** Where it happened, by id. */
  readonly places: readonly string[];
}

export type NewStory = Omit<Story, "n" | "page" | "answers" | "strength"> &
  StorySource;

/** A kept story still to be asked about. */
export interface Unrated extends StorySource {
  readonly story: Story;
}

/** What someone has set aside since they last looked back. */
export interface Fresh {
  readonly chars: number;
  /** Sim time of its first line, or of that look when only old ones wait. */
  readonly since: number;
}

/** Stories, and the lines set aside until one is over. */
export interface StoryStore {
  /** The last message set aside, by acceptance sequence. */
  cursor(): number | undefined;
  /** Sets lines aside and moves the cursor, in one write. */
  setAside(
    lines: readonly { readonly agentId: string; readonly line: Line }[],
    through: number,
  ): void;
  /** Who has lines set aside, and how much of it is new. */
  fresh(): ReadonlyMap<string, Fresh>;
  /** Their oldest lines, up to `maxChars` of them. */
  lines(agentId: string, maxChars: number): Line[];
  /**
   * Ends a look, in one write: keeps its stories and lets its lines go, except
   * those of stories still going, which wait for the next.
   */
  lookedBack(
    agentId: string,
    look: {
      readonly at: number;
      readonly stories: readonly NewStory[];
      /** Every line it read, and those of them that wait. */
      readonly read: readonly number[];
      readonly waiting: ReadonlySet<number>;
    },
  ): void;
  /**
   * These characters' kept stories with no answers yet, asked fewer than
   * `tries` times; the least asked first, so none holds up the rest.
   */
  unrated(agentIds: Iterable<string>, tries: number, limit: number): Unrated[];
  /** Counts a time a story was asked about with no usable answer. */
  unanswered(n: number): void;
  rate(n: number, answers: Answers, strength: number, page?: string): void;
  /** Someone's kept stories, newest first. */
  stories(agentId: string, limit: number): Story[];
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS progress (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  through INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS lines (
  agent_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  looks INTEGER NOT NULL,
  looked_at INTEGER,
  at INTEGER NOT NULL,
  chars INTEGER NOT NULL,
  line TEXT NOT NULL,
  PRIMARY KEY (agent_id, sequence)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS stories (
  n INTEGER PRIMARY KEY,
  agent_id TEXT NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  kept_at INTEGER NOT NULL,
  about TEXT NOT NULL,
  ended TEXT NOT NULL,
  over INTEGER NOT NULL,
  telling TEXT NOT NULL,
  own_lines INTEGER NOT NULL,
  source TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  answers TEXT,
  strength INTEGER,
  page TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS stories_by_agent ON stories (agent_id, n);
CREATE INDEX IF NOT EXISTS stories_unrated ON stories (tries, n)
  WHERE answers IS NULL;
`;

const VERSION = 1;

const DATABASES = Symbol.for("kazusa.storyDatabases");

/** One connection per file for the process, however often the plugin registers. */
export function openStoryDatabase(options: {
  /** The database file, or `:memory:`. */
  readonly path: string;
}): StoryStore {
  if (options.path === ":memory:") return createStore(options.path);
  const holder = globalThis as { [DATABASES]?: Map<string, StoryStore> };
  const open = (holder[DATABASES] ??= new Map<string, StoryStore>());
  let store = open.get(options.path);
  if (!store) {
    mkdirSync(path.dirname(options.path), { recursive: true });
    store = createStore(options.path);
    open.set(options.path, store);
  }
  return store;
}

interface StoryRow {
  readonly n: number;
  readonly agent_id: string;
  readonly first_at: number;
  readonly last_at: number;
  readonly kept_at: number;
  readonly about: string;
  readonly ended: string;
  readonly over: number;
  readonly telling: string;
  readonly own_lines: number;
  readonly source: string | null;
  readonly answers: string | null;
  readonly strength: number | null;
  readonly page: string | null;
}

const decode = (row: StoryRow): Story => ({
  n: row.n,
  agentId: row.agent_id,
  from: row.first_at,
  to: row.last_at,
  keptAt: row.kept_at,
  about: row.about,
  ended: row.ended,
  over: row.over === 1,
  telling: row.telling,
  ownLines: row.own_lines,
  ...(row.answers === null
    ? {}
    : { answers: JSON.parse(row.answers) as Answers }),
  ...(row.strength === null ? {} : { strength: row.strength }),
  ...(row.page === null ? {} : { page: row.page }),
});

/** What a line's JSON keeps; the columns hold the rest. */
type LineBody = Omit<Line, "sequence" | "looks" | "at">;

function createStore(file: string): StoryStore {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
  );
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${VERSION}`);

  const transaction = (run: () => void): void => {
    db.exec("BEGIN IMMEDIATE");
    try {
      run();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  const cursor = db.prepare("SELECT through FROM progress");
  const move = db.prepare(
    `INSERT INTO progress (one, through) VALUES (1, ?)
     ON CONFLICT (one) DO UPDATE SET through = excluded.through`,
  );
  const add = db.prepare(
    `INSERT OR IGNORE INTO lines
       (agent_id, sequence, looks, at, chars, line) VALUES (?, ?, 0, ?, ?, ?)`,
  );
  const freshOf = db.prepare(
    `SELECT agent_id AS agentId,
       coalesce(sum(chars) FILTER (WHERE looks = 0), 0) AS chars,
       coalesce(min(at) FILTER (WHERE looks = 0), max(looked_at)) AS since
     FROM lines WHERE :agent IS NULL OR agent_id = :agent GROUP BY agent_id`,
  );
  const oldest = db.prepare(
    `SELECT sequence, looks, at, chars, line FROM lines
     WHERE agent_id = ? ORDER BY sequence`,
  );
  const drop = db.prepare(
    "DELETE FROM lines WHERE agent_id = ? AND sequence = ?",
  );
  const wait = db.prepare(
    `UPDATE lines SET looks = looks + 1, looked_at = ?
     WHERE agent_id = ? AND sequence = ?`,
  );
  const keep = db.prepare(
    `INSERT INTO stories
       (agent_id, first_at, last_at, kept_at, about, ended, over, telling,
        own_lines, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const unrated = db.prepare(
    `SELECT * FROM stories WHERE answers IS NULL AND tries < ?
       AND agent_id IN (SELECT value FROM json_each(?))
     ORDER BY tries, n LIMIT ?`,
  );
  const tried = db.prepare("UPDATE stories SET tries = tries + 1 WHERE n = ?");
  const rate = db.prepare(
    "UPDATE stories SET answers = ?, strength = ?, page = ?, source = NULL WHERE n = ?",
  );
  const newest = db.prepare(
    "SELECT * FROM stories WHERE agent_id = ? ORDER BY n DESC LIMIT ?",
  );

  /** Asked for every few seconds, so counted once and then kept up. */
  const fresh = new Map<string, Fresh>();
  const count = (agentId: string | null): void => {
    for (const row of freshOf.all({ agent: agentId }) as unknown as ({
      agentId: string;
    } & Fresh)[])
      fresh.set(row.agentId, { chars: row.chars, since: row.since });
  };
  count(null);

  return {
    cursor: () =>
      (cursor.get() as { through: number } | undefined)?.through ?? undefined,
    setAside(lines, through) {
      transaction(() => {
        for (const { agentId, line } of lines) {
          const { sequence, looks: _looks, at, ...body } = line;
          add.run(
            agentId,
            sequence,
            Math.floor(at),
            line.text.length,
            JSON.stringify(body satisfies LineBody),
          );
        }
        move.run(through);
      });
      for (const { agentId, line } of lines) {
        const known = fresh.get(agentId);
        fresh.set(agentId, {
          chars: (known?.chars ?? 0) + line.text.length,
          // The first new line, whatever older ones wait beside it.
          since: known?.chars ? known.since : line.at,
        });
      }
    },
    fresh: () => fresh,
    lines(agentId, maxChars) {
      const lines: Line[] = [];
      let chars = 0;
      for (const row of oldest.iterate(agentId) as Iterable<unknown>) {
        const { sequence, looks, at, ...rest } = row as {
          sequence: number;
          looks: number;
          at: number;
          chars: number;
          line: string;
        };
        chars += rest.chars;
        if (chars > maxChars && lines.length) break;
        lines.push({
          ...(JSON.parse(rest.line) as LineBody),
          sequence,
          looks,
          at,
        });
      }
      return lines;
    },
    lookedBack(agentId, { at, stories, read, waiting }) {
      transaction(() => {
        for (const story of stories)
          keep.run(
            agentId,
            Math.floor(story.from),
            Math.floor(story.to),
            Math.floor(at),
            story.about,
            story.ended,
            story.over ? 1 : 0,
            story.telling,
            story.ownLines,
            JSON.stringify({
              excerpt: story.excerpt,
              cast: story.cast,
              places: story.places,
            } satisfies StorySource),
          );
        for (const sequence of read)
          if (waiting.has(sequence))
            wait.run(Math.floor(at), agentId, sequence);
          else drop.run(agentId, sequence);
      });
      fresh.delete(agentId);
      count(agentId);
    },
    unrated: (agentIds, tries, limit) =>
      (
        unrated.all(
          tries,
          JSON.stringify([...agentIds]),
          limit,
        ) as unknown as StoryRow[]
      ).map((row) => ({
        story: decode(row),
        ...(JSON.parse(row.source!) as StorySource),
      })),
    unanswered(n) {
      tried.run(n);
    },
    rate(n, answers, strength, page) {
      rate.run(JSON.stringify(answers), strength, page ?? null, n);
    },
    stories: (agentId, limit) =>
      (newest.all(agentId, limit) as unknown as StoryRow[]).map(decode),
  };
}
