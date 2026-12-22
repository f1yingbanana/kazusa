/**
 * One voice heard at a time, in the whole app: a new line or a preview stops
 * whatever was playing. Resolves when it ends (true), is stopped, or can't play
 * (a browser that hasn't been clicked yet refuses sound).
 */
let playing: { audio: HTMLAudioElement; done: () => void } | undefined;

export function stopVoice(): void {
  const current = playing;
  playing = undefined;
  if (!current) return;
  current.audio.pause();
  current.done();
}

export function playVoice(
  clip: Blob,
  options?: { signal?: AbortSignal; onPlaying?: () => void },
): Promise<boolean> {
  const signal = options?.signal;
  if (signal?.aborted) return Promise.resolve(false);
  stopVoice();
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const abort = () => {
      audio.pause();
      done();
    };
    const done = (ended = false) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      if (options?.onPlaying)
        audio.removeEventListener("playing", options.onPlaying);
      URL.revokeObjectURL(url);
      if (playing?.audio === audio) playing = undefined;
      resolve(ended);
    };
    playing = { audio, done };
    signal?.addEventListener("abort", abort, { once: true });
    if (options?.onPlaying)
      audio.addEventListener("playing", options.onPlaying, { once: true });
    audio.addEventListener("ended", () => done(true), { once: true });
    audio.addEventListener("error", () => done(), { once: true });
    audio.play().catch(() => done());
  });
}
