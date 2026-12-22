"use client";

import { useEffect, useRef, useState } from "react";
import { playVoice, stopVoice } from "@/lib/voice/player";

/** What is being heard: still loading until it has its `seconds`. */
export interface Preview {
  readonly key: string;
  readonly seconds?: number;
}

/**
 * Plays one sound at a time to hear what it is, each known by a key. Asking for
 * the one that plays stops it; leaving stops whatever does.
 */
export function usePreview(onError: (error: unknown) => void): {
  readonly preview: Preview | undefined;
  readonly toggle: (
    key: string,
    load: (signal: AbortSignal) => Promise<Blob | undefined>,
  ) => Promise<void>;
  readonly stop: () => void;
} {
  const [preview, setPreview] = useState<Preview>();
  const current = useRef<AbortController>(undefined);
  const stop = () => {
    if (!current.current) return;
    current.current.abort();
    current.current = undefined;
    stopVoice();
    setPreview(undefined);
  };
  useEffect(() => stop, []);

  const toggle: ReturnType<typeof usePreview>["toggle"] = async (key, load) => {
    const again = preview?.key === key;
    stop();
    if (again) return;
    const own = new AbortController();
    current.current = own;
    setPreview({ key });
    try {
      const clip = await load(own.signal);
      if (clip && !own.signal.aborted)
        await playVoice(clip, (seconds) => setPreview({ key, seconds }));
    } catch (error) {
      if (!own.signal.aborted) onError(error);
    }
    if (current.current !== own) return;
    current.current = undefined;
    setPreview(undefined);
  };
  return { preview, toggle, stop };
}
