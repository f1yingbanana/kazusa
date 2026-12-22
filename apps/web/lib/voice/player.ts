import { duckMusic } from "../music/player";

/**
 * One voice heard at a time, in the whole app: a new line or a preview stops
 * whatever was playing. Resolves when it ends (true), is stopped, or can't play
 * (a browser that hasn't been clicked yet refuses sound).
 */
let playing: { audio: HTMLAudioElement; done: () => void } | undefined;

export const isVoicePlaying = (): boolean => playing !== undefined;

export function stopVoice(): void {
  const current = playing;
  playing = undefined;
  if (!current) return;
  current.audio.pause();
  current.done();
}

/** `onStart` is told how many seconds it lasts, once it is heard. */
export function playVoice(
  clip: Blob,
  onStart?: (seconds: number) => void,
): Promise<boolean> {
  stopVoice();
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  return new Promise<boolean>((resolve) => {
    const done = (ended = false) => {
      URL.revokeObjectURL(url);
      if (playing?.audio === audio) playing = undefined;
      if (!playing) duckMusic(false);
      resolve(ended);
    };
    playing = { audio, done };
    duckMusic(true);
    if (onStart)
      audio.addEventListener(
        "playing",
        () => {
          if (playing?.audio === audio) onStart(audio.duration);
        },
        { once: true },
      );
    audio.addEventListener("ended", () => done(true), { once: true });
    audio.addEventListener("error", () => done(), { once: true });
    audio.play().catch(() => done());
  });
}
