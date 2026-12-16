"use client";

import { useEffect, useRef } from "react";
import { cx } from "./cx";

const CELL = 8;
const ROW = CELL * 1.6;
const SHADES = " .:-=+*#%@";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+<>/=?";

/**
 * A faint field of monospace glyphs in the text colour: low rolling waves that
 * ripple where they are touched, or (`glitch`) letters that flicker to the
 * primary colour. A texture to sit behind a label, never to be read itself.
 * Still when `paused` or when motion is reduced. Decorative.
 */
export function GlyphField({
  glitch = false,
  paused = false,
  className,
}: {
  glitch?: boolean;
  paused?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still =
      paused || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const ripples: { x: number; y: number; at: number }[] = [];
    let [cols, rows, frame, last] = [0, 0, 0, 0];
    let [letters, flicker] = [new Uint8Array(0), new Uint8Array(0)];

    // Two layers of text, one fillText a row each: the field faint, and
    // flickering letters in the primary colour.
    const draw = (now: number) => {
      const t = now / 1000;
      const layers = ["", ""];
      for (let at = 0; at < cols * rows; at++) {
        const [i, j] = [at % cols, Math.floor(at / cols)];
        let layer = 0;
        let glyph: string;
        if (glitch) {
          if (!still && Math.random() < 0.004)
            [letters[at], flicker[at]] = [Math.random() * LETTERS.length, 12];
          if (flicker[at]) [layer, flicker[at]] = [1, flicker[at] - 1];
          glyph = LETTERS[letters[at]];
        } else {
          let v =
            0.5 + 0.5 * Math.sin(i * 0.19 + t * 1.2) * Math.cos(j * 0.31 - t);
          for (const r of ripples) {
            const d =
              Math.hypot(i * CELL - r.x, j * ROW - r.y) - (t - r.at) * 180;
            v += Math.exp(-((d / 22) ** 2) - (t - r.at) * 1.6);
          }
          // The light end of the ramp only: a texture, not a picture.
          glyph = SHADES[Math.min(5, Math.max(0, Math.round(v * 4)))];
        }
        for (let k = 0; k < 2; k++)
          layers[k] +=
            (k === layer ? glyph : " ") + (i === cols - 1 ? "\n" : "");
      }
      const style = getComputedStyle(canvas);
      const { width, height } = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, width, height);
      ctx.font = `700 ${CELL / 0.6}px ui-monospace, monospace`;
      ctx.textBaseline = "middle";
      layers.forEach((layer, k) => {
        ctx.globalAlpha = k ? 1 : 0.3;
        ctx.fillStyle = k
          ? style.getPropertyValue("--ui-primary")
          : style.color;
        layer
          .split("\n")
          .forEach((line, j) => ctx.fillText(line, 0, (j + 0.5) * ROW));
      });
      while (ripples.length && t - ripples[0].at > 3) ripples.shift();
    };
    const observer = new ResizeObserver(() => {
      const { width, height } = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      [canvas.width, canvas.height] = [
        Math.round(width * dpr),
        Math.round(height * dpr),
      ];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      [cols, rows] = [Math.ceil(width / CELL), Math.ceil(height / ROW)];
      letters = Uint8Array.from(
        { length: cols * rows },
        () => Math.random() * LETTERS.length,
      );
      flicker = new Uint8Array(cols * rows);
      draw(performance.now());
    });
    observer.observe(canvas);
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (now - last < 33) return;
      last = now;
      draw(now);
    };
    if (!still) frame = requestAnimationFrame(loop);
    canvas.onpointerenter = canvas.onpointerdown = (event) => {
      const box = canvas.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left, event.clientY - box.top];
      if (!still) ripples.push({ x, y, at: performance.now() / 1000 });
    };
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [glitch, paused]);
  return (
    <canvas ref={ref} aria-hidden className={cx("size-full", className)} />
  );
}
