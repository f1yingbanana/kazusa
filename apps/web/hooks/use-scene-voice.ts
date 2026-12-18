"use client";

import { useEffect, useRef } from "react";
import { applySceneEvent, useSceneLine } from "@/lib/live/scene-state";
import type { SceneLine } from "@/lib/scene/state";
import { useSources } from "@/lib/source/provider";
import { speakLine } from "@/lib/source/voice/http";
import { playVoice, stopVoice } from "@/lib/voice/player";
import { useVoiceCast } from "./use-voice";

/** What a line is heard as: who says it, its words, and its message once sent. */
export interface Heard {
  readonly speakerId: string;
  readonly text: string;
  readonly messageId?: string;
}

/** A cut-off line's words end in a dash. */
const uncut = (text: string) => text.replace(/—$/, "");

/**
 * Whether `line` is the line last heard: the same message, or, while it had
 * none yet (heard as it was being said), the same speaker's words, or the start
 * of them when it was cut off.
 */
export function isHeard(line: SceneLine, last: Heard | undefined): boolean {
  if (last?.speakerId !== line.speakerId) return false;
  if (line.messageId && last.messageId)
    return line.messageId === last.messageId;
  const [was, now] = [uncut(last.text), uncut(line.text)];
  return was.startsWith(now) || now.startsWith(was);
}

/**
 * The line to say aloud now, if any: speech that just went on screen (not read
 * from history), by someone other than the player, and not the line last
 * heard.
 */
export function lineToHear(
  line: SceneLine | undefined,
  playerId: string,
  last: Heard | undefined,
): Heard | undefined {
  if (!line || line.kind !== "speech" || line.shownAt === undefined)
    return undefined;
  if (line.speakerId === playerId || !line.text.trim()) return undefined;
  if (isHeard(line, last)) return undefined;
  return {
    speakerId: line.speakerId,
    text: line.text,
    ...(line.messageId ? { messageId: line.messageId } : {}),
  };
}

/** Lines waiting past this many are dropped: the scene has moved on. */
const MAX_WAITING = 1;

/**
 * Says each new line of an open scene aloud in its speaker's voice, one after
 * another, for whoever plays (never a visitor). Fetching starts as the line
 * goes on screen, while the one before it may still be heard. `null`: a scene
 * whose lines something else says (a replay, which waits for each).
 */
export function useSceneVoice(chatId: string | null): void {
  const { player } = useSources();
  const line = useSceneLine(chatId ?? "");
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
    // The commit of a line heard as it was said: its message is now known.
    if (!heard && line?.messageId && last.current && !last.current.messageId)
      if (isHeard(line, last.current))
        last.current = { ...last.current, messageId: line.messageId };
    if (!heard || !line || !cast.ids.has(heard.speakerId)) return;
    last.current = heard;
    const signal = aborts.current?.signal;
    const clip = speakLine(
      { id: heard.speakerId, text: heard.text, face: line.face },
      signal,
    ).catch(() => undefined);
    queue.current.push(clip);
    while (queue.current.length > MAX_WAITING) void queue.current.shift();
    if (busy.current || !chatId) return;
    busy.current = true;
    // The scene waits on the voice: the next line shows once this one has
    // been heard, fetching included, however far behind that leaves it.
    applySceneEvent(chatId, { type: "voicing", on: true, at: Date.now() });
    void (async () => {
      while (queue.current.length > 0) {
        const next = await queue.current.shift();
        if (!next || signal?.aborted) continue;
        // Cut off by a line played on request: what waited is dropped too.
        if (!(await playVoice(next))) queue.current = [];
      }
      busy.current = false;
      applySceneEvent(chatId, { type: "voicing", on: false, at: Date.now() });
    })();
  }, [line, player.id, cast, chatId]);
}
