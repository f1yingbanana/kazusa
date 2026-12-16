"use client";

import { useEffect, useRef, useState } from "react";
import { sayingOf } from "@kazusa/client";

const TYPE_MS = 45;
const DELETE_MS = 18;

/**
 * Text that types itself toward `target`: it backspaces to what the two share,
 * then types the rest at a scene line's pace (`sayingOf`, which lingers on
 * punctuation). Someone who prefers reduced motion gets `target` at once.
 */
export function useTypewriter(target: string): {
  shown: string;
  done: boolean;
} {
  const [shown, setShown] = useState("");
  const typed = useRef("");
  useEffect(() => {
    const show = (text: string) => {
      typed.current = text;
      setShown(text);
    };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      return show(target);
    const from = typed.current;
    let same = 0;
    while (same < from.length && from[same] === target[same]) same++;
    const [kept, rest] = [target.slice(0, same), target.slice(same)];
    const deleting = (from.length - same) * DELETE_MS;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = now - start;
      const text =
        t < deleting
          ? from.slice(0, from.length - Math.floor(t / DELETE_MS))
          : kept + sayingOf(rest, (t - deleting) / (rest.length * TYPE_MS));
      if (text !== typed.current) show(text);
      if (text !== target) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return { shown, done: shown === target };
}
