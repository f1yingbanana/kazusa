"use client";

import {
  CaptionsIcon,
  LoaderCircleIcon,
  MicIcon,
  PlayIcon,
  SquareIcon,
} from "lucide-react";
import {
  Slider,
  SliderControl,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { TextButton } from "./button";
import { cx } from "./cx";
import { Bubble, type RunPosition, type Side } from "./message";
import { Tooltip } from "./tooltip";

export interface VoiceMessageLabels {
  readonly play: string;
  readonly making: string;
  readonly stop: string;
  readonly showWords: string;
  readonly position: string;
}

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;

/** Up to the next space, or nothing in scripts that break anywhere. */
const REST_OF_WORD =
  /^[^\s\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]*/u;

/**
 * Something said into a phone. Until it is played its words stay hidden, as
 * they would be; they come out as they are said, and stay. Whoever can't listen
 * can open them with the button at its end. Pressing or dragging its bars moves
 * it, once it was opened or while it plays. Where it can't be played at all
 * (`play` left out) it is its words, under how they sounded.
 */
export function VoiceMessage({
  side,
  tone,
  position = "single",
  text,
  said,
  bars,
  seconds,
  sound,
  phase = "idle",
  progress = 0,
  fresh = false,
  onPlay,
  onSeek,
  onSeekEnd,
  onShowWords,
  labels,
  ...props
}: Omit<ComponentProps<"div">, "children" | "onPlay"> & {
  side: Side;
  tone: "theirs" | "mine";
  position?: RunPosition;
  text: string;
  /** How much of `text` shows, from its start; undefined while none does. */
  said?: string;
  /** How loud it is along its length, 0 to 1 each; more make it wider. */
  bars: readonly number[];
  seconds: number;
  /** How it sounded, for whoever can't hear it. */
  sound?: string;
  phase?: "idle" | "making" | "playing";
  /** How far it has played, 0 to 1. */
  progress?: number;
  /** Not opened yet: the play button stands out. */
  fresh?: boolean;
  /** Plays it, or stops it while it is being made or played. */
  onPlay?: () => void;
  /** Moved to 0 to 1; again and again while it is dragged. */
  onSeek?: (fraction: number) => void;
  /** Let go of where it was last moved to, or it was never meant. */
  onSeekEnd?: (meant: boolean) => void;
  onShowWords?: () => void;
  /** With `onPlay`: what its buttons say. */
  labels?: VoiceMessageLabels;
  enter?: boolean;
  actions?: ReactNode;
}) {
  const mine = tone === "mine";
  /** Playing, or about to from where it is being dragged. */
  const underWay = phase === "playing" || progress > 0;
  /** Opened while on screen, so its words fade in; else they were there. */
  const [closed] = useState(said === undefined);
  const soft = mine ? "text-ui-on-primary/80" : "text-ui-soft";
  const play = useRef<HTMLButtonElement>(null);
  const Icon =
    phase === "making"
      ? LoaderCircleIcon
      : phase === "playing"
        ? SquareIcon
        : PlayIcon;
  return (
    <Bubble side={side} tone={tone} position={position} as="div" {...props}>
      <div
        className="max-w-full"
        style={{ width: `${7.5 + bars.length * 0.375}rem` }}
      >
        <div className="flex min-h-9 items-center gap-2.5">
          {onPlay ? (
            <TextButton
              ref={play}
              aria-label={
                phase === "making"
                  ? labels?.making
                  : phase === "playing"
                    ? labels?.stop
                    : labels?.play
              }
              aria-busy={phase === "making"}
              onClick={onPlay}
              className={cx(
                "-ms-1.5 grid size-9 shrink-0 place-items-center rounded-full outline-none transition-[scale,background-color,color] duration-200 hover:scale-106 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-94 [&_svg]:size-4 pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1",
                mine
                  ? "bg-ui-on-primary/20 text-ui-on-primary focus-visible:outline-ui-on-primary"
                  : fresh || phase !== "idle"
                    ? "bg-ui-primary text-ui-on-primary focus-visible:outline-ui-primary"
                    : "bg-ui-surface text-ui-primary focus-visible:outline-ui-primary",
              )}
            >
              <Icon
                aria-hidden
                className={cx(
                  "fill-current",
                  phase === "making" && "fill-none motion-safe:animate-ui-spin",
                  phase === "idle" && "translate-x-px",
                )}
              />
            </TextButton>
          ) : (
            <MicIcon aria-hidden className={cx("size-4 shrink-0", soft)} />
          )}
          <span className="relative flex h-7 min-w-0 flex-1 items-center justify-between">
            {bars.map((bar, index) => (
              <span
                key={index}
                aria-hidden
                style={{ height: `max(3px, ${bar * 100}%)` }}
                className={cx(
                  "w-[3px] rounded-full bg-current transition-[height,opacity] duration-300 ease-out motion-reduce:transition-none",
                  mine ? "text-ui-on-primary" : "text-ui-primary",
                  underWay && index / bars.length > progress
                    ? "opacity-35"
                    : phase === "making"
                      ? "opacity-35 motion-safe:animate-ui-pulse"
                      : fresh || underWay
                        ? "opacity-100"
                        : "opacity-60",
                )}
              />
            ))}
            {onSeek && (!fresh || phase === "playing") ? (
              <Slider
                value={Math.round(progress * bars.length)}
                max={bars.length}
                largeStep={5}
                format={(bar) => clock((bar / bars.length) * seconds)}
                onValueChange={(bar) => onSeek(bar / bars.length)}
                onValueCommit={(_, { event }) =>
                  // A touch that turned out to scroll the page.
                  onSeekEnd?.(event?.type !== "pointercancel")
                }
                className="absolute inset-0"
              >
                <SliderControl
                  className={cx(
                    "h-full cursor-pointer touch-pan-y! rounded-md has-focus-visible:outline-2 has-focus-visible:outline-offset-2 pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2 pointer-coarse:after:inset-x-0",
                    mine
                      ? "has-focus-visible:outline-ui-on-primary"
                      : "has-focus-visible:outline-ui-primary",
                  )}
                >
                  <SliderTrack className="h-full">
                    <SliderThumb
                      aria-label={labels?.position}
                      className="h-full w-px"
                    />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            ) : null}
          </span>
          <span className={cx("shrink-0 text-xs font-bold tabular-nums", soft)}>
            {clock(underWay ? progress * seconds : Math.round(seconds))}
          </span>
          {said === undefined && onShowWords ? (
            <Tooltip label={labels?.showWords} names>
              <TextButton
                aria-label={labels?.showWords}
                onClick={() => {
                  // This button goes away.
                  play.current?.focus({ preventScroll: true });
                  onShowWords();
                }}
                className={cx(
                  "-me-1.5 grid size-8 shrink-0 place-items-center rounded-full outline-none transition-colors hover:bg-ui-surface/60 focus-visible:outline-2 focus-visible:outline-current pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 [&_svg]:size-4",
                  soft,
                )}
              >
                <CaptionsIcon aria-hidden />
              </TextButton>
            </Tooltip>
          ) : null}
        </div>
        {said === undefined ? null : (
          <p
            className={cx(
              "pt-1 pb-0.5",
              closed && "motion-safe:animate-ui-fade-in",
            )}
          >
            {!onPlay && sound ? (
              <span className={cx("me-1.5 text-[0.8125rem] italic", soft)}>
                {sound}
              </span>
            ) : null}
            {said}
            {/* A word half said is already on the line it ends on. */}
            <span aria-hidden className="invisible">
              {REST_OF_WORD.exec(text.slice(said.length))?.[0]}
            </span>
          </p>
        )}
      </div>
    </Bubble>
  );
}
