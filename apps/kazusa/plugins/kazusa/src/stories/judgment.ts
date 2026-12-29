import type {
  DecisionAnswer,
  DecisionBatch,
  DecisionQuestion,
} from "openclaw/plugin-sdk/decisions";
import { z } from "zod";
import type { ParsedSkillDocument } from "../context-engine/skill-loader.ts";
import { type Answers, type Note, noteLines, QUESTIONS } from "./stories.ts";

/**
 * What the decision model is asked about stories (memory.md §7.8): every plain
 * question about each, and whether it is two, for many of them in one call.
 */

const TEXT = z.string().min(1);
const LEVELS = 5;
/** `shared/skills/story-judgment/SKILL.md` frontmatter. */
const RUBRIC = z.object({
  metadata: z.object({ rubricVersion: z.string() }),
  rubric: z.object({
    instructions: TEXT,
    questions: z.record(
      z.enum(QUESTIONS),
      z.object({ description: TEXT, levels: z.array(TEXT).length(LEVELS) }),
    ),
    second: z.object({
      story: TEXT,
      two: TEXT,
      from: TEXT,
      one: TEXT,
      another: TEXT,
    }),
  }),
});

/** A story to judge: its notes, and where a second one could begin in it. */
export interface Unjudged {
  readonly notes: readonly Note[];
  readonly turns: readonly number[];
}

/** Stories one call takes, and characters of their notes. */
const AT_ONCE = 8;
const NOTES_CHARS = 60_000;

/** As few calls as hold them all, in order. */
export function together<T extends Unjudged>(stories: readonly T[]): T[][] {
  const calls: T[][] = [];
  let chars = 0;
  for (const story of stories) {
    const more = noteLines(story.notes).length;
    const last = calls.at(-1);
    if (last && last.length < AT_ONCE && chars + more <= NOTES_CHARS) {
      last.push(story);
      chars += more;
    } else {
      calls.push([story]);
      chars = more;
    }
  }
  return calls;
}

/** What a story is called in a call, by its place in it. */
const nameOf = (i: number): string => String.fromCharCode(97 + i);
/** The choice that a second story begins at this index of the notes. */
const turnAt = (at: number): string => `N${at + 1}`;

/** One call about these stories, and the rubric's version. */
export function questionsAbout(
  stories: readonly Unjudged[],
  me: string,
  skill: ParsedSkillDocument,
): { readonly batch: DecisionBatch; readonly version: string } {
  const { rubric, metadata } = RUBRIC.parse(skill.frontmatter);
  const { questions, second } = rubric;
  const say = (text: string, values: Readonly<Record<string, string>> = {}) =>
    text.replace(
      /\{(\w+)\}/g,
      (whole, key: string) => ({ me, ...values })[key] ?? whole,
    );
  const asked = stories.flatMap(({ turns }, i) => {
    const story = nameOf(i);
    const about = say(rubric.instructions, { story });
    const scores = QUESTIONS.map((of): [string, DecisionQuestion] => [
      `${of}_${story}`,
      {
        type: "score",
        instructions: `${about}\n\n${say(questions[of].description)}`,
        criteria: questions[of].levels,
      },
    ]);
    if (!turns.length) return scores;
    const one = `${about}\n\n${say(second.story)}`;
    return [
      ...scores,
      [
        `two_${story}`,
        { type: "boolean", instructions: `${one}\n\n${say(second.two)}` },
      ] satisfies [string, DecisionQuestion],
      [
        `from_${story}`,
        {
          type: "choice",
          instructions: `${one}\n\n${say(second.from)}`,
          criteria: Object.fromEntries([
            ["ONE", second.one],
            ...turns.map((at) => [
              turnAt(at),
              say(second.another, { note: String(at + 1) }),
            ]),
          ]) as Record<string, string>,
        },
      ] satisfies [string, DecisionQuestion],
    ];
  });
  return {
    version: metadata.rubricVersion,
    batch: {
      state: {
        stories: Object.fromEntries(
          stories.map(({ notes }, i) => [nameOf(i), noteLines(notes)]),
        ),
      },
      questions: Object.fromEntries(asked),
    },
  };
}

/** This sure that a story is two, it is cut: right on 15 of 16 saved ones. */
const TWO = 0.7;

export interface Judged {
  readonly answers: Answers;
  /** Where a second story begins in it, by index of its notes. */
  readonly turn?: number;
}

/**
 * What was answered about each of these stories, in their order; nothing about
 * one that a question of was left out.
 */
export function judgedIn(
  said: Readonly<Record<string, DecisionAnswer>>,
  stories: readonly Unjudged[],
): (Judged | undefined)[] {
  return stories.map(({ turns }, i) => {
    const story = nameOf(i);
    const answers: Partial<Record<keyof Answers, number>> = {};
    for (const of of QUESTIONS) {
      const answer = said[`${of}_${story}`];
      if (answer?.type !== "score") return undefined;
      answers[of] = Math.round(answer.score * 100) / 100;
    }
    const two = said[`two_${story}`];
    const from = said[`from_${story}`];
    const isTwo = two?.type === "boolean" && two.probabilityTrue >= TWO;
    const likely = from?.type === "choice" ? from.probabilities : {};
    const turn =
      isTwo && from?.type === "choice"
        ? turns.toSorted(
            (a, b) => (likely[turnAt(b)] ?? 0) - (likely[turnAt(a)] ?? 0),
          )[0]
        : undefined;
    return {
      answers: answers as Answers,
      ...(turn === undefined ? {} : { turn }),
    };
  });
}
