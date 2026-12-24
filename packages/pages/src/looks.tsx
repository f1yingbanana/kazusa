"use client";

import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { cx } from "./cx";
import { Portrait, type PortraitFrame } from "./portrait";

const USUAL = "";

export interface Look {
  readonly name: string;
  readonly mood: string;
  /** Absent: their usual clothes. */
  readonly outfit?: string | undefined;
  readonly url: string;
  readonly frame?: PortraitFrame | undefined;
}

export interface Sticker {
  readonly name: string;
  readonly mood: string;
  readonly outfit?: string | undefined;
  /** What it shows, in words. */
  readonly look?: string | undefined;
  readonly url: string;
}

/** Pictures by outfit, the usual clothes first. */
function byOutfit(looks: readonly Look[]) {
  const outfits = new Map<string, Look[]>();
  for (const look of looks) {
    const key = look.outfit ?? USUAL;
    outfits.set(key, [...(outfits.get(key) ?? []), look]);
  }
  return [...outfits.entries()].sort(([a], [b]) =>
    a === USUAL ? -1 : b === USUAL ? 1 : a.localeCompare(b),
  );
}

/**
 * Every way someone can be drawn and the stickers they send. Pressing a
 * portrait tries it on: the figure beside the page changes until you leave, or
 * in one column the portrait itself grows.
 */
export function Looks({
  name,
  shortName = name,
  looks,
  stickers,
  outfits = {},
  worn,
  tried,
  onTry,
}: {
  name: string;
  /** What they are called for short. */
  shortName?: string;
  looks: readonly Look[];
  stickers: readonly Sticker[];
  /** What each outfit is, by its name. */
  outfits?: Readonly<Record<string, string | undefined>>;
  /** The outfit they have on, `null` for their usual clothes. */
  worn?: string | null | undefined;
  /** The look being tried on, by name. */
  tried: string | null;
  onTry: (look: string | null) => void;
}) {
  const t = useTranslations("pages.looks");
  const outfitName = (key: string) =>
    key === USUAL ? t("usualClothes") : key[0].toUpperCase() + key.slice(1);
  return (
    <div className="flex flex-col gap-8">
      {byOutfit(looks).map(([outfit, pictures]) => (
        <section
          key={outfit || "usual"}
          aria-label={outfitName(outfit)}
          className="flex flex-col gap-3"
        >
          <Heading
            title={outfitName(outfit)}
            note={outfit ? outfits[outfit] : undefined}
            badge={
              worn !== undefined && (worn ?? USUAL) === outfit
                ? t("wearingNow")
                : undefined
            }
          />
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3">
            {pictures.map((picture) => {
              const on = tried === picture.name;
              return (
                <li
                  key={picture.name}
                  // One column has no figure beside the page: it grows here.
                  className={on ? "@max-[34rem]:col-span-full" : undefined}
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    title={on ? t("resetLook") : t("tryItOn")}
                    onClick={() => onTry(on ? null : picture.name)}
                    className="group/look flex w-full flex-col gap-1.5 rounded-2xl text-start outline-none"
                  >
                    <Portrait
                      name={name}
                      src={picture.url}
                      frame={picture.frame}
                      className={cx(
                        "aspect-[4/5] w-full rounded-[1rem] transition-[translate] duration-200 group-hover/look:-translate-y-0.5 group-focus-visible/look:outline-2 group-focus-visible/look:outline-offset-2 group-focus-visible/look:outline-ui-primary motion-reduce:transition-none",
                        on &&
                          "ring-2 ring-ui-primary ring-offset-2 ring-offset-ui-surface",
                      )}
                    />
                    <span className="text-[0.8125rem] font-bold capitalize group-aria-pressed/look:text-ui-primary">
                      {picture.mood}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {stickers.length ? (
        <section aria-label={t("stickers")} className="flex flex-col gap-3">
          <Heading
            title={t("stickers")}
            note={t("stickersNote", { name: shortName })}
          />
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3">
            {stickers.map((sticker) => (
              <li
                key={sticker.name}
                className="flex flex-col items-center gap-1 rounded-2xl bg-ui-ground p-2 text-center"
                title={sticker.look ?? sticker.mood}
              >
                <img
                  src={sticker.url}
                  alt={sticker.look ?? sticker.mood}
                  loading="lazy"
                  draggable={false}
                  className="aspect-square w-full object-contain"
                />
                <span className="line-clamp-2 text-xs font-semibold text-ui-soft">
                  {sticker.outfit
                    ? `${sticker.mood} · ${sticker.outfit}`
                    : sticker.mood}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Heading({
  title,
  note,
  badge,
}: {
  title: string;
  note?: string | undefined;
  badge?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <h3 className="flex items-center gap-2 text-[0.9375rem] font-extrabold">
        {title}
        {badge ? (
          <span className="rounded-full bg-ui-accent-tint px-2 py-0.5 text-xs font-bold text-ui-accent-ink">
            {badge}
          </span>
        ) : null}
      </h3>
      {note ? <p className="text-[0.8125rem] text-ui-soft">{note}</p> : null}
    </div>
  );
}
