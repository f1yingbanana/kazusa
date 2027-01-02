import type { DecisionAnswer } from "openclaw/plugin-sdk/decisions";
import { z } from "zod";
import { question } from "./reply-score.ts";

/**
 * Whether someone speaks up in a conversation in person. As with texts
 * (`reply-score.ts`), a model scores a few things, each on its own, and this
 * weighs them. It uses how likely each level is, not only the likeliest: most
 * lines in person are ones people could answer or let go, and the likeliest
 * level alone can't tell those apart.
 */

const WEIGHTS = z.object({
  /** How much they must want to speak. */
  bar: z.number().default(0.8),
  /** And how little the talk may have left in it for them, at most. */
  tired: z.number().default(-0.62),
  /** Trouble nobody is dealing with. */
  trouble: z.number().default(0.8),
  /** What gets to them, whoever it is meant for. */
  pull: z.number().default(0.75),
  /** They spoke in the last few turns, so it is their conversation too. */
  inTalk: z.number().default(0.15),
  /** Tires them: making the same point again themselves. */
  own: z.number().default(2),
  /** Tires them: how long the talk has gone without anything new. */
  stale: z.number().default(0.3),
});

/** `rubric.talk` in the perception skill. */
export const TALK_RUBRIC = z.object({
  questions: z.object({
    need: question("NOTHING", "TALK", "ASK", "STUCK"),
    to: question("THEM", "ROOM", "OTHER"),
    news: question("REPEAT", "MORE", "NEW", "EVENT"),
    own: question("SAME", "PARTLY", "VARIED"),
    pull: question("NONE", "SOME", "STRONG"),
  }),
  weights: WEIGHTS.prefault({}),
});
export type TalkRubric = z.infer<typeof TALK_RUBRIC>;

/** What is counted rather than judged. */
export interface TalkCounts {
  /** One of these lines is from someone who hasn't spoken there lately. */
  readonly newcomer: boolean;
  /** They spoke themselves in the last few turns before these lines. */
  readonly inTalk: boolean;
  /** A person said one of them. Nobody tires of someone who is there. */
  readonly player: boolean;
}

/** What Perception weighs the scores with; never shown to the model. */
export interface TalkFacts {
  readonly counts: TalkCounts;
  readonly weights: TalkRubric["weights"];
}

export interface TalkVerdict {
  readonly speaks: boolean;
  /** How stale the talk is to them now, for their next decision there. */
  readonly stale: number;
  /** The likeliest levels and what they came to, for the log. */
  readonly scores: Readonly<Record<string, string | number>>;
}

type Chances<K extends keyof TalkRubric["questions"]> = Record<
  keyof TalkRubric["questions"][K]["criteria"],
  number
>;

/** How likely each level is, by question; undefined when one is missing. */
function chancesOf(
  answers: Readonly<Record<string, DecisionAnswer>>,
): { [K in keyof TalkRubric["questions"]]: Chances<K> } | undefined {
  const read = Object.entries(TALK_RUBRIC.shape.questions.shape).map(
    ([name, { shape }]) => {
      const answer = answers[name];
      const levels: readonly string[] = shape.criteria.keyType.options;
      if (answer?.type !== "choice" || !levels.includes(answer.choice))
        return undefined;
      const { choice, probabilities } = answer;
      const total = levels.reduce(
        (sum, it) => sum + (probabilities[it] ?? 0),
        0,
      );
      return [
        name,
        Object.fromEntries(
          levels.map((level) => [
            level,
            // A provider that gives no chances still gives its choice.
            total > 0
              ? (probabilities[level] ?? 0) / total
              : +(level === choice),
          ]),
        ),
      ] as const;
    },
  );
  return read.every((entry) => entry !== undefined)
    ? (Object.fromEntries(read) as ReturnType<typeof chancesOf>)
    : undefined;
}

/**
 * `before` is the `stale` of their last decision in this conversation, 0 at
 * first. Undefined when a score is missing or unknown.
 */
export function weighTalk(
  answers: Readonly<Record<string, DecisionAnswer>>,
  { counts, weights: w }: TalkFacts,
  before: number,
): TalkVerdict | undefined {
  const chances = chancesOf(answers);
  if (!chances) return undefined;
  const { need, to, news, own, pull } = chances;
  const fresh = counts.newcomer ? 1 : news.EVENT;
  const stale =
    fresh * before * 0.3 +
    (1 - fresh) *
      (before * (1 - 0.7 * news.NEW) + news.REPEAT + 0.3 * news.MORE);
  const theirs = to.THEM + 0.85 * to.ROOM + 0.3 * to.OTHER;
  // The same point again earns no answer, unless someone is in trouble.
  const notAgain = 1 - news.REPEAT * (1 - need.STUCK);
  const wants =
    notAgain * need.TALK * theirs +
    1.5 * need.ASK * theirs +
    notAgain * w.pull * (0.5 * pull.SOME + pull.STRONG) +
    w.trouble * need.STUCK +
    (counts.inTalk ? w.inTalk : 0);
  const left =
    (0.5 * need.NOTHING + need.TALK + 1.5 * need.ASK) * (1 - 0.2 * to.OTHER) +
    (counts.newcomer ? 1 : 0.5 * news.MORE + news.NEW + news.EVENT) -
    (1 - 0.7 * fresh) *
      (need.NOTHING + need.TALK + 0.75 * need.ASK) *
      (w.stale * stale + w.own * (own.SAME + 0.5 * own.PARTLY));
  const speaks = counts.player
    ? wants >= w.bar || (to.THEM >= 0.5 && need.NOTHING < 0.5)
    : wants >= w.bar && left >= w.tired;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    speaks,
    stale,
    scores: {
      ...Object.fromEntries(
        Object.keys(chances).map((name) => {
          const answer = answers[name];
          return [name, answer?.type === "choice" ? answer.choice : ""];
        }),
      ),
      wants: round(wants),
      left: round(left),
      stale: round(stale),
    },
  };
}
