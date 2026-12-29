import { z } from "zod";
import { formatClock } from "../context-engine/format.ts";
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

/** Lines of one chat with no silence between them, oldest block first. */
export function blocksOf(lines: readonly Line[]): Block[] {
  const open = new Map<string, Line[]>();
  const blocks: Line[][] = [];
  for (const line of lines) {
    const block = open.get(line.chatId);
    const last = block?.at(-1);
    if (block && last && line.at - last.at <= silenceOf(line.medium))
      block.push(line);
    else {
      const started = [line];
      open.set(line.chatId, started);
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

const ANSWER = z.object({
  stories: z.array(
    z.object({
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
}

/** The JSON object in a reply, whatever stands around it. */
function jsonIn(reply: string): unknown {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("The reply holds no JSON.");
  return JSON.parse(reply.slice(from, to + 1)) as unknown;
}

/** Two that share this much of the smaller one's chats are one story. */
const SAME_STORY = 0.6;

/**
 * The stories in a reply; throws when it isn't one. Models still tell one story
 * in parts, so those that happened in mostly the same places are joined, and
 * the one that covers more keeps its words. A crowd's chat says nothing about
 * that: everything is said there.
 */
export function storiesIn(
  reply: string,
  blocks: readonly Block[],
): ToldStory[] {
  const told = ANSWER.parse(jsonIn(reply))
    .stories.map(({ after, blocks: numbers, ended, over, telling }) => ({
      about: after,
      ended,
      over: over === "yes",
      telling,
      blocks: [...new Set(numbers.map((number) => number - 1))]
        .filter((i) => i in blocks)
        .sort((a, b) => a - b),
    }))
    .filter((story) => story.blocks.length > 0);
  const chats = (story: ToldStory): Set<string> =>
    new Set(
      story.blocks
        .map((i) => blocks[i].lines[0])
        .filter((line) => !line.crowd)
        .map((line) => line.chatId),
    );
  const joined: ToldStory[] = [];
  for (const story of told.toSorted(
    (a, b) =>
      chats(b).size - chats(a).size || b.blocks.length - a.blocks.length,
  )) {
    const mine = chats(story);
    const at = joined.findIndex((other) => {
      const theirs = chats(other);
      const shared = [...mine].filter((chat) => theirs.has(chat)).length;
      return mine.size > 0 && shared >= SAME_STORY * mine.size;
    });
    if (at < 0) joined.push(story);
    else
      joined[at] = {
        ...joined[at],
        over: joined[at].over && story.over,
        blocks: [...new Set([...joined[at].blocks, ...story.blocks])].sort(
          (a, b) => a - b,
        ),
      };
  }
  return joined.toSorted((a, b) => a.blocks[0] - b.blocks[0]);
}

/** Characters of a story the questions are asked about. */
const EXCERPT_CHARS = 7_000;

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

export const answersIn = (reply: string): Answers =>
  ANSWERS.parse(jsonIn(reply));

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
