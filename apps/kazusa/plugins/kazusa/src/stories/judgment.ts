import type {
  DecisionAnswer,
  DecisionBatch,
  DecisionQuestion,
} from "openclaw/plugin-sdk/decisions";
import { z } from "zod";
import type { ParsedSkillDocument } from "../context-engine/skill-loader.ts";
import type { Story } from "./story-database.ts";
import {
  type Answers,
  momentOf,
  type Note,
  noteLines,
  QUESTIONS,
} from "./stories.ts";

/**
 * What the decision model is asked about stories (memory.md §7.8): every plain
 * question about each, and which it came out of, for many in one call.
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
    cameFrom: z.object({ question: TEXT, none: TEXT }),
  }),
});

/** A story to judge. */
export interface Unjudged {
  readonly notes: readonly Note[];
  /** Those it may have come out of. */
  readonly earlier: readonly Pick<
    Story,
    "n" | "title" | "what" | "from" | "to"
  >[];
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
/** And one it may have come out of. */
const earlierName = (n: number): string => `K${n}`;
/** Which is taken for that when the model is this sure: right on 46 of 49. */
const SURE = 0.5;

/** One call about these stories, and the rubric's version. */
export function questionsAbout(
  stories: readonly Unjudged[],
  me: string,
  skill: ParsedSkillDocument,
): { readonly batch: DecisionBatch; readonly version: string } {
  const { rubric, metadata } = RUBRIC.parse(skill.frontmatter);
  const asked = stories.flatMap(({ earlier }, i) => {
    const story = nameOf(i);
    const say = (text: string) =>
      text.replaceAll("{me}", me).replaceAll("{story}", story);
    const scores = QUESTIONS.map((of): [string, DecisionQuestion] => {
      const { description, levels } = rubric.questions[of];
      return [
        `${of}_${story}`,
        {
          type: "score",
          instructions: say(`${rubric.instructions}\n\n${description}`),
          criteria: levels,
        },
      ];
    });
    if (!earlier.length) return scores;
    const cause: DecisionQuestion = {
      type: "choice",
      instructions: say(rubric.cameFrom.question),
      criteria: {
        ...Object.fromEntries(
          earlier.map(({ n, title }) => [earlierName(n), title]),
        ),
        NONE: rubric.cameFrom.none,
      },
    };
    return [...scores, [`from_${story}`, cause] as const];
  });
  const earlier = new Map(
    stories.flatMap((story) => story.earlier).map((one) => [one.n, one]),
  );
  return {
    version: metadata.rubricVersion,
    batch: {
      state: {
        stories: Object.fromEntries(
          stories.map(({ notes }, i) => [nameOf(i), noteLines(notes)]),
        ),
        ...(earlier.size
          ? {
              earlier: Object.fromEntries(
                [...earlier.values()].map(({ n, title, what, from, to }) => [
                  earlierName(n),
                  `${title} (${momentOf(from)} to ${momentOf(to)}). ${what}`,
                ]),
              ),
            }
          : {}),
      },
      questions: Object.fromEntries(asked),
    },
  };
}

export interface Judged {
  readonly answers: Answers;
  /** The story it came out of, if that is plain. */
  readonly cameFrom?: number;
}

/**
 * What was answered about each of these stories, in their order; nothing about
 * one that a score of was left out.
 */
export function judgedIn(
  said: Readonly<Record<string, DecisionAnswer>>,
  stories: readonly Unjudged[],
): (Judged | undefined)[] {
  return stories.map(({ earlier }, i) => {
    const story = nameOf(i);
    const answers: Partial<Record<keyof Answers, number>> = {};
    for (const of of QUESTIONS) {
      const answer = said[`${of}_${story}`];
      if (answer?.type !== "score") return undefined;
      answers[of] = Math.round(answer.score * 100) / 100;
    }
    const from = said[`from_${story}`];
    const likely = from?.type === "choice" ? from.probabilities : {};
    const cause = earlier.find(
      ({ n }) => (likely[earlierName(n)] ?? 0) >= SURE,
    );
    return {
      answers: answers as Answers,
      ...(cause ? { cameFrom: cause.n } : {}),
    };
  });
}
