import { useEffect, useState } from "react";

const TYPE_MS = 45;
const DELETE_MS = 18;

/**
 * Text that types itself toward `target`: it backspaces to what the two share,
 * then types the rest, a key at a time at a typist's uneven pace. Someone who
 * prefers reduced motion gets `target` at once.
 */
export function useTypewriter(target: string): {
  shown: string;
  done: boolean;
} {
  const [shown, setShown] = useState("");
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(target);
      return;
    }
    let same = 0;
    while (same < shown.length && shown[same] === target[same]) same++;
    if (same === shown.length && same === target.length) return;
    const deleting = same < shown.length;
    const timer = window.setTimeout(
      () =>
        setShown(
          deleting ? shown.slice(0, -1) : target.slice(0, shown.length + 1),
        ),
      deleting ? DELETE_MS : TYPE_MS * (0.4 + Math.random() * 1.4),
    );
    return () => window.clearTimeout(timer);
  }, [shown, target]);
  return { shown, done: shown === target };
}
