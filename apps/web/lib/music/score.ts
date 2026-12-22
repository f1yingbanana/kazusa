/**
 * When a scene's music changes. It follows the talk's pauses, not its lines:
 * talks come in bursts with lulls between, so a track leaves in a lull and the
 * next line brings in whatever fits by then. Mid-talk it changes only when the
 * mood has clearly turned. Everything is in real time: a world running fast
 * must not flicker.
 */

/** Quiet this long is a lull, where music may leave. */
export const LULL_MS = 20_000;
/** A track plays at least this long, unless it ends. */
export const HOLD_MS = 90_000;
/**
 * A track left this recently carries on from where it was when its mood is
 * back, instead of another starting.
 */
export const KEEP_MS = 30_000;
/** Lines between one judgment of the mood and the next. */
export const LINES_PER_JUDGMENT = 3;
/** Mid-talk, how much likelier than the mood playing a new one has to be. */
export const CLEAR_LEAD = 0.3;
/**
 * How often a line is taken the wrong way: a rare pull, like the logo's hiss
 * (`HISS_CHANCE`).
 */
export const MISREAD_CHANCE = 0.006;

/** The mood playing, since when, and one that may take over. */
export interface Playing {
  readonly mood: string;
  readonly since: number;
  /** Clearly ahead at the last judgment: once more and it plays. */
  readonly rival?: string;
}

/** What plays after a judgment: `playing` itself when nothing changes. */
export function judged(
  playing: Playing | undefined,
  moods: Readonly<Record<string, number>>,
  now: number,
): Playing | undefined {
  const [first] = Object.entries(moods).sort(([, a], [, b]) => b - a);
  if (!first) return playing;
  const [mood, likely] = first;
  if (!playing) return { mood, since: now };
  const { rival, ...same } = playing;
  const ahead =
    mood !== playing.mood && likely - (moods[playing.mood] ?? 0) >= CLEAR_LEAD;
  if (!ahead) return rival === undefined ? playing : same;
  return rival === mood && now - playing.since >= HOLD_MS
    ? { mood, since: now }
    : { ...same, rival: mood };
}

/** Whether the talk's quiet since `lineAt` is one the music leaves in. */
export const leaves = (
  playing: Playing,
  lineAt: number,
  now: number,
): boolean => now - lineAt >= LULL_MS && now - playing.since >= HOLD_MS;

/**
 * One of a mood's tracks: the one only just `left`, else not the one heard last
 * when there is another.
 */
export function pickTrack(
  tracks: readonly string[] | undefined,
  { last, left }: { readonly last?: string; readonly left?: string } = {},
  random: () => number = Math.random,
): string | undefined {
  if (left !== undefined && tracks?.includes(left)) return left;
  const others = tracks?.filter((track) => track !== last) ?? [];
  const from = others.length ? others : (tracks ?? []);
  return from[Math.floor(random() * from.length)];
}
