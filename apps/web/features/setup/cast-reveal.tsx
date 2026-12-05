"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { WorldOption } from "@/lib/setup/setup";

const REVEAL_DURATION_MS = 1600;
const SETTLE_DURATION_MS = 400;

export function CastReveal({
  world,
  cast,
  seenWorlds,
}: {
  world: WorldOption;
  cast: ReadonlySet<string>;
  seenWorlds: Set<string>;
}) {
  const [show, setShow] = useState(() => !seenWorlds.has(world.id));
  const field = useRef<HTMLDivElement>(null);
  const portraits = world.characters.filter(
    (member) => member.avatarUrl && cast.has(member.id),
  );

  useLayoutEffect(() => {
    const layer = field.current;
    const picker = layer?.parentElement;
    if (!layer || !picker) return;
    seenWorlds.add(world.id);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reduced?.matches || !layer.animate || !layer.children.length) {
      setShow(false);
      return;
    }
    const controls = Array.from(picker.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== layer,
    );
    for (const el of controls) el.inert = true;
    const animations: Animation[] = [];
    const avatars = Array.from(layer.querySelectorAll<HTMLElement>("img"));
    const bounds = layer.getBoundingClientRect();
    const distances = avatars.map((el) => {
      const rect = el.getBoundingClientRect();
      return Math.hypot(
        (rect.x + rect.width / 2 - bounds.x - bounds.width / 2) /
          Math.max(1, bounds.width / 2),
        (rect.y + rect.height / 2 - bounds.y - bounds.height / 2) /
          Math.max(1, bounds.height / 2),
      );
    });
    const order = avatars
      .map((el, index) => ({ el, radius: distances[index] }))
      .sort((a, b) => a.radius - b.radius);
    // Schedule by radial rank so gaps in the scatter cannot interrupt the wave.
    const duration = Math.max(
      144,
      (REVEAL_DURATION_MS * 1.5) / (order.length + 0.5),
    );
    order.forEach(({ el, radius }, rank) => {
      const progress = rank / Math.max(1, order.length - 1);
      const delay =
        (REVEAL_DURATION_MS - duration) * progress * (1.5 - 0.5 * progress);
      const opacity = 1 - 0.7 * Math.min(1, Math.max(0, (radius - 0.6) / 0.4));
      el.style.opacity = String(opacity);
      animations.push(
        el.animate(
          [
            { opacity: 0, scale: "0.7" },
            { opacity, scale: "1" },
          ],
          {
            duration,
            delay,
            fill: "backwards",
            easing: "ease-out",
          },
        ),
      );
    });
    const finish = () => setShow(false);
    reduced?.addEventListener?.("change", finish);
    const settle = window.setTimeout(() => {
      layer.classList.add("settling");
      const destinations = new Map<string, HTMLElement>();
      picker
        .querySelectorAll<HTMLElement>("[data-cast-members]")
        .forEach((group) => {
          const open = group.dataset.open === "true";
          const members = group.querySelectorAll<HTMLElement>(
            open ? '[data-size="sm"]' : '[data-size="xs"]',
          );
          const stackEnd =
            group.querySelector<HTMLElement>(
              '[aria-hidden="true"][class*="relative"]',
            ) ?? members[members.length - 1];
          if (!open && stackEnd) {
            for (const id of JSON.parse(group.dataset.castMembers!) as string[])
              destinations.set(id, stackEnd);
          }
          members.forEach((member) =>
            destinations.set(member.dataset.castId!, member),
          );
        });
      avatars.forEach((el) => {
        const from = el.getBoundingClientRect();
        const to = destinations.get(el.dataset.id!)?.getBoundingClientRect();
        if (!to || !from.width) return;
        const x = to.x - from.x + (to.width - from.width) / 2;
        const y = to.y - from.y + (to.height - from.height) / 2;
        animations.push(
          el.animate(
            [
              { transform: "none", opacity: Number(el.style.opacity) },
              {
                transform: `translate(${x}px,${y}px) scale(${to.width / from.width})`,
                boxShadow: "none",
                opacity: 1,
              },
            ],
            {
              duration: SETTLE_DURATION_MS,
              fill: "forwards",
              easing: "cubic-bezier(.4,0,.2,1)",
            },
          ),
        );
      });
    }, REVEAL_DURATION_MS);
    const end = window.setTimeout(
      finish,
      REVEAL_DURATION_MS + SETTLE_DURATION_MS,
    );
    return () => {
      clearTimeout(settle);
      clearTimeout(end);
      animations.forEach((animation) => animation.cancel());
      controls.forEach((el) => {
        el.inert = false;
      });
      reduced?.removeEventListener?.("change", finish);
    };
  }, [show, world.id, seenWorlds]);

  if (!show || portraits.length === 0) return null;
  return (
    <div ref={field} aria-hidden="true" className="cast-reveal">
      {portraits.map((member, i) => {
        const jitter = (seed: number) => {
          const value = Math.sin(seed) * 43758.5453;
          return (value - Math.floor(value) - 0.5) * 0.24;
        };
        const depth = ((i * 7) % 13) / 12;
        const size = `clamp(24px, ${3 + depth * 4}vmin, 80px)`;
        return (
          <img
            key={member.id}
            data-id={member.id}
            src={member.avatarUrl}
            alt=""
            style={{
              // Jitter the spread to break up visible rows while keeping it stable on rerender.
              left:
                ((1.5 + i * 0.754877666 + (i ? jitter(i * 13) : 0)) % 1) * 100 +
                "%",
              top:
                ((1.5 + i * 0.569840291 + (i ? jitter(i * 29) : 0)) % 1) * 100 +
                "%",
              width: size,
              height: size,
              boxShadow: `0 ${2 + depth * 7}px ${4 + depth * 14}px rgb(0 0 0 / ${0.22 + depth * 0.38})`,
            }}
          />
        );
      })}
    </div>
  );
}
