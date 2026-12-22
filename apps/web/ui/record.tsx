"use client";

import type { CSSProperties } from "react";
import { IconButton } from "./button";
import { cx } from "./cx";

/**
 * A tiny record player: its arm down on a spinning record for the `seconds` it
 * plays, a ring filling around it. Without `seconds` it waits to be played.
 */
export function Record({
  seconds,
  className,
}: {
  seconds?: number;
  className?: string;
}) {
  const playing = seconds !== undefined;
  return (
    <svg
      aria-hidden
      viewBox="0 0 36 36"
      data-playing={playing || undefined}
      className={cx("group/record", className)}
      style={{ "--seconds": `${seconds ?? 0}s` } as CSSProperties}
    >
      <circle cx="16" cy="19" r="12.5" className="fill-ui-ink" />
      <g className="origin-[16px_19px] motion-safe:group-data-playing/record:animate-ui-turn motion-safe:group-data-playing/record:[animation-duration:1.8s]">
        <g className="fill-none stroke-ui-ground opacity-25">
          <circle cx="16" cy="19" r="10.5" strokeWidth="0.6" />
          <circle cx="16" cy="19" r="8.5" strokeWidth="0.6" />
        </g>
        <path
          d="M16 19 23 8.9 26.6 13ZM16 19 9 29.1 5.4 25Z"
          className="fill-ui-ground opacity-25"
        />
      </g>
      <circle cx="16" cy="19" r="6.5" className="fill-ui-primary" />
      {playing ? (
        <rect
          x="13.5"
          y="16.5"
          width="5"
          height="5"
          rx="0.8"
          className="fill-ui-on-primary"
        />
      ) : (
        <path
          d="M14.3 15.9v6.2L19.3 19Z"
          strokeWidth="1"
          strokeLinejoin="round"
          className="fill-ui-on-primary stroke-ui-on-primary"
        />
      )}
      {playing ? (
        <circle
          cx="16"
          cy="19"
          r="14.6"
          pathLength="1"
          strokeDasharray="1"
          strokeWidth="2"
          className="origin-[16px_19px] -rotate-90 animate-ui-play-through fill-none stroke-ui-primary"
        />
      ) : null}
      <g className="origin-[31.5px_6px] transition-transform duration-300 group-data-playing/record:rotate-27 motion-reduce:transition-none">
        <path
          d="M31.5 6v14"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="stroke-ui-soft"
        />
        <circle cx="31.5" cy="6" r="2.6" className="fill-ui-soft" />
      </g>
    </svg>
  );
}

/** Plays `name`, or stops it while it plays. */
export function RecordButton({
  name,
  seconds,
  pending,
  disabled,
  onClick,
}: {
  name: string;
  /** How long it lasts, while it plays. */
  seconds?: number;
  pending?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      label={`${seconds === undefined ? "Play" : "Stop"} ${name}`}
      size="lg"
      pending={pending}
      disabled={disabled}
      onClick={onClick}
    >
      <Record seconds={seconds} className="size-9!" />
    </IconButton>
  );
}
