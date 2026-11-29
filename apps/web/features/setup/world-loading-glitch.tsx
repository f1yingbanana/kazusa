"use client";

import "@fontsource/ibm-plex-mono/latin-700.css";

import LetterGlitch, {
  type GlitchGridMetrics,
} from "@/components/LetterGlitch";
import { useEffect, useRef, useState } from "react";

import { LoadingRipple } from "./loading-ripple";

const title = "building your world";
const loaderColumns = 3;
const gridFont = '"IBM Plex Mono", monospace';

const backgroundColors = ["#ffffff", "#63F0F5"];
const revealColors = ["#68e6f7", "#a2f2ff", "#ffffff"];

export function WorldLoadingGlitch() {
  const fieldRef = useRef<HTMLDivElement>(null);
  const [fontSize, setFontSize] = useState(14);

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

  function alignTitle({
    cellWidth,
    cellHeight,
    originX,
    originY,
  }: GlitchGridMetrics) {
    const field = fieldRef.current;
    if (!field) return;
    const width = (title.length + loaderColumns + 2) * cellWidth;
    const col = Math.round(
      (field.clientWidth / 2 - width / 2 - originX) / cellWidth,
    );
    const row = Math.round((field.clientHeight * 0.74 - originY) / cellHeight);
    field.style.setProperty("--title-left", `${originX + col * cellWidth}px`);
    field.style.setProperty(
      "--title-top",
      `${originY + (row - 1) * cellHeight}px`,
    );
    field.style.setProperty("--cell-width", `${cellWidth}px`);
    field.style.setProperty("--cell-height", `${cellHeight}px`);
  }

  return (
    <div
      ref={fieldRef}
      className="world-glitch"
      onPointerMove={(event) => {
        if (event.pointerType === "touch") return;
        const field = event.currentTarget;
        const bounds = field.getBoundingClientRect();
        field.style.setProperty("--cat-x", `${event.clientX - bounds.left}px`);
        field.style.setProperty("--cat-y", `${event.clientY - bounds.top}px`);
        field.dataset.reveal = "true";
      }}
      onPointerLeave={(event) => {
        delete event.currentTarget.dataset.reveal;
      }}
    >
      <LetterGlitch
        aria-hidden="true"
        fontFamily={gridFont}
        fontSize={fontSize}
        onGridLayout={alignTitle}
        baseColor="#7c8fa0"
        baseOpacity={0.35}
        backgroundColor="#081521"
        glitchColors={backgroundColors}
        interactive={false}
        clickEffect="burst"
      />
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
      <h1
        className="wait-title"
        aria-label={title + "..."}
        style={{ fontSize }}
      >
        {Array.from(title, (character, index) => (
          <span key={index} aria-hidden="true">
            {character}
          </span>
        ))}
        <LoadingRipple className="wait-ripple" />
      </h1>
    </div>
  );
}
