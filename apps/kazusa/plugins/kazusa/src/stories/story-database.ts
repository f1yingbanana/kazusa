import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Answers,
  Block,
  Line,
  NewNote,
  Note,
  Placed,
  Stay,
} from "./stories.ts";

/**
 * What is still to be done about a story, in this order: judged, for how strong
 * it is; written, once it pauses; and put on its page.
 */
export type Step = "judge" | "write" | "page";

/** A part of a story as its page tells it. */
export interface Section {
  /** Sim date it began on. */
  readonly date: string;
  readonly text: string;
}

/** A story of one character: some of their notes, and what they come to. */
export interface Story {
  readonly n: number;
  readonly agentId: string;
  /** What they call it; once it is on a page, for good. */
  readonly title: string;
  /** How it began and how it stands, in a sentence or two. */
  readonly what: string;
  readonly over: boolean;
  /** Sim times of its first and last note. */
  readonly from: number;
  readonly to: number;
  /** The story that led to it. */
  readonly cameFrom?: number;
  /** Absent until the questions about it are answered. */
  readonly answers?: Answers;
  /** The most it came to, 0 to 100 (`strengthOf`). */
  readonly strength?: number;
  /** Its page in their wiki, and what that tells. */
  readonly page?: string;
  readonly sections: readonly Section[];
  readonly step?: Step;
}

/** A note, and whether its story's page tells it. */
export interface StoryNote extends Note {
  readonly told: boolean;
}

/** A block notes were made of; without words once those are let go. */
export interface KeptBlock extends Omit<Block, "text" | "where" | "room"> {
  readonly n: number;
  readonly text?: string;
}

/** Sim times that say a story has paused. */
export interface Pause {
  /** Nothing happened in it after this. */
  readonly quiet: number;
  /** Something from before this has waited too long, paused or not. */
  readonly long: number;
}

/** What someone has set aside since they last looked back. */
export interface Fresh {
  readonly chars: number;
  /** Sim time of its first line. */
  readonly since: number;
}

/** A note of a day not gone over yet, all or in part. */
export interface Unsettled extends Note {
  readonly story: number;
  /** The people in it were gone over. */
  readonly metPeople: boolean;
}

/**
 * Stories, the notes they are made of, and the lines not looked at yet. Each
 * write leaves what is done and what is to do next, so work cut off anywhere
 * goes on from there.
 */
export interface StoryStore {
  /** Who is looking back now, whichever registration of the plugin began it. */
  readonly looking: Set<string>;
  /** The last message set aside, by acceptance sequence. */
  cursor(): number | undefined;
  /** Sets lines aside and moves the cursor, in one write. */
  setAside(
    lines: readonly { readonly agentId: string; readonly line: Line }[],
    through: number,
  ): void;
  /** Who has lines set aside, and how many. */
  fresh(): ReadonlyMap<string, Fresh>;
  /** Their oldest lines, up to `maxChars` of them. */
  lines(agentId: string, maxChars: number): Line[];
  /** The place they were last in, and since when. */
  stay(agentId: string): Stay | undefined;
  /**
   * One look, whole or not at all: notes were made of these lines (`read`),
   * which are let go, and put in stories, which are then judged. `before` are
   * the loose notes `stories` may name in front of the new ones.
   */
  looked(
    agentId: string,
    look: {
      readonly read: readonly number[];
      readonly blocks: readonly Block[];
      readonly notes: readonly (NewNote & Omit<Note, "n" | "what">)[];
      readonly before: readonly Note[];
      readonly stories: readonly Placed[];
      readonly stay?: Stay;
    },
  ): void;
  /** Who has a story to go on with; one to write only if it has paused. */
  unfinished(pause: Pause): string[];
  /** The last `most` notes that went in no story. */
  loose(agentId: string, most: number): Note[];
  /** Someone's stories, the last to move first. */
  stories(agentId: string, limit: number): Story[];
  /** Those to judge, or to put on their page, in order. */
  waiting(agentId: string, step: Exclude<Step, "write">): Story[];
  /** Those to write that have paused, in order. */
  toWrite(agentId: string, pause: Pause): Story[];
  /** A story's notes, in order. */
  notes(story: number): StoryNote[];
  /** The blocks notes of a story, or of these notes of it, were made of. */
  blocks(story: number, notes?: readonly number[]): KeptBlock[];
  /** The stories that have notes of this block. */
  storiesOf(block: number): number[];
  /**
   * Pages of the story that led to it, and of those it led to, also by way of
   * stories that have none.
   */
  linked(story: number): {
    readonly from?: string;
    readonly to: readonly string[];
  };
  /** How strong a story is now; what to do next, if anything. */
  judged(
    story: number,
    now: Pick<Story, "strength" | "answers" | "cameFrom">,
    next: Step | undefined,
  ): void;
  /** Goes on to this step, or is done for now. */
  next(story: number, step: Step | undefined): void;
  /** These notes are told in this section now, to be put on its page. */
  told(
    story: number,
    called: Pick<Story, "title" | "what">,
    section: Section,
    notes: readonly number[],
  ): void;
  /** What is told is on this page. */
  paged(story: number, page: string): void;
  /** Notes in stories, from before `before`, not gone over with a day yet. */
  unsettled(agentId: string, before: number): Unsettled[];
  /** Who has such notes. */
  unsettledOf(before: number): string[];
  /** They were gone over for `people`, or for all (`day`). */
  settled(notes: readonly number[], how: "people" | "day"): void;
  /**
   * Lets go of the words of blocks that nothing will be told from: those of no
   * note, or only of notes told already, or from before `before`.
   */
  letGo(agentId: string, before: number): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS progress (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  through INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS lines (
  agent_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  at INTEGER NOT NULL,
  chars INTEGER NOT NULL,
  line TEXT NOT NULL,
  PRIMARY KEY (agent_id, sequence)
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS stays (
  agent_id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  since INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS blocks (
  n INTEGER PRIMARY KEY,
  agent_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  own INTEGER NOT NULL,
  company TEXT NOT NULL,
  text TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS blocks_in_words ON blocks (agent_id)
  WHERE text IS NOT NULL;
CREATE TABLE IF NOT EXISTS stories (
  n INTEGER PRIMARY KEY,
  agent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  what TEXT NOT NULL DEFAULT '',
  over INTEGER NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  came_from INTEGER,
  answers TEXT,
  strength INTEGER,
  page TEXT,
  sections TEXT NOT NULL DEFAULT '[]',
  step TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS stories_by_agent ON stories (agent_id, last_at);
CREATE INDEX IF NOT EXISTS stories_waiting ON stories (agent_id, step)
  WHERE step IS NOT NULL;
CREATE INDEX IF NOT EXISTS stories_by_cause ON stories (came_from)
  WHERE came_from IS NOT NULL;
CREATE TABLE IF NOT EXISTS notes (
  n INTEGER PRIMARY KEY,
  agent_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  place TEXT NOT NULL,
  stay INTEGER,
  what TEXT NOT NULL,
  story INTEGER,
  told INTEGER NOT NULL DEFAULT 0,
  -- 1: gone over for the people in it; 2: for what it taught too.
  settled INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS notes_by_story ON notes (story, n)
  WHERE story IS NOT NULL;
CREATE INDEX IF NOT EXISTS notes_loose ON notes (agent_id, n)
  WHERE story IS NULL;
CREATE INDEX IF NOT EXISTS notes_unsettled ON notes (agent_id, n)
  WHERE settled < 2 AND story IS NOT NULL;
CREATE TABLE IF NOT EXISTS note_blocks (
  note INTEGER NOT NULL,
  block INTEGER NOT NULL,
  PRIMARY KEY (note, block)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS notes_by_block ON note_blocks (block, note);
`;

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
  readonly title: string;
  readonly what: string;
  readonly over: number;
  readonly first_at: number;
  readonly last_at: number;
  readonly came_from: number | null;
  readonly answers: string | null;
  readonly strength: number | null;
  readonly page: string | null;
  readonly sections: string;
  readonly step: string | null;
}

const storyOf = (row: StoryRow): Story => ({
  n: row.n,
  agentId: row.agent_id,
  title: row.title,
  what: row.what,
  over: row.over === 1,
  from: row.first_at,
  to: row.last_at,
  sections: JSON.parse(row.sections) as Section[],
  ...(row.came_from === null ? {} : { cameFrom: row.came_from }),
  ...(row.answers === null
    ? {}
    : { answers: JSON.parse(row.answers) as Answers }),
  ...(row.strength === null ? {} : { strength: row.strength }),
  ...(row.page === null ? {} : { page: row.page }),
  ...(row.step === null ? {} : { step: row.step as Step }),
});

interface NoteRow {
  readonly n: number;
  readonly at: number;
  readonly place: string;
  readonly stay: number | null;
  readonly what: string;
}

const noteOf = ({ n, at, place, stay, what }: NoteRow): Note => ({
  n,
  at,
  where: place,
  what,
  ...(stay === null ? {} : { stay }),
});

/** Whether a story to write has paused (`Pause`). */
const PAUSED = `(last_at <= :quiet OR
  (SELECT min(at) FROM notes WHERE story = stories.n AND told = 0) <= :long)`;

/** What a line's JSON keeps; the columns hold the rest. */
type LineBody = Omit<Line, "sequence" | "at">;
/** What a block's does. */
type Company = Pick<Block, "cast" | "placeId" | "said">;

function createStore(file: string): StoryStore {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
  );
  db.exec(SCHEMA);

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
  const addLine = db.prepare(
    `INSERT OR IGNORE INTO lines
       (agent_id, sequence, at, chars, line) VALUES (?, ?, ?, ?, ?)`,
  );
  const freshOf = db.prepare(
    `SELECT agent_id AS agentId, sum(chars) AS chars, min(at) AS since
     FROM lines WHERE :agent IS NULL OR agent_id = :agent GROUP BY agent_id`,
  );
  const oldest = db.prepare(
    `SELECT sequence, at, chars, line FROM lines
     WHERE agent_id = ? ORDER BY sequence`,
  );
  const dropLine = db.prepare(
    "DELETE FROM lines WHERE agent_id = ? AND sequence = ?",
  );
  const stayOf = db.prepare("SELECT room, since FROM stays WHERE agent_id = ?");
  const setStay = db.prepare(
    `INSERT INTO stays (agent_id, room, since) VALUES (?, ?, ?)
     ON CONFLICT (agent_id) DO UPDATE
       SET room = excluded.room, since = excluded.since`,
  );
  const addBlock = db.prepare(
    `INSERT INTO blocks (agent_id, at, own, company, text)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const addNote = db.prepare(
    `INSERT INTO notes (agent_id, at, place, stay, what)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const cite = db.prepare(
    "INSERT OR IGNORE INTO note_blocks (note, block) VALUES (?, ?)",
  );
  const unfinished = db.prepare(
    `SELECT DISTINCT agent_id AS agentId FROM stories WHERE step IS NOT NULL
       AND (step <> 'write' OR ${PAUSED})`,
  );
  const loose = db.prepare(
    `SELECT * FROM (
       SELECT * FROM notes WHERE agent_id = ? AND story IS NULL
       ORDER BY n DESC LIMIT ?) ORDER BY n`,
  );
  const addStory = db.prepare(
    `INSERT INTO stories (agent_id, title, what, over, first_at, last_at)
     VALUES (?, ?, ?, ?, 0, 0)`,
  );
  const goesOn = db.prepare(
    `UPDATE stories SET over = :over,
       title = CASE WHEN page IS NULL AND :title <> '' THEN :title ELSE title END,
       what = CASE WHEN :what <> '' THEN :what ELSE what END
     WHERE n = :n`,
  );
  const setCause = db.prepare("UPDATE stories SET came_from = ? WHERE n = ?");
  const putIn = db.prepare("UPDATE notes SET story = ? WHERE n = ?");
  const span = db.prepare(
    `UPDATE stories SET step = 'judge',
       first_at = (SELECT min(at) FROM notes WHERE story = :n),
       last_at = (SELECT max(at) FROM notes WHERE story = :n)
     WHERE n = :n`,
  );
  const latest = db.prepare(
    "SELECT * FROM stories WHERE agent_id = ? ORDER BY last_at DESC, n DESC LIMIT ?",
  );
  const waiting = db.prepare(
    "SELECT * FROM stories WHERE agent_id = ? AND step = ? ORDER BY n",
  );
  const toWrite = db.prepare(
    `SELECT * FROM stories WHERE agent_id = :agent AND step = 'write'
       AND ${PAUSED} ORDER BY n`,
  );
  const notesOf = db.prepare("SELECT * FROM notes WHERE story = ? ORDER BY n");
  const blocksOf = db.prepare(
    `SELECT DISTINCT b.n, b.at, b.own, b.company, b.text
     FROM notes AS o JOIN note_blocks AS c ON c.note = o.n
       JOIN blocks AS b ON b.n = c.block
     WHERE o.story = :story
       AND (:notes IS NULL OR o.n IN (SELECT value FROM json_each(:notes)))
     ORDER BY b.n`,
  );
  const citing = db.prepare(
    `SELECT DISTINCT o.story FROM note_blocks AS c JOIN notes AS o ON o.n = c.note
     WHERE c.block = ? AND o.story IS NOT NULL`,
  );
  const pageFrom = db.prepare(
    `WITH RECURSIVE back(n) AS (
       SELECT came_from FROM stories WHERE n = ?
       UNION SELECT s.came_from FROM back JOIN stories AS s ON s.n = back.n
         WHERE s.page IS NULL)
     SELECT page FROM back JOIN stories USING (n) WHERE page IS NOT NULL`,
  );
  const pagesTo = db.prepare(
    `WITH RECURSIVE onward(n) AS (
       SELECT n FROM stories WHERE came_from = ?
       UNION SELECT s.n FROM onward JOIN stories AS o ON o.n = onward.n
         JOIN stories AS s ON s.came_from = o.n WHERE o.page IS NULL)
     SELECT page FROM onward JOIN stories USING (n)
     WHERE page IS NOT NULL ORDER BY n`,
  );
  const judge = db.prepare(
    `UPDATE stories SET answers = ?, strength = ?, step = ?,
       came_from = coalesce(?, came_from) WHERE n = ?`,
  );
  const setStep = db.prepare("UPDATE stories SET step = ? WHERE n = ?");
  const tell = db.prepare(
    `UPDATE stories SET title = ?, what = ?,
       sections = json_insert(sections, '$[#]', json(?)), step = 'page'
     WHERE n = ?`,
  );
  const onPage = db.prepare(
    "UPDATE stories SET page = ?, step = NULL WHERE n = ?",
  );
  const tellNote = db.prepare("UPDATE notes SET told = 1 WHERE n = ?");
  const unsettled = db.prepare(
    `SELECT * FROM notes WHERE agent_id = ? AND settled < 2
       AND story IS NOT NULL AND at < ? ORDER BY n`,
  );
  const unsettledOf = db.prepare(
    `SELECT DISTINCT agent_id AS agentId FROM notes
     WHERE settled < 2 AND story IS NOT NULL AND at < ?`,
  );
  const settle = db.prepare("UPDATE notes SET settled = ? WHERE n = ?");
  const letGo = db.prepare(
    `UPDATE blocks SET text = NULL WHERE agent_id = :agent AND text IS NOT NULL
       AND (at < :before OR NOT EXISTS (
         SELECT 1 FROM note_blocks AS c JOIN notes AS o ON o.n = c.note
         WHERE c.block = blocks.n AND o.told = 0))`,
  );

  /** Puts notes in stories, by their place in `open`. */
  const place = (
    agentId: string,
    stories: readonly Placed[],
    open: readonly number[],
  ): void => {
    const ids = stories.map(({ kept, title, what, over: ended }) => {
      const over = ended ? 1 : 0;
      if (kept === undefined)
        return Number(addStory.run(agentId, title, what, over).lastInsertRowid);
      goesOn.run({ n: kept, over, title, what });
      return kept;
    });
    for (const [i, { kept, notes, cameFrom }] of stories.entries()) {
      for (const at of notes) putIn.run(ids[i], open[at]);
      span.run({ n: ids[i] });
      if (kept === undefined && cameFrom)
        setCause.run(
          "kept" in cameFrom ? cameFrom.kept : ids[cameFrom.told],
          ids[i],
        );
    }
  };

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
    looking: new Set(),
    cursor: () =>
      (cursor.get() as { through: number } | undefined)?.through ?? undefined,
    setAside(lines, through) {
      transaction(() => {
        for (const { agentId, line } of lines) {
          const { sequence, at, ...body } = line;
          addLine.run(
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
          since: known?.since ?? line.at,
        });
      }
    },
    fresh: () => fresh,
    lines(agentId, maxChars) {
      const lines: Line[] = [];
      let chars = 0;
      for (const row of oldest.iterate(agentId) as Iterable<unknown>) {
        const one = row as {
          sequence: number;
          at: number;
          chars: number;
          line: string;
        };
        chars += one.chars;
        if (chars > maxChars && lines.length) break;
        lines.push({
          ...(JSON.parse(one.line) as LineBody),
          sequence: one.sequence,
          at: one.at,
        });
      }
      return lines;
    },
    stay: (agentId) => stayOf.get(agentId) as unknown as Stay | undefined,
    looked(agentId, { read, blocks, notes, before, stories, stay }) {
      transaction(() => {
        const used = new Set(notes.flatMap((note) => note.blocks));
        const kept = blocks.map(({ at, own, cast, placeId, said, text }, i) =>
          used.has(i)
            ? addBlock.run(
                agentId,
                Math.floor(at),
                own,
                JSON.stringify({
                  cast,
                  ...(placeId ? { placeId } : {}),
                  said,
                } satisfies Company),
                text,
              ).lastInsertRowid
            : undefined,
        );
        const made = notes.map((note) => {
          const { lastInsertRowid } = addNote.run(
            agentId,
            Math.floor(note.at),
            note.where,
            note.stay ?? null,
            note.what,
          );
          for (const i of note.blocks) cite.run(lastInsertRowid, kept[i]!);
          return Number(lastInsertRowid);
        });
        place(agentId, stories, [...before.map(({ n }) => n), ...made]);
        if (stay) setStay.run(agentId, stay.room, Math.floor(stay.since));
        for (const sequence of read) dropLine.run(agentId, sequence);
      });
      fresh.delete(agentId);
      count(agentId);
    },
    unfinished: ({ quiet, long }) =>
      (unfinished.all({ quiet, long }) as { agentId: string }[]).map(
        ({ agentId }) => agentId,
      ),
    loose: (agentId, most) =>
      (loose.all(agentId, most) as unknown as NoteRow[]).map(noteOf),
    stories: (agentId, limit) =>
      (latest.all(agentId, limit) as unknown as StoryRow[]).map(storyOf),
    waiting: (agentId, step) =>
      (waiting.all(agentId, step) as unknown as StoryRow[]).map(storyOf),
    toWrite: (agentId, { quiet, long }) =>
      (
        toWrite.all({ agent: agentId, quiet, long }) as unknown as StoryRow[]
      ).map(storyOf),
    notes: (story) =>
      (
        notesOf.all(story) as unknown as (NoteRow & { readonly told: number })[]
      ).map((row) => ({ ...noteOf(row), told: row.told === 1 })),
    blocks: (story, notes) =>
      (
        blocksOf.all({
          story,
          notes: notes ? JSON.stringify(notes) : null,
        }) as unknown as {
          n: number;
          at: number;
          own: number;
          company: string;
          text: string | null;
        }[]
      ).map(({ company, text, ...block }) => ({
        ...block,
        ...(JSON.parse(company) as Company),
        ...(text === null ? {} : { text }),
      })),
    storiesOf: (block) =>
      (citing.all(block) as { story: number }[]).map(({ story }) => story),
    linked(story) {
      const from = pageFrom.get(story) as { page: string } | undefined;
      return {
        ...(from ? { from: from.page } : {}),
        to: (pagesTo.all(story) as { page: string }[]).map(({ page }) => page),
      };
    },
    judged(story, { answers, strength, cameFrom }, next) {
      judge.run(
        JSON.stringify(answers),
        strength ?? null,
        next ?? null,
        cameFrom ?? null,
        story,
      );
    },
    next(story, step) {
      setStep.run(step ?? null, story);
    },
    told(story, { title, what }, section, notes) {
      transaction(() => {
        tell.run(title, what, JSON.stringify(section), story);
        for (const n of notes) tellNote.run(n);
      });
    },
    paged(story, page) {
      onPage.run(page, story);
    },
    unsettled: (agentId, before) =>
      (
        unsettled.all(agentId, before) as unknown as (NoteRow & {
          readonly story: number;
          readonly settled: number;
        })[]
      ).map((row) => ({
        ...noteOf(row),
        story: row.story,
        metPeople: row.settled > 0,
      })),
    unsettledOf: (before) =>
      (unsettledOf.all(before) as { agentId: string }[]).map(
        ({ agentId }) => agentId,
      ),
    settled(notes, how) {
      transaction(() => {
        for (const n of notes) settle.run(how === "day" ? 2 : 1, n);
      });
    },
    letGo(agentId, before) {
      letGo.run({ agent: agentId, before });
    },
  };
}
