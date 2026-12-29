import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Account, Answers, Line } from "./stories.ts";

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
  /** What they call it: once it is asked about, else what it was about. */
  readonly title: string;
  readonly telling: string;
  /** In full, once it is asked about; empty before. */
  readonly account: string;
  /** How many of its lines were theirs. */
  readonly ownLines: number;
  /** Absent until the questions about it are answered. */
  readonly answers?: Answers;
  /** What it started out at, 0 to 100 (`strengthOf`). */
  readonly strength?: number;
  /** Its page in their wiki, when it was strong enough for one. */
  readonly page?: string;
  /** The first part of the story it goes on with, when it isn't one itself. */
  readonly partOf?: number;
  /** The first part of the story that led to it. */
  readonly cameFrom?: number;
}

/** Who and what was in it, for its page. */
export interface Company {
  /** Who spoke in it, themselves aside. */
  readonly cast: readonly { readonly id: string; readonly name: string }[];
  /** Where it happened, by id. */
  readonly places: readonly string[];
}

/** Another story: one kept before, or by its place among those of this look. */
export type Reference = { readonly kept: number } | { readonly told: number };

export interface NewStory
  extends
    Omit<
      Story,
      | "n"
      | "title"
      | "account"
      | "page"
      | "answers"
      | "strength"
      | "partOf"
      | "cameFrom"
    >,
    Company {
  /** Its lines, for its questions; forgotten once they are answered. */
  readonly excerpt: string;
  /** Those lines, by sequence. */
  readonly sequences: readonly number[];
  /** What it goes on with or came from, told before it. */
  readonly partOf?: Reference;
  readonly cameFrom?: Reference;
}

/** A kept story still to be asked about. */
export interface Unrated {
  readonly story: Story;
  readonly excerpt: string;
}

/** A story and what it is linked with. */
export interface Whole {
  /** Its parts so far, first to last. */
  readonly parts: readonly (Story & Company)[];
  /** The page of the story that led to it, and of those it led to. */
  readonly from?: string;
  readonly to: readonly string[];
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
   * those of stories still going, which wait for the next, marked with the
   * story they were told in if they were.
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
   * `tries` times; the least asked first, so none holds up the rest. A part
   * waits for those before it.
   */
  unrated(agentIds: Iterable<string>, tries: number, limit: number): Unrated[];
  /** Counts a time a story was asked about with no usable answer. */
  unanswered(n: number): void;
  /** The story `n` is a part of, up to `n`. */
  whole(n: number): Whole;
  /**
   * What was answered about `n`, how it is told, and what its story comes to
   * with it: how strong, and the page that now tells all of it so far.
   */
  rate(
    n: number,
    rated: Account & {
      readonly answers: Answers;
      readonly strength: number;
      readonly page?: string;
    },
  ): void;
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
  told INTEGER,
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
  title TEXT,
  telling TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  own_lines INTEGER NOT NULL,
  company TEXT NOT NULL,
  part_of INTEGER,
  came_from INTEGER,
  excerpt TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  answers TEXT,
  strength INTEGER,
  page TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS stories_by_agent ON stories (agent_id, n);
CREATE INDEX IF NOT EXISTS stories_unrated ON stories (tries, n)
  WHERE answers IS NULL;
CREATE INDEX IF NOT EXISTS stories_by_whole ON stories (part_of, n)
  WHERE part_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS stories_by_cause ON stories (came_from)
  WHERE came_from IS NOT NULL;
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
  readonly title: string | null;
  readonly telling: string;
  readonly account: string;
  readonly own_lines: number;
  readonly company: string;
  readonly part_of: number | null;
  readonly came_from: number | null;
  readonly excerpt: string | null;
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
  title: row.title ?? row.about,
  telling: row.telling,
  account: row.account,
  ownLines: row.own_lines,
  ...(row.answers === null
    ? {}
    : { answers: JSON.parse(row.answers) as Answers }),
  ...(row.strength === null ? {} : { strength: row.strength }),
  ...(row.page === null ? {} : { page: row.page }),
  ...(row.part_of === null ? {} : { partOf: row.part_of }),
  ...(row.came_from === null ? {} : { cameFrom: row.came_from }),
});

/** What a line's JSON keeps; the columns hold the rest. */
type LineBody = Omit<Line, "sequence" | "looks" | "at" | "told">;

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
    `SELECT sequence, looks, at, chars, told, line FROM lines
     WHERE agent_id = ? ORDER BY sequence`,
  );
  const drop = db.prepare(
    "DELETE FROM lines WHERE agent_id = ? AND sequence = ?",
  );
  const wait = db.prepare(
    `UPDATE lines SET looks = looks + 1, looked_at = ?
     WHERE agent_id = ? AND sequence = ?`,
  );
  const mark = db.prepare(
    "UPDATE lines SET told = ? WHERE agent_id = ? AND sequence = ?",
  );
  const keep = db.prepare(
    `INSERT INTO stories
       (agent_id, first_at, last_at, kept_at, about, ended, over, telling,
        own_lines, excerpt, company, part_of, came_from)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const firstPart = db.prepare(
    "SELECT coalesce(part_of, n) AS n FROM stories WHERE n = ?",
  );
  const unrated = db.prepare(
    `SELECT * FROM stories AS s WHERE answers IS NULL AND tries < :tries
       AND agent_id IN (SELECT value FROM json_each(:agents))
       AND NOT EXISTS (
         SELECT 1 FROM stories AS e
         WHERE (e.n = s.part_of OR e.part_of = s.part_of) AND e.n < s.n
           AND e.answers IS NULL AND e.tries < :tries)
     ORDER BY tries, n LIMIT :limit`,
  );
  const partsOf = db.prepare(
    `SELECT * FROM stories WHERE (n = :first OR part_of = :first) AND n <= :n
     ORDER BY n`,
  );
  const pageFrom = db.prepare(
    `SELECT page FROM stories WHERE page IS NOT NULL
       AND n = (SELECT came_from FROM stories WHERE n = ?)`,
  );
  const pagesTo = db.prepare(
    "SELECT page FROM stories WHERE came_from = ? AND page IS NOT NULL ORDER BY n",
  );
  const tried = db.prepare("UPDATE stories SET tries = tries + 1 WHERE n = ?");
  const rate = db.prepare(
    `UPDATE stories SET answers = ?, title = ?, telling = ?, account = ?,
       strength = ?, excerpt = NULL WHERE n = ?`,
  );
  const onPage = db.prepare(
    `UPDATE stories SET page = :page
     WHERE (n = :first OR part_of = :first) AND n <= :n`,
  );
  const newest = db.prepare(
    "SELECT * FROM stories WHERE agent_id = ? ORDER BY n DESC LIMIT ?",
  );

  const firstOf = (n: number): number =>
    (firstPart.get(n) as { n: number } | undefined)?.n ?? n;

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
          told: number | null;
          line: string;
        };
        chars += rest.chars;
        if (chars > maxChars && lines.length) break;
        lines.push({
          ...(JSON.parse(rest.line) as LineBody),
          sequence,
          looks,
          at,
          ...(rest.told === null ? {} : { told: rest.told }),
        });
      }
      return lines;
    },
    lookedBack(agentId, { at, stories, read, waiting }) {
      transaction(() => {
        const told: number[] = [];
        const first = (other: Reference | undefined): number | null => {
          const n = other && ("kept" in other ? other.kept : told[other.told]);
          return n === undefined ? null : firstOf(n);
        };
        for (const story of stories) {
          const { lastInsertRowid } = keep.run(
            agentId,
            Math.floor(story.from),
            Math.floor(story.to),
            Math.floor(at),
            story.about,
            story.ended,
            story.over ? 1 : 0,
            story.telling,
            story.ownLines,
            story.excerpt,
            JSON.stringify({
              cast: story.cast,
              places: story.places,
            } satisfies Company),
            first(story.partOf),
            first(story.cameFrom),
          );
          const n = Number(lastInsertRowid);
          told.push(n);
          for (const sequence of story.sequences)
            if (waiting.has(sequence)) mark.run(firstOf(n), agentId, sequence);
        }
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
        unrated.all({
          tries,
          agents: JSON.stringify([...agentIds]),
          limit,
        }) as unknown as StoryRow[]
      ).map((row) => ({ story: decode(row), excerpt: row.excerpt! })),
    unanswered(n) {
      tried.run(n);
    },
    whole(n) {
      const first = firstOf(n);
      const from = pageFrom.get(first) as { page: string } | undefined;
      return {
        parts: (partsOf.all({ first, n }) as unknown as StoryRow[]).map(
          (row) => ({
            ...decode(row),
            ...(JSON.parse(row.company) as Company),
          }),
        ),
        ...(from ? { from: from.page } : {}),
        to: (pagesTo.all(first) as { page: string }[]).map(({ page }) => page),
      };
    },
    rate(n, { answers, title, telling, account, strength, page }) {
      transaction(() => {
        rate.run(JSON.stringify(answers), title, telling, account, strength, n);
        if (page) onPage.run({ page, first: firstOf(n), n });
      });
    },
    stories: (agentId, limit) =>
      (newest.all(agentId, limit) as unknown as StoryRow[]).map(decode),
  };
}
