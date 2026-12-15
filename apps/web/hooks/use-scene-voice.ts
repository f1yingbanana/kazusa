"use client";

import { useEffect, useRef } from "react";
import { useSceneLine } from "@/lib/live/scene-state";
import type { SceneLine } from "@/lib/scene/state";
import { useSources } from "@/lib/source/provider";
import { speakLine } from "@/lib/source/voice/http";
import { playVoice, stopVoice } from "@/lib/voice/player";
import { useVoiceCast } from "./use-voice";

/** What a line is heard as: who says it, and its words. */
export interface Heard {
  readonly speakerId: string;
  readonly text: string;
}

/**
 * The line to say aloud now, if any: speech that just went on screen (not read
 * from history), by someone other than the player, and not the line last heard.
 * A line being said and its commit are one line: the commit's words are the
 * same, or the start of them when it was cut off.
 */
export function lineToHear(
  line: SceneLine | undefined,
  playerId: string,
  last: Heard | undefined,
): Heard | undefined {
  if (!line || line.kind !== "speech" || line.shownAt === undefined)
    return undefined;
  if (line.speakerId === playerId || !line.text.trim()) return undefined;
  if (
    last?.speakerId === line.speakerId &&
    (last.text.startsWith(line.text) || line.text.startsWith(last.text))
  )
    return undefined;
  return { speakerId: line.speakerId, text: line.text };
}

/** Lines waiting past this many are dropped: the scene has moved on. */
const MAX_WAITING = 1;

/**
 * Says each new line of an open scene aloud in its speaker's voice, one after
 * another, for whoever plays (never a visitor). Fetching starts as the line
 * goes on screen, while the one before it may still be heard.
 */
export function useSceneVoice(chatId: string): void {
  const { player } = useSources();
  const line = useSceneLine(chatId);
  const cast = useVoiceCast();
  const last = useRef<Heard | undefined>(undefined);
  const queue = useRef<Promise<Blob | undefined>[]>([]);
  const busy = useRef(false);
  const aborts = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    aborts.current = controller;
    return () => {
      controller.abort();
      queue.current = [];
      stopVoice();
    };
  }, []);

  useEffect(() => {
    if (!cast.auto) return;
    const heard = lineToHear(line, player.id, last.current);
    if (!heard || !line || !cast.ids.has(heard.speakerId)) return;
    last.current = heard;
    const signal = aborts.current?.signal;
    const clip = speakLine(
      { id: heard.speakerId, text: heard.text, face: line.face },
      signal,
    ).catch(() => undefined);
    queue.current.push(clip);
    while (queue.current.length > MAX_WAITING) void queue.current.shift();
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      while (queue.current.length > 0) {
        const next = await queue.current.shift();
        if (next && !signal?.aborted) await playVoice(next);
      }
      busy.current = false;
    })();
  }, [line, player.id, cast]);
}
