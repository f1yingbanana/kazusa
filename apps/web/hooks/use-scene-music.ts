"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import useSWR from "swr";
import type { MusicResponse } from "@kazusa/client";
import { useSceneLine, useSceneStore } from "@/lib/live/scene-state";
import {
  loadTrack,
  playCutIn,
  playTrack,
  setMusicVolume,
  stopCutIn,
  stopTrack,
  trackLeft,
} from "@/lib/music/player";
import {
  judged,
  leaves,
  LINES_PER_JUDGMENT,
  MISREAD_CHANCE,
  pickTrack,
  type Playing,
} from "@/lib/music/score";
import { typedFraction } from "@/lib/scene/director";
import {
  fetchMisread,
  fetchMood,
  fetchMusic,
  MUSIC_KEY,
} from "@/lib/source/music/http";
import { MUSIC_VOLUMES, useMusicVolume } from "@/lib/state/preferences-store";
import { isVoicePlaying } from "@/lib/voice/player";

const TICK_MS = 1_000;
/** How closely the end of a line is watched for: a punchline has to land. */
const LINE_END_TICK_MS = 50;

/**
 * The world's music, both sides empty in a world without any or with it turned
 * off. Read again when the window comes back, as its owner changes it
 * elsewhere.
 */
export function useMusic(): MusicResponse | undefined {
  return useSWR([MUSIC_KEY] as const, () => fetchMusic()).data;
}

/**
 * Resolves true as a line has been said: typed out and heard, or already gone
 * for the next one. False when it had passed before anyone waited for it.
 */
async function lineSaid(
  chatId: string,
  messageId: string,
  signal: AbortSignal,
): Promise<boolean> {
  for (let waited = false; !signal.aborted; waited = true) {
    const scene = useSceneStore.getState().scenes[chatId];
    if (scene?.line?.messageId !== messageId) return waited;
    if (
      typedFraction(scene.line, Date.now()) >= 1 &&
      !scene.voicing &&
      !isVoicePlaying()
    )
      return true;
    await new Promise((resolve) => setTimeout(resolve, LINE_END_TICK_MS));
  }
  return false;
}

/** One scene's music while it is open. */
interface Session {
  readonly controller: AbortController;
  playing?: Playing;
  lineAt: number;
  /** Lines since the mood was last judged. */
  unjudged: number;
}

/**
 * Plays music under an open scene: a track of the mood its talk is in
 * (`lib/music/score.ts` says when it changes), and, on a rare pull, the wrong
 * one entirely for a line taken out of context. Turned off, nothing is judged.
 */
export function useSceneMusic(chatId: string): void {
  const music = useMusic();
  const volume = MUSIC_VOLUMES[useMusicVolume()];
  const line = useSceneLine(chatId);
  const messageId = line?.messageId;
  /** Said just now, not read from history. */
  const fresh = line?.shownAt !== undefined;
  const session = useRef<Session | undefined>(undefined);
  const lastTrack = useRef<string | undefined>(undefined);
  const on =
    volume > 0 && music !== undefined && Object.keys(music.moods).length > 0;

  useEffect(() => setMusicVolume(volume), [volume]);

  useEffect(() => {
    if (!on) return;
    const own: Session = {
      controller: new AbortController(),
      lineAt: Date.now(),
      unjudged: 0,
    };
    session.current = own;
    const timer = setInterval(() => {
      if (!own.playing || !leaves(own.playing, own.lineAt, Date.now())) return;
      own.playing = undefined;
      stopTrack();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      own.controller.abort();
      session.current = undefined;
      stopCutIn();
      stopTrack();
    };
  }, [chatId, on]);

  const judge = async (own: Session, message: string) => {
    own.unjudged = 0;
    const moods = await fetchMood(message);
    if (own.controller.signal.aborted) return;
    const next = judged(own.playing, moods, Date.now());
    const changed = next?.since !== own.playing?.since;
    own.playing = next;
    if (!next || !changed) return;
    const url = pickTrack(music?.moods[next.mood], {
      last: lastTrack.current,
      left: trackLeft(),
    });
    if (!url) return;
    lastTrack.current = url;
    playTrack(url, () => {
      own.playing = undefined;
    });
  };

  const misread = async ({ controller: { signal } }: Session, id: string) => {
    const taken = await fetchMisread(id);
    const url = taken && pickTrack(music?.misreads[taken]);
    if (!url || signal.aborted) return;
    const clip = await loadTrack(url, signal);
    if (await lineSaid(chatId, id, signal)) playCutIn(clip);
  };

  const said = useEffectEvent((message: string) => {
    const own = session.current;
    if (!own) return;
    own.lineAt = Date.now();
    own.unjudged += 1;
    // Music is never worth an error on screen: the scene goes on without.
    if (!own.playing || own.unjudged >= LINES_PER_JUDGMENT)
      judge(own, message).catch(() => {});
    if (fresh && Math.random() < MISREAD_CHANCE)
      misread(own, message).catch(() => {});
  });
  useEffect(() => {
    if (on && messageId) said(messageId);
  }, [on, chatId, messageId]);
}
