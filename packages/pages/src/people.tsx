"use client";

import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { cx } from "./cx";
import { usePlainText } from "./links";

/** A list of people under its heading and how many there are. */
export function PeopleSection({
  title,
  count,
  children,
}: {
  title: string;
  count?: number | undefined;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h3 className="flex items-baseline gap-2 text-[0.9375rem] font-extrabold">
        {title}
        {count ? (
          <span className="text-xs font-bold text-ui-soft tabular-nums">
            {count}
          </span>
        ) : null}
      </h3>
      {children}
    </section>
  );
}

/** For the list of `ACQUAINTANCE` cards. */
export const ACQUAINTANCES =
  "grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3";

/** For the control or link around `AcquaintanceCard`. */
export const ACQUAINTANCE =
  "group/who flex size-full flex-col gap-2.5 rounded-[1.25rem] p-3.5 text-start transition-colors hover:bg-ui-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary";

/** Someone a character knows, and what they make of them in their own words. */
export function AcquaintanceCard({
  name,
  face,
  under,
  take,
  empty,
  open = false,
  end,
}: {
  name: string;
  face: ReactNode;
  /** Under the name, like how they stand to each other. */
  under?: ReactNode;
  /** What the character makes of them. */
  take?: string | undefined;
  /** Said when there is no take. */
  empty?: ReactNode;
  /** The whole take, not its first lines. */
  open?: boolean;
  end?: ReactNode;
}) {
  const t = useTranslations("pages");
  const plain = usePlainText();
  return (
    <>
      <span className="flex min-w-0 items-center gap-2.5">
        {face}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[0.9375rem] font-bold">{name}</span>
          {under}
        </span>
        {end}
      </span>
      {take ? (
        <span
          className={cx(
            "text-[0.875rem] leading-relaxed text-ui-ink italic",
            !open && "line-clamp-3",
          )}
        >
          {t("quote", { text: plain(take) })}
        </span>
      ) : empty ? (
        <span className="text-[0.8125rem] text-ui-soft">{empty}</span>
      ) : null}
    </>
  );
}
