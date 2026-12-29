import { z } from "zod";
import { formatClock } from "../context-engine/format.ts";
import { searchWords } from "../memory/index.ts";
import { silenceOf, type Medium } from "../messaging/chunks.ts";

/**
 * What a character's lines become (memory.md §7.8), without a model or a
 * database: lines into numbered blocks, an answer into stories, and six plain
 * answers into how strong a memory is.
 */

/** A line set aside for one character until the story it is in is over. */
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
  /** How many looks it has waited through. */
  readonly looks: number;
}

/** One stretch of one chat, as one place or one talk. */
export interface Block {
  readonly lines: readonly Line[];
  readonly text: string;
}

/**
 * Characters of a chat before a new block begins. A busy one is never quiet for
 * long, and as one block every story in it would share all of its lines.
 */
const STRETCH_CHARS = 3_000;

/** Lines of one chat with no silence between them, oldest block first. */
export function blocksOf(lines: readonly Line[]): Block[] {
  const open = new Map<string, { lines: Line[]; chars: number }>();
  const blocks: Line[][] = [];
  for (const line of lines) {
    const block = open.get(line.chatId);
    const last = block?.lines.at(-1);
    if (
      block &&
      last &&
      line.at - last.at <= silenceOf(line.medium) &&
      (line.medium !== "text" ||
        block.chars + line.text.length <= STRETCH_CHARS)
    ) {
      block.lines.push(line);
      block.chars += line.text.length;
    } else {
      const started = [line];
      open.set(line.chatId, { lines: started, chars: line.text.length });
      blocks.push(started);
    }
  }
  return blocks.map((block) => ({ lines: block, text: blockText(block) }));
}

/** Names a block's heading gives at most. */
const NAMES = 8;

function heading(lines: readonly Line[]): string {
  const [first] = lines;
  const until = lines[lines.length - 1].at;
  const names = [...new Set(lines.flatMap((line) => line.company))].sort();
  const where =
    first.medium === "in person"
      ? `in person, ${lines.find((line) => line.place)?.place ?? "somewhere"}`
      : first.crowd
        ? "big group chat"
        : "text messages";
  const company = first.crowd
    ? ""
    : `, with ${names.slice(0, NAMES).join(", ") || "nobody"}`;
  return `${formatClock(first.at, until)} to ${formatClock(until, until)}, ${where}${company}`;
}

const blockText = (lines: readonly Line[]): string =>
  [heading(lines), ...lines.map((line) => line.text)].join("\n");

/** Blocks as the model reads them, numbered from 1. */
export const numbered = (blocks: readonly Block[]): string =>
  blocks.map((block, i) => `== ${i + 1}. ${block.text}`).join("\n\n");

/** `K2` or `S1`: a story by its id in the prompt or the answer; else nothing. */
const REFERENCE = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => /^[KS]\d+$/.exec(String(value ?? "").trim())?.[0]);

const ANSWER = z.object({
  stories: z.array(
    z.object({
      id: REFERENCE,
      partOf: REFERENCE,
      cameFrom: REFERENCE,
      after: z.string().trim().min(1),
      blocks: z.array(z.number().int()),
      ended: z.string().trim(),
      over: z.enum(["yes", "no"]),
      telling: z.string().trim(),
    }),
  ),
});

/** A story as a look told it, by the blocks it happened in. */
export interface ToldStory {
  /** Who was after what. */
  readonly about: string;
  readonly ended: string;
  readonly over: boolean;
  /** As they would think back on it. */
  readonly telling: string;
  /** Indexes into the blocks that were read. */
  readonly blocks: readonly number[];
  /** What the answer calls it (`S1`), and each part joined into it. */
  readonly ids: readonly string[];
  /** The story it is a new part of, and the one that led to it, by id. */
  readonly partOf?: string;
  readonly cameFrom?: string;
}

/** The JSON object in a reply, whatever stands around it. */
function jsonIn(reply: string): unknown {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("The reply holds no JSON.");
  return JSON.parse(reply.slice(from, to + 1)) as unknown;
}

const union = (a: readonly number[], b: readonly number[]): number[] =>
  [...new Set([...a, ...b])].sort((x, y) => x - y);

/**
 * The stories in a reply; throws when it isn't one. Those it calls parts of one
 * another are one.
 */
export function storiesIn(
  reply: string,
  blocks: readonly Block[],
): ToldStory[] {
  const whole: ToldStory[] = [];
  for (const { id, after, blocks: numbers, over, ...rest } of ANSWER.parse(
    jsonIn(reply),
  ).stories) {
    const story: ToldStory = {
      ...rest,
      ids: id ? [id] : [],
      about: after,
      over: over === "yes",
      blocks: union(
        numbers.map((number) => number - 1).filter((i) => i in blocks),
        [],
      ),
    };
    if (!story.blocks.length) continue;
    const at = whole.findIndex(({ ids }) => ids.includes(story.partOf ?? ""));
    if (at < 0) whole.push(story);
    else
      whole[at] = {
        ...whole[at],
        ended: story.ended,
        over: story.over,
        telling: `${whole[at].telling} ${story.telling}`.trim(),
        blocks: union(whole[at].blocks, story.blocks),
        ids: [...whole[at].ids, ...story.ids],
      };
  }
  return whole.toSorted((a, b) => a.blocks[0] - b.blocks[0]);
}

/** Words of any answer to who was after what: they tell no two apart. */
const ANY_STORY =
  "after want wanted wants wanting getting trying sought seeking".split(" ");

/** What a story is told apart from another by. */
export interface Told {
  readonly about: string;
  /** Sim times of its first and last line. */
  readonly from: number;
  readonly to: number;
}

/** Two that share this much of what the shorter one was about are the same. */
const SAME_STORY = 0.6;
/** One about the same that begins this soon after another goes on with it. */
const LULL_MS = 6 * 3_600_000;

/**
 * Which of `kept` tells this story already, or began it: the latest with the
 * same words for what it was about, `names` aside. Models are asked to say so
 * themselves and often don't. Lines that wait for one story are read again with
 * those of a finished one beside it, so that is one over mostly the same time;
 * otherwise one that goes on soon after, with two words at least to tell by.
 */
export function sameStory<T extends Told>(
  story: Told,
  kept: readonly T[],
  names: readonly string[],
): T | undefined {
  const called = new Set([
    ...ANY_STORY,
    ...names.flatMap((name) => searchWords(name)),
  ]);
  const topic = (about: string) =>
    new Set(searchWords(about).filter((word) => !called.has(word)));
  const mine = topic(story.about);
  const lasted = Math.max(1, story.to - story.from);
  return kept
    .filter((other) => {
      const theirs = topic(other.about);
      const least = Math.min(mine.size, theirs.size);
      const shared = [...mine].filter((word) => theirs.has(word)).length;
      if (!shared || shared < SAME_STORY * least) return false;
      const both =
        Math.min(story.to, other.to) - Math.max(story.from, other.from);
      const later = story.to > other.to && both >= -LULL_MS;
      return both >= SAME_STORY * lasted || (shared > 1 && later);
    })
    .toSorted((a, b) => b.to - a.to)[0];
}

/** Characters of a story that are asked about, and that it is told from. */
const EXCERPT_CHARS = 12_000;

/**
 * A story's lines, short enough to ask about: each block has room by its
 * length, a long one keeps what they said or that names them with a little
 * around it, and past that its start and, more of it, its end.
 */
export function excerptOf(
  blocks: readonly Block[],
  mentions: (text: string) => boolean,
): string {
  const size = (lines: readonly string[]): number =>
    lines.reduce((sum, line) => sum + line.length, 0);
  const total = size(blocks.map(({ text }) => text)) || 1;
  return blocks
    .map(({ lines, text }) => {
      const room = Math.max(500, (EXCERPT_CHARS * text.length) / total);
      const near = lines[0].crowd ? 1 : 2;
      const kept =
        text.length <= room
          ? lines
          : lines.filter(
              (line, i) =>
                mentions(line.text) ||
                lines
                  .slice(Math.max(0, i - near), i + near + 1)
                  .some(({ own }) => own),
            );
      const shown = kept.map((line) => line.text);
      if (size(shown) > room) {
        let from = 0;
        for (let used = 0; used <= room * 0.4; from += 1)
          used += shown[from].length;
        let to = shown.length;
        for (let used = 0; to > from && used <= room * 0.6; to -= 1)
          used += shown[to - 1].length;
        if (to > from) shown.splice(from, to - from, "…");
      }
      return [`== ${heading(lines)}`, ...shown].join("\n");
    })
    .join("\n\n");
}

/** What each question is worth, from 200 stories read by hand (memory.md §7.8). */
const WEIGHTS = {
  rare: 7,
  tell: 5,
  body: 4,
  known: 4,
  hurt: 4,
  stake: 4,
} as const;
/** For every doubling of what they said in it. */
const LINES_WEIGHT = 2.5;
const BASE = -14;

const LEVEL = z.number().int().min(0).max(4);
const ANSWERS = z.object({
  body: LEVEL,
  stake: LEVEL,
  hurt: LEVEL,
  rare: LEVEL,
  known: LEVEL,
  tell: LEVEL,
});
/** Six plain questions about a story, each answered from 0 to 4. */
export type Answers = z.infer<typeof ANSWERS>;

/**
 * What a reply answers, and the account under it: plain text, since a small
 * model breaks long text in JSON.
 */
export function answersIn(reply: string): {
  readonly answers: Answers;
  readonly account: string;
} {
  const json = /\{[^{}]*\}/.exec(reply);
  if (!json) throw new Error("The reply holds no JSON.");
  return {
    answers: ANSWERS.parse(JSON.parse(json[0])),
    account: reply
      .slice(json.index + json[0].length)
      .replace(/^(?:```.*|#+ )/gm, "")
      .trim(),
  };
}

/** The most of each, over the parts of one story. */
export const highest = (all: readonly Answers[]): Answers =>
  Object.fromEntries(
    Object.keys(WEIGHTS).map((key) => [
      key,
      Math.max(0, ...all.map((answers) => answers[key as keyof Answers])),
    ]),
  ) as Answers;

/**
 * How strong a memory starts out, 0 to 100: a sum, so nothing asks a model how
 * long something will be remembered.
 */
export function strengthOf(answers: Answers, ownLines: number): number {
  const sum = (Object.keys(WEIGHTS) as (keyof Answers)[]).reduce(
    (total, key) => total + WEIGHTS[key] * answers[key],
    BASE + LINES_WEIGHT * Math.log2(1 + ownLines),
  );
  return Math.round(Math.min(100, Math.max(0, sum)));
}
