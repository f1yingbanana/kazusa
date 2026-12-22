"use client";

import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import {
  fetchVoiceCast,
  speakLine,
  VOICE_CAST_KEY,
  type VoiceCast,
} from "@/lib/source/voice/http";
import { playVoice } from "@/lib/voice/player";
import { toast } from "@/ui/toast";

const NOBODY: VoiceCast = { ids: new Set(), auto: false };

/**
 * Who this viewer can hear on the voice model in force, and whether new lines
 * are heard unasked: the server says, by the voice setting and their access.
 * Read again when the window comes back, as voices change elsewhere.
 */
export function useVoiceCast(): VoiceCast {
  const { data } = useSWR([VOICE_CAST_KEY] as const, () => fetchVoiceCast());
  return data ?? NOBODY;
}

export interface HeardLine {
  readonly speakerId: string;
  readonly text: string;
  readonly face?: string;
}

interface LinePlayback {
  readonly isCurrent: () => boolean;
  readonly play: (clip: Blob) => Promise<boolean | undefined>;
}

/**
 * Hears a line again on request: its clip if it was kept, else one made now.
 * `hearing` is the key of the line being made or played.
 */
export function useHearLine(): {
  readonly cast: VoiceCast;
  readonly hearing: string | undefined;
  readonly hear: (
    key: string,
    line: HeardLine,
    playback?: LinePlayback,
  ) => Promise<void>;
} {
  const cast = useVoiceCast();
  const [hearing, setHearing] = useState<string | undefined>(undefined);
  // Only the last line asked for plays: one made sooner never cuts it off.
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );
  const hear = async (
    key: string,
    line: HeardLine,
    playback?: LinePlayback,
  ) => {
    if (playback && !playback.isCurrent()) return;
    const asked = ++latest.current;
    const isCurrent = () =>
      asked === latest.current && (!playback || playback.isCurrent());
    setHearing(key);
    try {
      const clip = await speakLine({
        id: line.speakerId,
        text: line.text,
        ...(line.face ? { face: line.face } : {}),
      });
      if (!isCurrent()) return;
      if (clip) {
        const played = await (playback ? playback.play(clip) : playVoice(clip));
        if (played === false && isCurrent())
          toast.error("语音没有播放，请检查浏览器的声音权限后重试。");
      } else toast.error("这句台词没有可播放的语音。");
    } catch (failure) {
      if (!isCurrent()) return;
      toast.error("无法播放语音", {
        description:
          failure instanceof Error ? failure.message : String(failure),
      });
    } finally {
      if (asked === latest.current)
        setHearing((now) => (now === key ? undefined : now));
    }
  };
  return { cast, hearing, hear };
}
