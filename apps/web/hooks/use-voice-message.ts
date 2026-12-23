"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { speakLine } from "@/lib/source/voice/http";
import { heardLook, type VoiceLook } from "@/lib/voice/marks";
import { allowVoice, playVoice, stopVoice } from "@/lib/voice/player";
import { toast } from "@/ui/toast";

/** Hangs up the voice message being made or played, if any, app-wide. */
let hangUp: (() => void) | undefined;

/**
 * Plays one voice message. Its audio is made on the first play, by whoever
 * presses first, and kept by the server from then on.
 */
export function useVoiceMessage(line: {
  readonly speakerId: string;
  readonly text: string;
  readonly sound?: string;
  /** How many bars it is drawn with. */
  readonly bars: number;
  /** What its voice looks like, as soon as it is here. */
  readonly onLook: (look: VoiceLook) => void;
}): {
  readonly phase: "idle" | "making" | "playing";
  /** How far it has played, 0 to 1. */
  readonly progress: number;
  /** Its length by the player, for when its look can't be read. */
  readonly seconds: number | undefined;
  /** Plays it, or stops it. True once it was heard, or couldn't be. */
  readonly toggle: () => Promise<boolean>;
} {
  const t = useTranslations("hooks.voice");
  const [phase, setPhase] = useState<"idle" | "making" | "playing">("idle");
  const [progress, setProgress] = useState(0);
  const [seconds, setSeconds] = useState<number | undefined>(undefined);
  /** Hangs up this one, while it is the one being made or played. */
  const mine = useRef<(() => void) | undefined>(undefined);
  // Leaving the chat hangs up.
  useEffect(() => () => mine.current?.(), []);

  const toggle = async () => {
    const again = mine.current;
    hangUp?.();
    if (again) return false;
    stopVoice();
    allowVoice();
    const request = new AbortController();
    const { signal } = request;
    let sounding = false;
    const over = () => {
      hangUp = undefined;
      mine.current = undefined;
      setPhase("idle");
    };
    hangUp = mine.current = () => {
      request.abort();
      if (sounding) stopVoice();
      over();
    };
    setPhase("making");
    setProgress(0);
    try {
      const clip = await speakLine(
        {
          id: line.speakerId,
          text: line.text.slice(0, 2_000),
          ...(line.sound ? { mood: line.sound } : {}),
          message: true,
        },
        signal,
      );
      if (signal.aborted) return false;
      if (!clip) {
        toast.error(t("noVoice"));
        return true;
      }
      const look = await heardLook(clip, line.bars);
      if (signal.aborted) return false;
      if (look) line.onLook(look);
      sounding = true;
      setPhase("playing");
      let heard = false;
      const ended = await playVoice(clip, (fraction, length) => {
        heard = true;
        setProgress(fraction);
        setSeconds(length);
      });
      if (!heard && !ended && !signal.aborted) toast.error(t("playError"));
      return !signal.aborted;
    } catch (failure) {
      if (signal.aborted) return false;
      toast.error(t("playError"), {
        description:
          failure instanceof Error ? failure.message : String(failure),
      });
      return true;
    } finally {
      if (!signal.aborted) over();
    }
  };
  return { phase, progress, seconds, toggle };
}
