import { composingMs } from "@kazusa/client";

/** One word of a voice message, or a few, as a mark on its bubble. */
export interface VoiceMark {
  /** How long the word is, 0 to 1: how tall its mark stands. */
  readonly weight: number;
  /** Where in the saying of it the word starts, 0 to 1. */
  readonly at: number;
  /** A breath follows it: a comma, a full stop, a pause. */
  readonly pause: boolean;
}

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** As many as a phone's bubble holds; in a longer message words share one. */
const MOST = 30;
/** A word this long, in milliseconds, has the tallest mark. */
const LONG_WORD_MS = 550;

/**
 * What a voice message looks like before anyone has heard it: a mark per word,
 * as tall as the word takes to say, with a gap where the speaker breathes. The
 * audio isn't made until it is played, so nothing here pretends to be its
 * waveform; it is the rhythm of what they said.
 */
export function voiceMarks(text: string): VoiceMark[] {
  const total = composingMs(text, "speaking");
  const marks: VoiceMark[] = [];
  for (const { segment, index, isWordLike } of WORDS.segment(text)) {
    if (!isWordLike) {
      const last = marks.at(-1);
      if (last && /[\p{P}\n]/u.test(segment))
        marks[marks.length - 1] = { ...last, pause: true };
      continue;
    }
    marks.push({
      weight: Math.min(1, composingMs(segment, "speaking") / LONG_WORD_MS),
      at:
        index === 0 ? 0 : composingMs(text.slice(0, index), "speaking") / total,
      pause: false,
    });
  }
  const share = Math.ceil(marks.length / MOST);
  if (share <= 1) return marks;
  return marks
    .filter((_, index) => index % share === 0)
    .map((first, index) => {
      const words = marks.slice(index * share, (index + 1) * share);
      return {
        weight: Math.max(...words.map(({ weight }) => weight)),
        at: first.at,
        pause: words.some(({ pause }) => pause),
      };
    });
}

/** About how long it will be, in seconds, until its audio says. */
export const voiceSeconds = (text: string): number =>
  Math.max(1, Math.round(composingMs(text, "speaking") / 1_000));
