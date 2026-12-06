"use client";

import { createElement, useEffect, useState } from "react";

export function WorldDepthCover({
  src,
  worldId,
  strength,
  previewing,
  hovered,
}: {
  src: string;
  worldId: string;
  strength?: number;
  previewing: boolean;
  hovered: boolean;
}) {
  const [target, setTarget] = useState<string>();

  useEffect(() => {
    const motion = window.matchMedia?.(
      "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    );
    if (!motion) return;
    let cancelled = false;
    const sync = () => {
      if (!motion.matches) {
        setTarget(undefined);
        return;
      }
      if (!previewing || !("gpu" in navigator) || !navigator.gpu) return;

      void import("img-auto-parallax").then(
        ({ defineImgAutoParallax }) => {
          if (!cancelled && motion.matches) {
            defineImgAutoParallax();
            setTarget(`.story-world[data-world="${CSS.escape(worldId)}"]`);
          }
        },
        () => {
          // The plain cover is already visible.
        },
      );
    };
    sync();
    motion.addEventListener("change", sync);
    return () => {
      cancelled = true;
      motion.removeEventListener("change", sync);
    };
  }, [previewing, worldId]);

  return (
    <>
      <img src={src} alt="" />
      {previewing &&
        target &&
        createElement("img-auto-parallax", {
          className: "world-depth-cover",
          "aria-hidden": "true",
          src,
          alt: "",
          trigger: "hover",
          "trigger-hover-target": target,
          idle: hovered ? "sway" : "none",
          strength: strength?.toString(),
        })}
    </>
  );
}
