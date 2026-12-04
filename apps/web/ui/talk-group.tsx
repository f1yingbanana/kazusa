import { ChevronRightIcon, SpeechIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cx } from "./cx";

/**
 * People talking together, on one shared surface: their rows (`ListRow`s in
 * `<li>`s) and, at its foot, the latest line, which opens the talk. While
 * someone speaks, the line gives way to who is speaking, with dots, and the
 * icon beats. `open`: one person so far, thinking aloud: outlined, not filled,
 * the line in a thought's italic, so the same group can grow when someone walks
 * in. Render it as the child of a `<li>`.
 */
export function TalkGroup({
  label,
  line,
  speaking,
  openLabel,
  current,
  open = false,
  onOpen,
  children,
}: {
  /** Names the group for assistive tech, like "Noa and Yuuka talking". */
  label: string;
  line?: ReactNode;
  /** Who is speaking now, in words; nobody when absent. */
  speaking?: string;
  /** What opening it does, for assistive tech: "Listen in", "Join the talk". */
  openLabel: string;
  current?: boolean;
  /** Nobody else in it yet: drawn as a space someone could walk into. */
  open?: boolean;
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
  /** The people in it, as list items. */
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-current={current || undefined}
      className={cx(
        "flex flex-col rounded-[1.25rem] p-1 transition-shadow duration-200 data-current:inset-ring-2 data-current:inset-ring-ui-accent motion-safe:animate-ui-enter",
        open ? "border border-dashed border-ui-line" : "bg-ui-accent-tint",
      )}
    >
      <ul className="flex flex-col">{children}</ul>
      <button
        type="button"
        onClick={onOpen}
        className="group/line flex w-full items-start gap-2.5 rounded-2xl px-3 py-2 text-start text-[0.8125rem] leading-snug transition-colors duration-150 hover:bg-ui-surface/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-primary"
      >
        <span
          className={cx(
            "relative mt-px grid size-4 shrink-0 place-items-center [&_svg]:size-4",
            open ? "text-ui-soft" : "text-ui-accent-ink",
          )}
        >
          <SpeechIcon aria-hidden />
          {speaking ? (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-ui-accent/40 motion-safe:animate-ui-ping"
            />
          ) : null}
        </span>
        <span className="sr-only">{`${openLabel}: `}</span>
        {speaking ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ui-accent-ink">
            <span className="truncate">{speaking}</span>
            <span aria-hidden="true" className="inline-flex gap-0.5 pt-0.5">
              {DOTS.map((delay) => (
                <span
                  key={delay}
                  className={cx(
                    "size-1 rounded-full bg-current motion-safe:animate-ui-dot",
                    delay,
                  )}
                />
              ))}
            </span>
          </span>
        ) : (
          <span
            className={cx(
              "line-clamp-2 min-w-0 flex-1",
              open ? "text-ui-soft italic" : "text-ui-ink/80",
            )}
          >
            {line ?? openLabel}
          </span>
        )}
        <ChevronRightIcon
          aria-hidden
          className="mt-px size-4 shrink-0 text-ui-soft opacity-0 transition-opacity duration-150 group-hover/line:opacity-100 group-focus-visible/line:opacity-100 max-md:opacity-75 rtl:rotate-180 [@media(hover:none)]:opacity-75"
        />
      </button>
    </div>
  );
}

// Each dot 160 ms behind the last, as a phase into the 1.2 s loop: a delay
// before the first frame would leave a moved dot still until it ran out, past
// `steady.ts` locking the loop to the document's clock.
const DOTS = [
  "[animation-delay:0ms]",
  "[animation-delay:-1040ms]",
  "[animation-delay:-880ms]",
];
