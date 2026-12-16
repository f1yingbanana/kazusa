"use client";

import { useEffect, useState } from "react";
import { useAppearance } from "@/features/shell/use-palette";
import { Button } from "@/ui/button";
import { useTypewriter } from "@/hooks/use-typewriter";
import { AsciiCat } from "./ascii-cat";
import { TITLE_TRANSITION } from "./world-picker";

const LINES = [
  "Welcome to Kazusa.",
  "Create living worlds where AI characters make their own moves.",
  "Start exploring from a world",
];
const HOLD_MS = 2200;

/**
 * Before the guide: the cat, and three lines typed one after another, each
 * backspaced for the next. A click moves on a line; the last one becomes the
 * world picker's heading (`onDone`).
 */
export function Intro({ onDone }: { onDone: () => void }) {
  useAppearance();
  const [beat, setBeat] = useState(0);
  const { shown, done } = useTypewriter(LINES[beat]);
  const last = beat === LINES.length - 1;
  const next = last ? onDone : () => setBeat(beat + 1);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(next, last ? HOLD_MS / 2 : HOLD_MS);
    return () => window.clearTimeout(timer);
  });

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-ui-ground px-6 py-10 text-ui-ink">
      <AsciiCat className="size-[min(72vw,22rem)]" />
      <button
        type="button"
        onClick={next}
        style={last ? TITLE_TRANSITION : undefined}
        className="min-h-[3lh] max-w-xl cursor-pointer rounded-xl text-center text-xl font-extrabold tracking-[-0.015em] text-balance focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ui-primary"
      >
        <span className="sr-only" aria-live="polite">
          {LINES[beat]}
        </span>
        <span aria-hidden>
          {shown}
          <span className="text-ui-primary motion-safe:animate-ui-blink">
            _
          </span>
        </span>
      </button>
      <Button tone="ghost" size="sm" onClick={onDone}>
        Skip intro
      </Button>
    </main>
  );
}
