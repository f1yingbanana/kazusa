"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSceneStore } from "@/lib/live/scene-state";
import { playSceneVoice } from "@/lib/live/scene-playback";
import { sceneVoiceKey, type SceneLine } from "@/lib/scene/state";
import { useSources } from "@/lib/source/provider";
import { speakLine } from "@/lib/source/voice/http";
import { useVoiceCast } from "./use-voice";

/** What a line is heard as: who says it, its words, and its message once sent. */
export interface Heard {
  readonly speakerId: string;
  readonly text: string;
  readonly messageId?: string;
  readonly spokenFrom?: number;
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
  if (line.said && last.spokenFrom !== undefined)
    return line.said.from === last.spokenFrom;
  if (line.said && !line.messageId && last.messageId) return false;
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
    ...(line.said ? { spokenFrom: line.said.from } : {}),
  };
}

const LOOKAHEAD = 3;
const MAX_IN_FLIGHT = 2;
const MAX_CLIPS = 24;
export const VOICE_WAIT_MS = 60_000;
type VoiceRequest = Parameters<typeof speakLine>[0];
const requestKey = ({ id, text, face }: VoiceRequest) =>
  JSON.stringify([id, text, face]);

/** A line's clip, or none: failed, too slow (`VOICE_WAIT_MS`), or stopped. */
async function clipFor(
  payload: Parameters<typeof speakLine>[0],
  stopped: AbortSignal,
): Promise<Blob | undefined> {
  if (stopped.aborted) return undefined;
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

/** Warming up a clip does not hold the panel. */
interface Session {
  readonly chatId: string;
  readonly controller: AbortController;
  readonly clips: Map<string, { pending: boolean; audio?: Blob }>;
  last?: Heard;
  inFlight: number;
  playing: boolean;
}

/**
 * Prepare announced and queued lines while the current one plays. A prepared
 * clip can start only while its own caption is on screen.
 */
export function useSceneVoice(chatId: string | null): void {
  const { player } = useSources();
  const [line, ahead, saying, voice] = useSceneStore(
    useShallow((state) => {
      const scene = state.scenes[chatId ?? ""];
      return [scene?.line, scene?.ahead, scene?.saying, scene?.voice] as const;
    }),
  );
  const cast = useVoiceCast();
  const session = useRef<Session | undefined>(undefined);

  useEffect(() => {
    if (chatId === null) return;
    const own: Session = {
      chatId,
      controller: new AbortController(),
      clips: new Map(),
      inFlight: 0,
      playing: false,
    };
    session.current = own;
    return () => {
      session.current = undefined;
      own.controller.abort();
    };
  }, [chatId]);

  const pump = useEffectEvent((own: Session): void => {
    if (!cast.auto || own.chatId !== chatId || own.controller.signal.aborted)
      return;
    // Fetch completion and playback can run between React commits.
    const scene = useSceneStore.getState().scenes[own.chatId];
    if (!scene) return;
    const current = scene.line;
    const heard = lineToHear(current, player.id, own.last, !own.last);
    if (!heard && current?.messageId && own.last && !own.last.messageId) {
      if (isHeard(current, own.last)) {
        own.last = { ...own.last, messageId: current.messageId };
      }
    }

    const currentRequest: VoiceRequest | undefined =
      heard && cast.ids.has(heard.speakerId)
        ? { id: heard.speakerId, text: heard.text, face: current?.face }
        : undefined;
    const candidates: VoiceRequest[] = [
      ...(currentRequest ? [currentRequest] : []),
      ...scene.ahead
        .filter((queued) => queued.kind === "speech")
        .slice(0, LOOKAHEAD)
        .map((queued) => ({
          id: queued.speakerId,
          text: queued.text,
          face: queued.face,
        })),
      ...Object.entries(scene.saying)
        .slice(-LOOKAHEAD)
        .map(([id, spoken]) => ({
          id,
          text: spoken.text,
          face: spoken.face?.name,
        })),
    ].filter(
      ({ id, text }) => id !== player.id && cast.ids.has(id) && text.trim(),
    );
    const wanted = new Set(candidates.map(requestKey));
    for (const [key, entry] of own.clips) {
      if (own.clips.size <= MAX_CLIPS) break;
      if (!entry.pending && !wanted.has(key)) own.clips.delete(key);
    }
    for (const candidate of candidates) {
      if (own.inFlight >= MAX_IN_FLIGHT) break;
      const key = requestKey(candidate);
      if (own.clips.has(key)) continue;
      const entry: { pending: boolean; audio?: Blob } = { pending: true };
      own.clips.set(key, entry);
      own.inFlight++;
      void clipFor(candidate, own.controller.signal).then((audio) => {
        own.inFlight--;
        entry.pending = false;
        entry.audio = audio;
        pump(own);
      });
    }

    if (own.playing || !current || !currentRequest || !heard) return;
    if (scene.voice?.key === sceneVoiceKey(current)) {
      own.last = heard;
      return;
    }
    const audio = own.clips.get(requestKey(currentRequest))?.audio;
    if (!audio) return;
    own.last = heard;
    own.playing = true;
    void playSceneVoice(own.chatId, current, audio, own.controller.signal)
      .catch(() => undefined)
      .finally(() => {
        own.playing = false;
        pump(own);
      });
  });

  useEffect(() => {
    if (session.current) pump(session.current);
  }, [line, ahead, saying, voice, player.id, cast, chatId]);
}
