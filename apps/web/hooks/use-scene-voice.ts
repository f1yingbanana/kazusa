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
  includeCurrent = false,
): Heard | undefined {
  if (
    !line ||
    line.kind !== "speech" ||
    (!includeCurrent && line.shownAt === undefined)
  )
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
 * A voice not made by then is skipped: the talk, held while it waits, moves on
 * without it.
 */
export const VOICE_WAIT_MS = 60_000;

/** A line's clip, or none: failed, too slow (`VOICE_WAIT_MS`), or stopped. */
async function clipFor(
  payload: Parameters<typeof speakLine>[0],
  stopped: AbortSignal,
): Promise<Blob | undefined> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  stopped.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, VOICE_WAIT_MS);
  try {
    return await speakLine(payload, controller.signal);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    stopped.removeEventListener("abort", stop);
  }
}

/** One talk's voices: what waits to be heard, and whether it holds the talk. */
interface Session {
  readonly chatId: string | null;
  readonly controller: AbortController;
  queue: Promise<Blob | undefined>[];
  /** Playing or fetching, so the talk is held (`voicing`) until done. */
  holding: boolean;
}

/**
 * Says each new line of an open scene aloud in its speaker's voice, one after
 * another, for whoever plays (never a visitor). Fetching starts as the line
 * goes on screen, while the one before it may still be heard. The talk waits
 * for each line to be heard (`voicing`). `null`: a scene whose lines something
 * else says (a replay, which waits for each).
 */
export function useSceneVoice(chatId: string | null): void {
  const { player } = useSources();
  const line = useSceneLine(chatId ?? "");
  const cast = useVoiceCast();
  const last = useRef<Heard | undefined>(undefined);
  const session = useRef<Session | undefined>(undefined);

  // One session per talk: switching talks stops the voice and lets go of the
  // talk it held, and the next talk starts clean.
  useEffect(() => {
    const own: Session = {
      chatId,
      controller: new AbortController(),
      queue: [],
      holding: false,
    };
    session.current = own;
    last.current = undefined;
    return () => {
      own.controller.abort();
      own.queue = [];
      stopVoice();
      if (own.holding && own.chatId)
        applySceneEvent(own.chatId, {
          type: "voicing",
          on: false,
          at: Date.now(),
        });
      own.holding = false;
    };
  }, [chatId]);

  useEffect(() => {
    if (!cast.auto) return;
    const own = session.current;
    if (!own?.chatId || own.chatId !== chatId) return;
    const heard = lineToHear(
      line,
      player.id,
      last.current,
      last.current === undefined,
    );
    // The commit of a line heard as it was said: its message is now known.
    if (!heard && line?.messageId && last.current && !last.current.messageId)
      if (isHeard(line, last.current))
        last.current = { ...last.current, messageId: line.messageId };
    if (!heard || !line || !cast.ids.has(heard.speakerId)) return;
    last.current = heard;
    const signal = own.controller.signal;
    own.queue.push(
      clipFor(
        { id: heard.speakerId, text: heard.text, face: line.face },
        signal,
      ),
    );
    while (own.queue.length > MAX_WAITING) void own.queue.shift();
    if (own.holding) return;
    own.holding = true;
    const held = own.chatId;
    // The scene waits on the voice: the next line shows once this one has
    // been heard, fetching included, however far behind that leaves it.
    applySceneEvent(held, { type: "voicing", on: true, at: Date.now() });
    void (async () => {
      while (own.queue.length > 0) {
        const next = await own.queue.shift();
        if (!next || signal.aborted) continue;
        // Cut off by a line played on request: what waited is dropped too.
        if (!(await playVoice(next))) own.queue = [];
      }
      // Let go, unless leaving the talk already did.
      if (!own.holding) return;
      own.holding = false;
      applySceneEvent(held, { type: "voicing", on: false, at: Date.now() });
    })();
  }, [line, player.id, cast, chatId]);
}
