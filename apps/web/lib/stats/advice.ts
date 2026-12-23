import {
  statStride,
  type StatCatalog,
  type StatDefinition,
} from "@kazusa/client";

/**
 * Steps between two words of a state that builds over days. Measured on
 * replayed nights (the kazusa skill's `references/status.md` §5): 3 apart, a
 * fortnight where nothing happened moved it a whole word; 8 apart, it held and
 * still answered a kept or broken promise nearly every time.
 */
export const STRIDE_ADVISED = 8;
/** Closer than this, ordinary days add up to a word within weeks. */
const STRIDE_FLOOR = 6;

export interface StatAdvice {
  /** The field of the form it belongs under. */
  readonly field: "kind" | "bands" | "shown";
  /** `warn`: measured to work badly as it stands. `note`: how it will behave. */
  readonly tone: "warn" | "note";
  readonly text: string;
  /** A warning in a few words, for the list of states. */
  readonly brief?: string;
}

export interface StatAdviceMessages {
  readonly choiceReviewedText: string;
  readonly choiceReviewedBrief: string;
  readonly missingBandsText: string;
  readonly missingBandsBrief: string;
  readonly narrowBandsText: (stride: number, advised: number) => string;
  readonly narrowBandsBrief: (stride: number, advised: number) => string;
  readonly steadyBandsText: (stride: number) => string;
  readonly meterNoteText: string;
}

const DEFAULT_STAT_ADVICE_MESSAGES: StatAdviceMessages = {
  choiceReviewedText:
    "A value that builds over days works better as a number with words for ranges. In a list each word is a whole step, and characters rarely take one.",
  choiceReviewedBrief:
    "Rarely moves as a list: make it a number with words for ranges.",
  missingBandsText:
    "Add words for ranges. Without them a night has to pick a number; with them it only says up or down, which characters judge far better.",
  missingBandsBrief: "Needs words for ranges, so a night can say up or down.",
  narrowBandsText: (stride, advised) =>
    `These words are ${stride === 1 ? "1 step" : `${stride} steps`} apart, so ${stride === 1 ? "one thing that mattered changes" : `about ${stride} things that mattered change`} the word, and ordinary days add up to one within weeks. About ${advised} apart holds steady.`,
  narrowBandsBrief: (stride, advised) =>
    `Its words are ${stride === 1 ? "1 step" : `${stride} steps`} apart: about ${advised} holds steady.`,
  steadyBandsText: (stride) =>
    `About ${stride} things that mattered move it from one word to the next.`,
  meterNoteText:
    "They act from what they remember, not from reading this. It is a meter for you and the system agent to watch.",
};

/**
 * What to tell someone defining this state, from what states were measured to
 * do. Never an error: every state here is valid and saves.
 */
export function statAdvice(
  stat: StatDefinition,
  messages: StatAdviceMessages = DEFAULT_STAT_ADVICE_MESSAGES,
): StatAdvice[] {
  const advice: StatAdvice[] = [];
  // A night's sleep moves it: something meant to build up slowly.
  const builds = stat.changedBy === "reviewed";
  if (builds && stat.kind === "choice")
    advice.push({
      field: "kind",
      tone: "warn",
      text: messages.choiceReviewedText,
      brief: messages.choiceReviewedBrief,
    });
  if (builds && stat.kind === "number") {
    if (!stat.bands?.length)
      advice.push({
        field: "bands",
        tone: "warn",
        text: messages.missingBandsText,
        brief: messages.missingBandsBrief,
      });
    else if (stat.bands.length > 1) {
      const stride = statStride(stat);
      advice.push(
        stride < STRIDE_FLOOR
          ? {
              field: "bands",
              tone: "warn",
              text: messages.narrowBandsText(stride, STRIDE_ADVISED),
              brief: messages.narrowBandsBrief(stride, STRIDE_ADVISED),
            }
          : {
              field: "bands",
              tone: "note",
              text: messages.steadyBandsText(stride),
            },
      );
    }
  }
  if ((builds || stat.on === "pair") && stat.shown === "self")
    advice.push({
      field: "shown",
      tone: "note",
      text: messages.meterNoteText,
    });
  return advice;
}

export interface CatalogAdviceFormatter {
  readonly reviewedTogether: (names: readonly string[]) => string;
}

const DEFAULT_CATALOG_ADVICE_FORMATTER: CatalogAdviceFormatter = {
  reviewedTogether: (names) =>
    `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are ${names.length === 2 ? "both" : "all"} reviewed toward someone, so the same events move them together. Keep more than one only if you can say what moves one and not the other.`,
};

/** What to say about the states taken together. */
export function catalogAdvice(
  catalog: StatCatalog,
  formatter: CatalogAdviceFormatter = DEFAULT_CATALOG_ADVICE_FORMATTER,
): string[] {
  const toward = catalog.filter(
    ({ on, changedBy }) => on === "pair" && changedBy === "reviewed",
  );
  if (toward.length < 2) return [];
  const names = toward.map(({ name }) => name);
  return [formatter.reviewedTogether(names)];
}
