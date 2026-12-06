"use client";

import "@fontsource/ibm-plex-mono/latin-700.css";

import LetterGlitch, {
  type GlitchGridMetrics,
} from "@/components/LetterGlitch";
import { useEffect, useRef, useState } from "react";

import { LoadingRipple } from "./loading-ripple";

export const WORLD_LOADING_TITLE = "start building your world";
const gridFont = '"IBM Plex Mono", monospace';

const backgroundColors = ["#ffffff", "#63F0F5"];
const revealColors = ["#68e6f7", "#a2f2ff", "#ffffff"];

export function WorldLoadingGlitch() {
  const fieldRef = useRef<HTMLDivElement>(null);
  const [fontSize, setFontSize] = useState(14);
  const [showCat, setShowCat] = useState(false);

  useEffect(() => {
    const field = fieldRef.current;
    if (!field || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setFontSize(
        Math.min(14, Math.max(6, Math.floor(entry.contentRect.width / 34))),
      );
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, []);

  function alignTitle({ cellWidth, cellHeight }: GlitchGridMetrics) {
    const field = fieldRef.current;
    if (!field) return;
    field.style.setProperty("--cell-width", `${cellWidth}px`);
    field.style.setProperty("--cell-height", `${cellHeight}px`);
  }

  return (
    <div
      ref={fieldRef}
      className="world-glitch"
      data-reveal={showCat || undefined}
      onPointerMove={(event) => {
        if (event.pointerType === "touch") return;
        const field = event.currentTarget;
        const bounds = field.getBoundingClientRect();
        field.style.setProperty("--cat-x", `${event.clientX - bounds.left}px`);
        field.style.setProperty("--cat-y", `${event.clientY - bounds.top}px`);
        if (!showCat) setShowCat(true);
      }}
      onPointerLeave={() => setShowCat(false)}
    >
      <LetterGlitch
        aria-hidden="true"
        fontFamily={gridFont}
        fontSize={fontSize}
        onGridLayout={alignTitle}
        intro={false}
        baseColor="#7c8fa0"
        baseOpacity={0.35}
        backgroundColor="#081521"
        glitchColors={backgroundColors}
        interactive={false}
        clickEffect="burst"
      />
      {showCat && (
        <div className="world-glitch-cat" aria-hidden="true">
          <LetterGlitch
            fontFamily={gridFont}
            fontSize={fontSize}
            baseColor="#b5f5ff"
            baseOpacity={0.85}
            edgeFade={0}
            centerFade={0}
            flow={0}
            glitchColors={revealColors}
            interactive={false}
            clickEffect="burst"
            intro={false}
          />
        </div>
      )}
      <h1
        className="wait-title"
        aria-label={WORLD_LOADING_TITLE + "..."}
        style={{ fontSize }}
      >
        {Array.from(WORLD_LOADING_TITLE, (character, index) => (
          <span key={index} aria-hidden="true">
            {character}
          </span>
        ))}
        <LoadingRipple className="wait-ripple" />
      </h1>
    </div>
  );
}
