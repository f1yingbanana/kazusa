"use client";

import { useEffect, useState } from "react";
import { useClockAnchor } from "@/hooks/use-clock";
import { isBeingSaid, typedFraction } from "@/lib/scene/director";
import { revealFraction, revealTime, revealed } from "@/lib/scene/reveal";
import type { SceneLine } from "@/lib/scene/state";
import { sayingOf } from "@kazusa/client";

/**
 * A line's identity on screen: the same while it is being said and once it
 * commits, so the commit replaces its words in place, not the element.
 */
export function lineKey(line: SceneLine, fallback: string | number): string {
  return line.said
    ? `${line.speakerId}@${line.said.from}`
    : (line.messageId ?? `${line.speakerId}:${fallback}`);
}

/**
 * What of `line` shows now: a line being said, what has been heard of it,
 * following the clock frame by frame (still while paused); a line that went on
 * screen already said, typed out from then by the wall clock (`typedFraction`);
 * any other line whole.
 */
export function useRevealed(line: SceneLine): string {
  const anchor = useClockAnchor();
  const live = isBeingSaid(line) && !line.whole && line.said !== undefined;
  const typing = !isBeingSaid(line) && typedFraction(line, Date.now()) < 1;
  const [shown, setShown] = useState(() =>
    live && anchor
      ? revealed(line, revealTime(anchor, Date.now()))
      : typing
        ? sayingOf(line.text, typedFraction(line, Date.now()))
        : "",
  );
  useEffect(() => {
    if (live ? !anchor : !typing) return;
    let frame = 0;
    const tick = () => {
      let going: boolean;
      if (live && anchor) {
        const now = revealTime(anchor, Date.now());
        setShown(revealed(line, now));
        going = anchor.clock.speed > 0 && revealFraction(line, now) < 1;
      } else {
        const fraction = typedFraction(line, Date.now());
        setShown(sayingOf(line.text, fraction));
        going = fraction < 1;
      }
      if (going) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [live, typing, anchor, line]);
  if (live) return anchor ? shown : line.text;
  return typing ? shown : line.text;
}
