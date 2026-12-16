"use client";

import { useState } from "react";
import type { WorldOption } from "@/lib/setup/setup";
import { Button } from "@/ui/button";
import { TextField } from "@/ui/field";
import { GlyphField } from "@/ui/glyph-field";
import { RadioCard, RadioList } from "@/ui/radio-list";
import { useTypewriter } from "@/hooks/use-typewriter";

/** The picker's own choice: a world from a git URL nobody listed. */
export const REPO = "repo";
/** The picker's heading before a world is in view: the intro's last line. */
export const PICK_HEADING = "Start exploring from a world";
/** The intro's last line, which glides into the picker's heading. */
export const TITLE_TRANSITION = { viewTransitionName: "setup-title" } as const;
/** The picked world's cover, which flies from its card to the next step. */
export const COVER_TRANSITION = { viewTransitionName: "world-cover" } as const;

const REPO_HINT =
  "Paste the git URL of a world someone shared. Kazusa downloads its newest release.";

/**
 * Worlds as picture cards in a row (a column on a phone), the one hovered or
 * picked grown wide. The heading types out the name of the one in view, and its
 * description fades in a word at a time.
 */
export function WorldPicker({
  worlds,
  value,
  onValueChange,
  onRepo,
  disabled,
}: {
  worlds: readonly WorldOption[];
  value: string | null;
  onValueChange: (id: string) => void;
  onRepo: (url: string) => void;
  disabled: boolean;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const inView = hovered ?? value;
  const world = worlds.find(({ id }) => id === inView);
  const heading = world
    ? `Start exploring from ${world.title}`
    : inView === REPO
      ? "Start exploring from a repo"
      : PICK_HEADING;
  // Arriving from the intro, its last line is already typed.
  const { shown } = useTypewriter(heading, PICK_HEADING);
  const description = world?.description ?? (inView === REPO ? REPO_HINT : "");
  const card = (id: string) => ({
    value: id,
    disabled,
    onPointerEnter: () => setHovered(id),
    onPointerLeave: () => setHovered(null),
    className:
      "grow basis-0 transition-[flex-grow] duration-500 ease-[cubic-bezier(0.2,0.9,0.3,1)] data-[open]:grow-[2.4] motion-reduce:transition-none",
    "data-open": inView === id || undefined,
  });

  return (
    <div className="my-auto flex shrink-0 flex-col gap-4">
      <h1
        aria-label={heading}
        style={TITLE_TRANSITION}
        className="shrink-0 text-center text-xl font-extrabold tracking-[-0.015em] text-ui-ink"
      >
        <span aria-hidden>
          {shown}
          <span className="text-ui-primary motion-safe:animate-ui-blink">
            _
          </span>
        </span>
      </h1>
      <RadioList
        label="World"
        value={value}
        onValueChange={onValueChange}
        className="h-104 shrink-0 gap-2 sm:h-80 sm:flex-row"
      >
        {worlds.map((option) => (
          <RadioCard
            key={option.id}
            {...card(option.id)}
            label={option.title}
            badge={
              option.downloaded && !option.bundled ? (
                <span className="shrink-0 rounded-full bg-ui-accent-tint px-2 py-0.5 text-[0.6875rem] font-bold text-ui-accent-ink">
                  Ready
                </span>
              ) : undefined
            }
          >
            {option.cover ? (
              <img
                src={option.cover}
                alt=""
                style={option.id === value ? COVER_TRANSITION : undefined}
                className="size-full object-cover"
              />
            ) : (
              <GlyphField
                paused={inView !== option.id}
                className="text-ui-primary"
              />
            )}
          </RadioCard>
        ))}
        <RadioCard {...card(REPO)} label="From a repo">
          <GlyphField paused={inView !== REPO} className="text-ui-soft" />
        </RadioCard>
      </RadioList>
      <p
        key={description}
        className="min-h-[2lh] shrink-0 text-center text-sm leading-relaxed text-pretty text-ui-soft"
      >
        {description.split(" ").map((word, index) => (
          <span
            // Words can repeat; their place can't.
            key={index}
            style={{ animationDelay: `${index * 35}ms` }}
            className="motion-safe:animate-ui-fade-in"
          >
            {word}{" "}
          </span>
        ))}
      </p>
      {value === REPO ? (
        <form
          className="flex shrink-0 items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) onRepo(url.trim());
          }}
        >
          <TextField
            label="Git URL"
            placeholder="https://github.com/someone/their-world.git"
            value={url}
            onValueChange={setUrl}
            className="flex-1"
            mono
          />
          <Button
            type="submit"
            disabled={disabled || !/^https:\/\/\S+$/.test(url.trim())}
          >
            Download
          </Button>
        </form>
      ) : null}
    </div>
  );
}
