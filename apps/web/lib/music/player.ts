/**
 * What plays a scene's music: one track at a time in the whole app, and a
 * misread line's cutting in over it. Volumes go through Web Audio, since an
 * iPhone ignores an audio element's own.
 */

import { KEEP_MS } from "./score";

const FADE_IN_S = 1.5;
const FADE_OUT_S = 2.5;
/** While a line is heard aloud, under it. */
const DUCKED = 0.35;
const DUCK_S = 0.15;
/** How long a misread line's track has before the music is back. */
export const CUT_IN_MS = 9_000;

interface Output {
  readonly context: AudioContext;
  readonly volume: GainNode;
  readonly duck: GainNode;
}

interface Sound {
  readonly element: HTMLAudioElement;
  readonly gain: GainNode;
}

interface Track extends Sound {
  readonly url: string;
  readonly loading: AbortController;
  ended: () => void;
}

let output: Output | undefined;
let level = 1;
let ducked = false;
/** The scene's track, the one it left last, and the one cut in over it. */
let track: Track | undefined;
let left: { readonly track: Track; readonly at: number } | undefined;
let cutIn: { readonly sound: Sound; readonly end: () => void } | undefined;

function openOutput(): Output {
  if (!output) {
    const context = new AudioContext();
    const volume = new GainNode(context, { gain: level });
    const duck = new GainNode(context);
    duck.connect(volume).connect(context.destination);
    output = { context, volume, duck };
    duckMusic(ducked);
  }
  // A page nobody has clicked yet starts silent; asked again at each track.
  if (output.context.state === "suspended")
    void output.context.resume().catch(() => {});
  return output;
}

function open(gain: number, url?: string): Sound {
  const { context, duck } = openOutput();
  const element = new Audio(url);
  const node = new GainNode(context, { gain });
  context.createMediaElementSource(element).connect(node).connect(duck);
  return { element, gain: node };
}

function close({ element, gain }: Sound): void {
  element.pause();
  gain.disconnect();
  URL.revokeObjectURL(element.src);
}

function fade({ gain }: Sound, to: number, seconds: number): void {
  const now = gain.context.currentTime;
  gain.gain.cancelScheduledValues(now);
  gain.gain.setValueAtTime(gain.gain.value, now);
  gain.gain.linearRampToValueAtTime(to, now + seconds);
}

/**
 * Loaded whole, not streamed: Safari plays no address that can't answer in byte
 * ranges, and these can't.
 */
function openTrack(url: string, ended: () => void): Track {
  const loading = new AbortController();
  const opened: Track = { ...open(0), url, loading, ended };
  const done = () => {
    if (track === opened) end(opened);
  };
  opened.element.addEventListener("ended", done, { once: true });
  opened.element.addEventListener("error", done, { once: true });
  loadTrack(url, loading.signal).then(
    (clip) => {
      if (loading.signal.aborted) return;
      opened.element.src = URL.createObjectURL(clip);
      start(opened);
    },
    () => {
      if (left?.track === opened) left = undefined;
      done();
    },
  );
  return opened;
}

/** Plays it if it is the scene's, loaded, and nothing has cut in. */
function start(opened: Track): void {
  if (track !== opened || cutIn || !opened.element.src) return;
  fade(opened, 1, FADE_IN_S);
  opened.element.play().catch(() => {
    // Cut in on as it started, it only waits.
    if (track === opened && !cutIn) end(opened);
  });
}

function end(over: Track): void {
  track = undefined;
  discard(over);
  over.ended();
}

function discard(over: Track): void {
  over.loading.abort();
  close(over);
}

/** The track left within `KEEP_MS`, which `playTrack` carries on with. */
export function trackLeft(): string | undefined {
  const kept =
    left && !left.track.element.ended && Date.now() - left.at < KEEP_MS;
  return kept ? left?.track.url : undefined;
}

/**
 * Plays `url` as the scene's track, the one before it fading out: from where it
 * was if it was only just left, else from the start. `ended` when it plays to
 * its end or can't play; not when it is stopped or replaced.
 */
export function playTrack(url: string, ended: () => void): void {
  const kept = trackLeft() === url ? left?.track : undefined;
  if (kept) left = undefined;
  stopTrack();
  const next = kept ?? openTrack(url, ended);
  next.ended = ended;
  track = next;
  start(next);
}

/** The scene's track fades out, and waits in case it is wanted back. */
export function stopTrack(): void {
  const leaving = track;
  if (!leaving) return;
  track = undefined;
  if (left) discard(left.track);
  left = { track: leaving, at: Date.now() };
  fade(leaving, 0, FADE_OUT_S);
  setTimeout(() => {
    if (track !== leaving) leaving.element.pause();
  }, FADE_OUT_S * 1_000);
}

/** Loads a track whole, so it can start on the moment. */
export async function loadTrack(
  url: string,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`No track (${response.status}).`);
  return await response.blob();
}

/**
 * Cuts the scene's track dead for `clip`, then puts it back where it was as if
 * nothing had happened.
 */
export function playCutIn(clip: Blob): void {
  stopCutIn();
  const sound = open(1, URL.createObjectURL(clip));
  const end = () => {
    if (cutIn?.sound !== sound) return;
    cutIn = undefined;
    clearTimeout(timer);
    close(sound);
    if (track) start(track);
  };
  const timer = setTimeout(end, CUT_IN_MS);
  cutIn = { sound, end };
  sound.element.addEventListener("ended", end, { once: true });
  sound.element.addEventListener("error", end, { once: true });
  track?.element.pause();
  sound.element.play().catch(end);
}

export function stopCutIn(): void {
  cutIn?.end();
}

/** From 0 to 1, for whatever plays now and later. */
export function setMusicVolume(volume: number): void {
  level = volume;
  if (output) output.volume.gain.value = volume;
}

/** Lowers the music while a line is heard aloud. */
export function duckMusic(on: boolean): void {
  ducked = on;
  if (!output) return;
  const { context, duck } = output;
  duck.gain.setTargetAtTime(on ? DUCKED : 1, context.currentTime, DUCK_S);
}
