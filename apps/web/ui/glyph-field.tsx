"use client";

import { useEffect, useRef } from "react";
import { cx } from "./cx";

const CELL = 8;
const ROW = CELL * 1.6;
const SHADES = " .:-=+*#%@";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+<>/=?";

/** Which cells `text` covers, set in bold sans across the middle of the field. */
function textMask(text: string, width: number, height: number) {
  const [cols, rows] = [Math.ceil(width / CELL), Math.ceil(height / ROW)];
  const mask = new Uint8Array(cols * rows);
  const canvas = Object.assign(document.createElement("canvas"), {
    width,
    height,
  });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!text || !ctx || !width || !height) return mask;
  ctx.font = `800 ${Math.min(height * 0.5, (width * 1.9) / text.length)}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, height / 2);
  const { data } = ctx.getImageData(0, 0, width, height);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = Math.min(width - 1, Math.floor((i + 0.5) * CELL));
      const y = Math.min(height - 1, Math.floor((j + 0.5) * ROW));
      mask[j * cols + i] = Number(data[(y * width + x) * 4 + 3] > 96);
    }
  return mask;
}

/**
 * A field of monospace glyphs in the text colour: rolling waves that ripple
 * where they are touched, with `text` picked out in solid glyphs, or (`glitch`)
 * letters that flicker to the primary colour. Still when `paused` or when
 * motion is reduced. Decorative.
 */
export function GlyphField({
  text = "",
  glitch = false,
  paused = false,
  className,
}: {
  text?: string;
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
    let [mask, letters, flicker] = [0, 0, 0].map(() => new Uint8Array(0));

    // Three layers of text, one fillText a row each: the field faint, `text`
    // solid, and flickering letters in the primary colour.
    const draw = (now: number) => {
      const t = now / 1000;
      const layers = ["", "", ""];
      for (let at = 0; at < cols * rows; at++) {
        const [i, j] = [at % cols, Math.floor(at / cols)];
        let layer = 0;
        let glyph: string;
        if (glitch) {
          if (!still && Math.random() < 0.004)
            [letters[at], flicker[at]] = [Math.random() * LETTERS.length, 12];
          if (flicker[at]) [layer, flicker[at]] = [2, flicker[at] - 1];
          glyph = LETTERS[letters[at]];
        } else {
          let v =
            0.5 + 0.5 * Math.sin(i * 0.19 + t * 1.2) * Math.cos(j * 0.31 - t);
          for (const r of ripples) {
            const d =
              Math.hypot(i * CELL - r.x, j * ROW - r.y) - (t - r.at) * 180;
            v += Math.exp(-((d / 22) ** 2) - (t - r.at) * 1.6);
          }
          layer = mask[at];
          glyph = layer
            ? SHADES[7 + (Math.round(v * 4) % 3)]
            : SHADES[Math.min(9, Math.max(0, Math.round(v * 6)))];
        }
        for (let k = 0; k < 3; k++)
          layers[k] +=
            (k === layer ? glyph : " ") + (i === cols - 1 ? "\n" : "");
      }
      const style = getComputedStyle(canvas);
      const { width, height } = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, width, height);
      ctx.font = `700 ${CELL / 0.6}px ui-monospace, monospace`;
      ctx.textBaseline = "middle";
      layers.forEach((layer, k) => {
        ctx.globalAlpha = k ? 1 : 0.28;
        ctx.fillStyle =
          k === 2 ? style.getPropertyValue("--ui-primary") : style.color;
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
      mask = textMask(text, Math.round(width), Math.round(height));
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
  }, [text, glitch, paused]);
  return (
    <canvas ref={ref} aria-hidden className={cx("size-full", className)} />
  );
}
