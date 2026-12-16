"use client";

import { useEffect } from "react";
import { flushSync } from "react-dom";
import type { WorldCharacter } from "@/lib/setup/setup";

const SCATTER_MS = 1500;

/**
 * The starting cast, scattered over the step: their faces pop in from the
 * middle out, then each flies to its place in the list below (a view
 * transition: every face and its first visible spot in `[data-cast-id]` share a
 * name). `onDone` removes it; at once when motion is reduced.
 */
export function CastReveal({
  cast,
  onDone,
}: {
  cast: readonly WorldCharacter[];
  onDone: () => void;
}) {
  const faces = cast.filter(({ avatarUrl }) => avatarUrl).slice(0, 48);
  useEffect(() => {
    if (
      !faces.length ||
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      onDone();
      return;
    }
    const named: HTMLElement[] = [];
    const timer = window.setTimeout(() => {
      document
        .startViewTransition(() => {
          flushSync(onDone);
          faces.forEach(({ id }, index) => {
            const spot = [
              ...document.querySelectorAll<HTMLElement>("[data-cast-id]"),
            ].find((el) => el.dataset.castId === id && el.checkVisibility?.());
            if (!spot) return;
            spot.style.viewTransitionName = `cast-${index}`;
            named.push(spot);
          });
        })
        .finished.finally(() =>
          named.forEach((el) => (el.style.viewTransitionName = "")),
        )
        .catch(() => {});
    }, SCATTER_MS);
    return () => window.clearTimeout(timer);
    // Once, for the cast it opened with.
  }, []);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-10">
      {faces.map(({ id, avatarUrl }, index) => {
        // A low-discrepancy scatter: even, with no rows to it.
        const x = (0.5 + index * 0.754877666) % 1;
        const y = (0.5 + index * 0.569840291) % 1;
        const near = ((index * 7) % 13) / 12;
        return (
          <img
            key={id}
            src={avatarUrl}
            alt=""
            style={{
              left: `${6 + x * 82}%`,
              top: `${6 + y * 82}%`,
              width: `clamp(1.75rem, ${3 + near * 4}vmin, 4.5rem)`,
              animationDelay: `${Math.hypot(x - 0.5, y - 0.5) * 1400}ms`,
              viewTransitionName: `cast-${index}`,
            }}
            className="absolute aspect-square rounded-full object-cover shadow-ui motion-safe:animate-ui-pop"
          />
        );
      })}
    </div>
  );
}
