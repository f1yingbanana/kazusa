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

export function playVoice(clip: Blob): Promise<boolean> {
  stopVoice();
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  return new Promise<boolean>((resolve) => {
    const done = (ended = false) => {
      URL.revokeObjectURL(url);
      if (playing?.audio === audio) playing = undefined;
      resolve(ended);
    };
    playing = { audio, done };
    audio.addEventListener("ended", () => done(true), { once: true });
    audio.addEventListener("error", () => done(), { once: true });
    audio.play().catch(() => done());
  });
}
