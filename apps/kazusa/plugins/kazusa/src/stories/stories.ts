import { z } from "zod";
import { formatClock, shortDate } from "../context-engine/format.ts";
import { searchWords } from "../memory/index.ts";
import { silenceOf, type Medium } from "../messaging/chunks.ts";
import type { Said } from "../memory/said.ts";

/**
 * What a character's lines become (memory.md §7.8), without a model or a
 * database: lines into blocks, answers into notes and stories, and plain
 * answers into how strong a memory is.
 */

/** A line set aside for one character until they next look back. */
export interface Line {
  readonly sequence: number;
  readonly chatId: string;
  /** Sim time. */
  readonly at: number;
  readonly own: boolean;
  /** Who said it, and the name they went by. */
  readonly sender: string;
  readonly senderName: string;
  /** Who said it and what was heard, as the model reads it. */
  readonly text: string;
  readonly medium: Medium;
  /** Said to more people than could be talking together. */
  readonly crowd: boolean;
  /** Where, face to face: its id, and its name. */
  readonly placeId?: string;
  readonly place?: string;
  /** The others who heard it, by name; nobody listed for a crowd. */
  readonly company: readonly string[];
}

/** One stretch of one chat, as one place or one talk. */
export interface Block {
  readonly at: number;
  readonly text: string;
  /** How many of its lines are theirs. */
  readonly own: number;
  /** Where it was, as a note of it says. */
  readonly where: string;
  /** The place, face to face, where it is known. */
  readonly room?: string;
  /** Who else spoke in it. */
  readonly cast: readonly { readonly id: string; readonly name: string }[];
  readonly placeId?: string;
  /** Its lines, in their chat. */
  readonly said: Said;
}

/**
 * Characters of a talk before a new block begins. Hours in one room or a chat
 * that is never quiet hold many stories, and in one block each would have the
 * lines of all.
 */
const STRETCH_CHARS = 1_200;
/** A chat quiet for this long is another moment: a day of texts isn't one. */
const PAUSE_MS = 10 * 60_000;
/** Names a block's heading gives at most, and a note of it. */
const NAMES = 8;
const NOTE_NAMES = 3;
/** The place of someone between two places. */
const ON_THE_WAY = "way:";

const pauseOf = (medium: Medium): number =>
  medium === "in person" ? silenceOf(medium) : PAUSE_MS;

/**
 * Lines of one chat with no silence between them, oldest block first; none of a
 * crowd they said nothing in.
 */
export const blocksOf = (lines: readonly Line[]): Block[] =>
  stretchesOf(lines)
    .filter((block) => !block[0].crowd || block.some(({ own }) => own))
    .map(blockOf);

/** Without the stretches of texts they said nothing in: too much to read all. */
export function takenPartIn(lines: readonly Line[]): Line[] {
  const kept = new Set(
    stretchesOf(lines)
      .filter(
        (stretch) =>
          stretch[0].medium === "in person" || stretch.some(({ own }) => own),
      )
      .flat(),
  );
  return lines.filter((line) => kept.has(line));
}

function stretchesOf(lines: readonly Line[]): Line[][] {
  const open = new Map<string, { lines: Line[]; chars: number }>();
  const blocks: Line[][] = [];
  for (const line of lines) {
    const block = open.get(line.chatId);
    const last = block?.lines.at(-1);
    if (
      block &&
      last &&
      line.at - last.at <= pauseOf(line.medium) &&
      block.chars + line.text.length <= STRETCH_CHARS
    ) {
      block.lines.push(line);
      block.chars += line.text.length;
    } else {
      const started = [line];
      open.set(line.chatId, { lines: started, chars: line.text.length });
      blocks.push(started);
    }
  }
  return blocks;
}

function blockOf(lines: readonly Line[]): Block {
  const [first] = lines;
  const last = lines[lines.length - 1];
  const until = last.at;
  const names = [...new Set(lines.flatMap((line) => line.company))].sort();
  const inPerson = first.medium === "in person";
  const held = lines.find((line) => line.place);
  const room = inPerson ? held?.place : undefined;
  const where = inPerson
    ? `in person, ${room ?? "somewhere"}`
    : first.crowd
      ? "big group chat"
      : "text messages";
  const company = first.crowd
    ? ""
    : `, with ${names.slice(0, NAMES).join(", ") || "nobody"}`;
  const cast = new Map(
    lines
      .filter(({ own }) => !own)
      .map(({ sender, senderName }) => [sender, senderName]),
  );
  return {
    at: first.at,
    text: [
      `${formatClock(first.at, until)} to ${formatClock(until, until)}, ${where}${company}`,
      ...lines.map((line) => line.text),
    ].join("\n"),
    own: lines.filter(({ own }) => own).length,
    where: inPerson
      ? room?.startsWith(ON_THE_WAY)
        ? "on the way"
        : (room ?? "somewhere")
      : first.crowd
        ? "group chat"
        : ["texts", names.slice(0, NOTE_NAMES).join(", ")]
            .filter(Boolean)
            .join(" with "),
    ...(room ? { room } : {}),
    cast: [...cast].map(([id, name]) => ({ id, name })),
    ...(held?.placeId ? { placeId: held.placeId } : {}),
    said: { chatId: first.chatId, from: first.sequence, to: last.sequence },
  };
}

/** Blocks as the model reads them, numbered from 1. */
export const numbered = (blocks: readonly { readonly text: string }[]) =>
  blocks.map((block, i) => `== ${i + 1}. ${block.text}`).join("\n\n");

/** Being in one place without leaving it: the place, and since when. */
export interface Stay {
  readonly room: string;
  readonly since: number;
}

/**
 * The stay each of these blocks was in, if any, going on from the one before
 * them, and the last. A chat doesn't end a stay; on the way there is none.
 */
export function staysOf(
  blocks: readonly Block[],
  before?: Stay,
): { readonly stays: (number | undefined)[]; readonly last?: Stay } {
  let last = before;
  const stays = blocks.map(({ room, at }) => {
    if (!room) return undefined;
    if (last?.room !== room) last = { room, since: at };
    return room.startsWith(ON_THE_WAY) ? undefined : last.since;
  });
  return { stays, ...(last ? { last } : {}) };
}

/** One turn of what happened to them, in a sentence. */
export interface Note {
  readonly n: number;
  readonly at: number;
  readonly where: string;
  /** The stay in a place it was in (`staysOf`). */
  readonly stay?: number;
  readonly what: string;
}

/** `Mar 8 14:05`. */
export const momentOf = (at: number): string => {
  const iso = new Date(at).toISOString();
  return `${shortDate(iso.slice(0, 10))} ${iso.slice(11, 16)}`;
};

/** Notes as the models read them, numbered from 1 with `mark` in front. */
export const noteLines = (notes: readonly Note[], mark = ""): string =>
  notes
    .map(
      ({ at, where, what }, i) =>
        `${mark}${i + 1}. ${momentOf(at)} [${where}] ${what}`,
    )
    .join("\n");

/** The JSON object in a reply, whatever stands around it. */
function jsonIn(reply: string): unknown {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("The reply holds no JSON.");
  return JSON.parse(reply.slice(from, to + 1)) as unknown;
}

/**
 * "3-5, 9" or "L3-L5" as numbers, those from 1 to `most` once each and in
 * order.
 */
export function numbersIn(text: string, most: number): number[] {
  const found = new Set<number>();
  for (const [, from, to] of text.matchAll(/(\d+)(?:\s*[-–]\s*L?(\d+))?/g))
    for (let n = Number(from); n <= Math.min(Number(to ?? from), most); n += 1)
      if (n > 0) found.add(n);
  return [...found].sort((a, b) => a - b);
}

/** In one line: nothing a model says may begin a section of a page. */
const TEXT = z.string().transform((text) => text.replace(/\s+/g, " ").trim());
/** A small model gives numbers as text, as a number or as a list. */
const NUMBERS = z
  .union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))])
  .transform(String);
const NOTE = z.object({
  n: z.coerce.number().int().optional().catch(undefined),
  blocks: NUMBERS,
  what: TEXT.pipe(z.string().min(1)),
});

/** A note as it was made: the blocks it is of, by index. */
export interface NewNote {
  /** What the reply calls it. */
  readonly n: number;
  readonly blocks: readonly number[];
  readonly what: string;
}

/**
 * Every object in a reply that holds no other: the notes and the stories, also
 * where one of them, or the end, isn't whole.
 */
const objectsIn = (reply: string): unknown[] =>
  [...reply.matchAll(/\{[^{}]*\}/g)].flatMap(([one]) => {
    try {
      return [JSON.parse(one) as unknown];
    } catch {
      return [];
    }
  });

/** The notes in a reply, in the order they happened; none only if it says so. */
export function notesIn(reply: string, blocks: number): NewNote[] {
  const given = objectsIn(reply);
  if (!given.length) throw new Error("The reply holds no JSON.");
  const notes = given
    .flatMap((one) => NOTE.safeParse(one).data ?? [])
    .map(({ n, blocks: numbers, what }, i) => ({
      n: n ?? i + 1,
      blocks: numbersIn(numbers, blocks).map((block) => block - 1),
      what,
    }))
    .filter((note) => note.blocks.length)
    .sort((a, b) => a.blocks[0] - b.blocks[0]);
  if (!notes.length && !/"notes"\s*:\s*\[\s*\]/.test(reply))
    throw new Error("The reply holds no note that can be used.");
  return notes;
}

/** Notes a story has at least: a try, and what came of it. */
export const STORY_NOTES = 3;

const PLACED = z.object({
  story: TEXT,
  wanted: TEXT.default(""),
  title: TEXT.default(""),
  what: TEXT.default(""),
  notes: NUMBERS.default(""),
  before: NUMBERS.default(""),
  over: z.string().default("no"),
  cameFrom: z.string().trim().nullish(),
});

/** A story they have, as far as placing notes in it goes. */
export interface KnownStory {
  readonly n: number;
  readonly notes: readonly Note[];
}

/** Another story: one they have, or by its place among the new ones. */
export type Reference = { readonly kept: number } | { readonly told: number };

/** Notes that go in one story: one they have (`kept`), or a new one. */
export interface Placed {
  readonly kept?: number;
  /** What they would call it, and how it began and stands; "" if not said. */
  readonly title: string;
  readonly what: string;
  /** By their place among those left over from before, and then the new. */
  readonly notes: readonly number[];
  readonly over: boolean;
  readonly cameFrom?: Reference;
}

type Staying = Pick<Note, "stay">;

/** Whether most of these notes were made in stays that some of those were. */
function sameScene(notes: readonly Staying[], those: readonly Staying[]) {
  const stays = new Set(those.flatMap(({ stay }) => stay ?? []));
  const there = notes.filter(({ stay }) => stay !== undefined);
  return (
    there.length > 1 &&
    there.filter(({ stay }) => stays.has(stay!)).length > there.length / 2
  );
}

/**
 * Where the notes go: `shown` are the stories the reply calls K1, K2 and so on,
 * `before` the notes it calls L1, L2, and `made` those it made itself
 * (`notesIn`). What it leaves out goes nowhere yet. A new story that mostly
 * happens in the unbroken stay the one it came from happens in is that story: a
 * scene is told once.
 */
export function placedIn(
  reply: string,
  shown: readonly KnownStory[],
  before: readonly Staying[],
  made: readonly (Staying & Pick<NewNote, "n">)[],
): Placed[] {
  type Draft = { -readonly [K in keyof Placed]: Placed[K] } & {
    all: Staying[];
    from?: string;
  };
  const drafts: Draft[] = [];
  const called = new Map<string, Draft>();
  const open = [...before, ...made];
  const used = new Set<number>();
  const kept = (n: KnownStory): Draft => {
    const found = drafts.find((draft) => draft.kept === n.n);
    if (found) return found;
    const draft: Draft = {
      kept: n.n,
      title: "",
      what: "",
      notes: [],
      over: false,
      all: [...n.notes],
    };
    drafts.push(draft);
    return draft;
  };
  const storyOf = (id: string | null | undefined): KnownStory | undefined =>
    /^K\d+$/.test(id ?? "") ? shown[Number(id!.slice(1)) - 1] : undefined;
  const most = Math.max(0, ...made.map(({ n }) => n));
  for (const one of objectsIn(reply)) {
    const told = PLACED.safeParse(one).data;
    if (!told) continue;
    const numbers = new Set(numbersIn(told.notes, most));
    const places = [
      ...numbersIn(told.before, before.length).map((number) => number - 1),
      ...made.flatMap(({ n }, i) =>
        numbers.has(n) ? [before.length + i] : [],
      ),
    ].filter((place) => !used.has(place));
    const notes = places.map((place) => open[place]);
    if (!notes.length) continue;
    const known = storyOf(told.story);
    let draft = called.get(told.story) ?? (known && kept(known));
    if (!draft && notes.length < STORY_NOTES) continue;
    if (!draft) {
      const earlier = storyOf(told.cameFrom);
      const cause = called.get(told.cameFrom ?? "");
      const from = cause?.all ?? earlier?.notes;
      if (from && sameScene(notes, from)) draft = cause ?? kept(earlier!);
      else {
        draft = {
          title: told.wanted,
          what: "",
          notes: [],
          over: false,
          all: [],
          ...(told.cameFrom ? { from: told.cameFrom } : {}),
        };
        drafts.push(draft);
      }
    }
    called.set(told.story, draft);
    for (const place of places) used.add(place);
    draft.all.push(...notes);
    draft.notes = [...draft.notes, ...places];
    draft.over = told.over.toLowerCase().startsWith("y");
    if (told.title) draft.title = told.title;
    if (told.what) draft.what = told.what;
  }
  // With no story at all, the reply may have been cut off before them.
  if (!drafts.length) jsonIn(reply);
  return drafts
    .filter(({ notes }) => notes.length)
    .map(({ all: _all, from, ...draft }, _, all) => {
      const earlier = storyOf(from);
      const cause = called.get(from ?? "");
      const told = all.findIndex(({ notes }) => notes === cause?.notes);
      const cameFrom: Reference | undefined = earlier
        ? { kept: earlier.n }
        : told < 0 || cause!.notes === draft.notes
          ? undefined
          : { told };
      return { ...draft, ...(cameFrom ? { cameFrom } : {}) };
    });
}

/** Shares this much of its words with new notes (`nearness`) to be shown. */
const NEAR = 0.6;

/**
 * The `most` of these stories whose words come up most in `text`, `names`
 * aside.
 */
export function nearest<
  T extends { readonly title: string; readonly what: string },
>(
  stories: readonly T[],
  text: string,
  names: readonly string[],
  most: number,
): T[] {
  const said = new Set(searchWords(text));
  for (const name of names)
    for (const word of searchWords(name)) said.delete(word);
  return stories
    .map((story) => {
      const words = new Set(searchWords(`${story.title} ${story.what}`));
      const shared = [...words].filter((word) => said.has(word)).length;
      return { story, near: shared / Math.sqrt(words.size || 1) };
    })
    .filter(({ near }) => near >= NEAR)
    .sort((a, b) => b.near - a.near)
    .slice(0, most)
    .map(({ story }) => story);
}

/** The plain questions about a story, each answered from 0 to 4. */
export const QUESTIONS = [
  "body",
  "stake",
  "hurt",
  "rare",
  "known",
  "tell",
  "part",
] as const;
export type Answers = Readonly<Record<(typeof QUESTIONS)[number], number>>;
/** They were at least one of those it was about, or it is no page of theirs. */
export const OWN_PART = 2;

/** What each is worth, from 78 stories read by hand (memory.md §7.8). */
const WEIGHTS = {
  stake: 8,
  tell: 7,
  rare: 6,
  body: 6,
  known: 4,
  hurt: 4,
} as const;
/** For every doubling of what they said in it. */
const LINES_WEIGHT = 3;
const BASE = -30;

/**
 * How strong a memory is, 0 to 100: a sum, so nothing asks a model how long
 * something will be remembered.
 */
export function strengthOf(answers: Answers, ownLines: number): number {
  const sum = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).reduce(
    (total, key) => total + WEIGHTS[key] * answers[key],
    BASE + LINES_WEIGHT * Math.log2(1 + ownLines),
  );
  return Math.round(Math.min(100, Math.max(0, sum)));
}

/** What they said in a story, for each paragraph it is told in. */
const LINES_A_PARAGRAPH = 20;

/**
 * Paragraphs to tell it in, by how much they said in it: asked for "as much as
 * happened", a small model tells a night as short as a snack.
 */
export const paragraphsFor = (ownLines: number): number =>
  Math.min(10, Math.max(1, Math.round(ownLines / LINES_A_PARAGRAPH)));

/** Words in a row that two tellings only share when one copies the other. */
const RUN = 6;

/** Every run of `RUN` words in a text. */
const runsIn = (text: string): Set<string> => {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    words.slice(RUN - 1).map((_, i) => words.slice(i, i + RUN).join(" ")),
  );
};

/**
 * A telling as it goes on a page: nothing in it may begin a section, and a
 * paragraph that mostly copies what the page says already (`before`) is left
 * out. Shown a long page to go on from, a small model may begin with its end.
 */
export const accountIn = (reply: string, before = ""): string => {
  const known = runsIn(before);
  const account = reply
    .split("\n")
    .map((line) => line.trim().replace(/^(?:```.*|(?:#+\s+)+)/, ""))
    .filter(Boolean)
    .filter((paragraph) => {
      const runs = [...runsIn(paragraph)];
      return runs.filter((run) => known.has(run)).length * 2 <= runs.length;
    })
    .join("\n\n");
  if (!account) throw new Error("The reply tells nothing.");
  return account;
};

/** The lines a first telling begins with: what it is called, and in short. */
const HEAD = /^\W*(title|in short)\W*:\W*(.+?)[\s*"_]*$/i;

/**
 * The first telling of a story: what it is called and comes to, where the reply
 * begins with that, and the rest of it.
 */
export function openedIn(reply: string): {
  readonly title?: string;
  readonly what?: string;
  readonly text: string;
} {
  const lines = reply.split("\n").filter((line) => line.trim());
  const head: { title?: string; what?: string } = {};
  for (;;) {
    const found = HEAD.exec(lines[0] ?? "");
    if (!found) break;
    head[found[1].toLowerCase() === "title" ? "title" : "what"] = found[2];
    lines.shift();
  }
  return { ...head, text: accountIn(lines.join("\n")) };
}

/** Things open between two people that a page keeps. */
const OPEN = 3;
const PERSON = z.object({
  /** Whom it is about, as the question numbers them: P1, P2. */
  person: TEXT,
  new: z.coerce.number().int().min(0).max(3),
  relation: TEXT.default(""),
  lately: TEXT.default(""),
  open: z.array(TEXT).default([]),
  think: TEXT.default(""),
  lead: TEXT.default(""),
});
/** They are someone else to them now: who they are is written anew. */
const SOMEONE_ELSE = 3;

/** How someone's page changes; what is left out stays as it is. */
export interface PersonChange {
  readonly relation?: string;
  readonly lead?: string;
  readonly lately?: string;
  readonly openThreads?: readonly string[];
  readonly theyThinkOfMe?: string;
}

/** What one day teaches at most. */
const LESSONS = 3;
const VALUES = z.record(z.string(), z.union([z.string(), z.number()]));
const LESSON = z.object({
  stories: TEXT.default(""),
  about: TEXT.pipe(z.string().min(1)),
  learned: TEXT.pipe(z.string().min(1)),
  instead: TEXT.default(""),
});
const DAY = z.object({
  learned: z.array(z.unknown()),
  lately: TEXT.default(""),
  states: z
    .object({
      own: VALUES.default({}),
      toward: z.record(z.string(), VALUES).default({}),
    })
    .optional()
    .catch(undefined),
});

/** What a day taught them, and how it left them. */
export interface DayLearned {
  readonly lessons: readonly {
    readonly about: string;
    readonly text: string;
    /** The stories that taught it, as the question calls them: S1, E2. */
    readonly stories: readonly string[];
    /** One of what they learned before that was wrong, by its place. */
    readonly instead?: number;
  }[];
  readonly lately: string;
  readonly states?: z.infer<typeof DAY>["states"];
}

/** What a reply says a day taught them. */
export function learnedIn(reply: string): DayLearned {
  const { learned, lately, states } = DAY.parse(jsonIn(reply));
  return {
    lately,
    ...(states ? { states } : {}),
    lessons: learned
      .flatMap((one) => LESSON.safeParse(one).data ?? [])
      .slice(0, LESSONS)
      .map(({ about, learned: text, stories, instead }) => {
        const [, wrong] = /^L(\d+)$/.exec(instead) ?? [];
        return {
          about,
          text,
          stories: stories.match(/[SE]\d+/g) ?? [],
          ...(wrong ? { instead: Number(wrong) - 1 } : {}),
        };
      }),
  };
}

const PEOPLE = z.object({ people: z.array(z.unknown()) });

/**
 * What a reply changes on the pages of the people it was asked about, in their
 * order; nothing for one who was just as their page says, or left out. `blank`
 * says of whom nothing is written yet.
 */
export function peopleIn(
  reply: string,
  blank: readonly boolean[],
): (PersonChange | undefined)[] {
  const told = PEOPLE.parse(jsonIn(reply)).people.flatMap(
    (one) => PERSON.safeParse(one).data ?? [],
  );
  if (!told.length) throw new Error("The reply is about nobody.");
  return blank.map((none, i) => {
    const one = told.find(({ person }) => person === `P${i + 1}`);
    return one && changeIn(one, none);
  });
}

/**
 * Who they are is only rewritten when they became someone else, or where
 * nothing is written yet (`blank`).
 */
function changeIn(
  told: z.infer<typeof PERSON>,
  blank: boolean,
): PersonChange | undefined {
  if (!told.new && !blank) return undefined;
  const { relation, lately, think, lead } = told;
  return {
    ...(relation ? { relation } : {}),
    ...(lead && (blank || told.new >= SOMEONE_ELSE) ? { lead } : {}),
    ...(lately ? { lately } : {}),
    openThreads: told.open.filter(Boolean).slice(0, OPEN),
    ...(think ? { theyThinkOfMe: think } : {}),
  };
}
