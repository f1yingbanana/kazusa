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
 * question about each, for many of them in one call.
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
  }),
});

/** A story to judge. */
export interface Unjudged {
  readonly notes: readonly Note[];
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

/** One call about these stories, and the rubric's version. */
export function questionsAbout(
  stories: readonly Unjudged[],
  me: string,
  skill: ParsedSkillDocument,
): { readonly batch: DecisionBatch; readonly version: string } {
  const { rubric, metadata } = RUBRIC.parse(skill.frontmatter);
  const asked = stories.flatMap((_, i) => {
    const story = nameOf(i);
    return QUESTIONS.map((of): [string, DecisionQuestion] => {
      const { description, levels } = rubric.questions[of];
      return [
        `${of}_${story}`,
        {
          type: "score",
          instructions: `${rubric.instructions}\n\n${description}`
            .replaceAll("{me}", me)
            .replaceAll("{story}", story),
          criteria: levels,
        },
      ];
    });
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

/**
 * What was answered about each of the `count` stories of a call, in their
 * order; nothing about one that a question of was left out.
 */
export function judgedIn(
  said: Readonly<Record<string, DecisionAnswer>>,
  count: number,
): (Answers | undefined)[] {
  return Array.from({ length: count }, (_, i) => {
    const story = nameOf(i);
    const answers: Partial<Record<keyof Answers, number>> = {};
    for (const of of QUESTIONS) {
      const answer = said[`${of}_${story}`];
      if (answer?.type !== "score") return undefined;
      answers[of] = Math.round(answer.score * 100) / 100;
    }
    return answers as Answers;
  });
}
