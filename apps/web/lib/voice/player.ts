/**
 * One voice heard at a time, in the whole app: a new line or a preview stops
 * whatever was playing.
 */
let playing:
  | {
      readonly done: (ended?: boolean) => void;
      readonly seek: (fraction: number) => void;
      readonly resume: () => void;
    }
  | undefined;
/** The one player, so what a tap allowed it (`allowVoice`) lasts. */
let audio: HTMLAudioElement | undefined;

/** A moment of nothing, as a WAVE file. */
const SILENCE =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/**
 * Call it in a tap or click that asks for a voice still to be made: phones let
 * sound start only then, and the voice comes seconds later.
 */
export function allowVoice(): void {
  if (playing) return;
  audio ??= new Audio();
  audio.src = SILENCE;
  audio.play().catch(() => {});
}

export function stopVoice(): void {
  playing?.done();
}

/** Moves the playing voice, and holds it silent there until `resumeVoice`. */
export function seekVoice(fraction: number): void {
  playing?.seek(fraction);
}

export function resumeVoice(): void {
  playing?.resume();
}

/** How far a playing voice has got, 0 to 1, and its length once known. */
export type VoiceProgress = (fraction: number, seconds: number) => void;

/**
 * Resolves when it ends (true), is stopped, or can't play (a browser that
 * hasn't been clicked yet refuses sound).
 */
export function playVoice(
  clip: Blob,
  onProgress?: VoiceProgress,
  /** Where it starts, 0 to 1. */
  from = 0,
): Promise<boolean> {
  stopVoice();
  const url = URL.createObjectURL(clip);
  const player = (audio ??= new Audio());
  return new Promise<boolean>((resolve) => {
    const over = new AbortController();
    let frame = 0;
    const current = {
      done: (ended = false) => {
        if (playing !== current) return;
        playing = undefined;
        over.abort();
        cancelAnimationFrame(frame);
        player.pause();
        URL.revokeObjectURL(url);
        resolve(ended);
      },
      seek: (fraction: number) => {
        player.pause();
        if (!Number.isFinite(player.duration)) return;
        // Held at its very end it would start over instead of ending.
        player.currentTime = Math.min(
          fraction * player.duration,
          Math.max(0, player.duration - 0.05),
        );
      },
      resume: () => {
        player.play().catch(() => current.done());
      },
    };
    playing = current;
    const follow = () => {
      if (Number.isFinite(player.duration) && player.duration > 0)
        onProgress?.(player.currentTime / player.duration, player.duration);
      frame = requestAnimationFrame(follow);
    };
    const { signal } = over;
    player.addEventListener("ended", () => current.done(true), { signal });
    player.addEventListener("error", () => current.done(), { signal });
    if (from > 0)
      player.addEventListener(
        "loadedmetadata",
        () => {
          player.currentTime = from * player.duration;
        },
        { signal, once: true },
      );
    player.src = url;
    player.play().then(
      () => {
        if (onProgress && playing === current) follow();
      },
      () => current.done(),
    );
  });
}
