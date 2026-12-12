"use client";

import type { WorldCharacter } from "@/lib/setup/setup";
import { Avatar } from "@/ui/avatar";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { RadioList, RadioOption } from "@/ui/radio-list";
import { OBSERVER } from "./play-as-picker";
import type { StartingGroup } from "./presets";

const positions = [
  [31, 20],
  [76, 28],
  [10, 65],
  [84, 81],
  [49, 56],
];

function Network({
  group,
  select,
  selected,
  highlighted,
  onHover,
  onFocusGroup,
  order = [],
}: {
  highlighted?: boolean;
  onHover?: (name?: string) => void;
  onFocusGroup?: (name?: string) => void;
  order?: number[];
  group: StartingGroup;
  select?: () => void;
  selected?: boolean;
}) {
  const points = positions.slice(0, group.members.length);
  return (
    <section
      className="cast-network"
      data-active={selected || undefined}
      data-highlight={highlighted || undefined}
      onPointerOver={(e) => {
        if (e.pointerType !== "touch") onHover?.(group.name);
      }}
      onPointerLeave={() => onHover?.()}
      onFocus={(e) =>
        onFocusGroup?.(
          e.target.matches(":focus-visible") ? group.name : undefined,
        )
      }
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onFocusGroup?.();
      }}
      aria-label={group.name}
    >
      <div className="cast-map">
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {points.flatMap(([x, y], index) =>
            points.slice(index + 1).map(([endX, endY], next) => (
              <line
                key={index + "-" + next}
                x1={x}
                y1={y}
                x2={endX}
                y2={endY}
                style={
                  {
                    "--arrival":
                      400 + (order[index + next + 1] ?? 0) * 100 + "ms",
                  } as CSSProperties
                }
                vectorEffect="non-scaling-stroke"
              />
            )),
          )}
        </svg>
        {group.members.slice(0, points.length).map((member, index) => (
          <button
            key={member.id}
            type="button"
            aria-label={member.name}
            aria-pressed={select ? !!selected : undefined}
            onClick={(event) => {
              event.currentTarget.focus();
              select?.();
            }}
            className="cast-member story-profile"
            style={
              {
                "--arrival": 400 + (order[index] ?? 0) * 100 + "ms",
                left: points[index][0] + "%",
                top: points[index][1] + "%",
              } as CSSProperties
            }
          >
            <Avatar
              name={member.name}
              src={member.avatarUrl}
              size="lg"
              decorative
            />
            <span>{member.name}</span>
          </button>
        ))}
      </div>
      {select ? (
        <button
          className="cast-label"
          type="button"
          aria-pressed={!!selected}
          onClick={select}
        >
          {group.name}
        </button>
      ) : null}
    </section>
  );
}

export function StartingGroups({
  roster,
  groups,
  selected,
  onSelect,
}: {
  roster: readonly WorldCharacter[];
  groups: readonly StartingGroup[];
  selected?: StartingGroup;
  onSelect: (group: StartingGroup) => void;
}) {
  const [hover, setHover] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const highlight = hover ?? focus ?? selected?.name;
  const members = new Set(
    groups.flatMap((group) => group.members.map((member) => member.id)),
  );
  const surrounding = roster.filter(
    (character) =>
      character.avatarUrl &&
      !failed.has(character.id) &&
      !members.has(character.id),
  );
  const sequence = positions.flatMap((_, i) =>
    groups.flatMap((group) => group.members[i]?.id ?? []),
  );
  const field = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scene = field.current?.closest<HTMLElement>(".story-cast");
    if (!scene) return;
    const layout = () => {
      const bounds = scene.getBoundingClientRect();
      const obstacles = Array.from(
        scene.querySelectorAll(".cast-heading, .cast-network, .cast-continue"),
      ).map((el) => el.getBoundingClientRect());
      const placed: { x: number; y: number; r: number }[] = [];
      const extras = Array.from(
        scene.querySelectorAll<HTMLElement>(".cast-extra"),
      );
      const interiorLimit = bounds.width < 768 ? 18 : 33;
      const edgeSlots = [
        { inset: 0.3, height: 0.13 },
        { inset: 3.2, height: 0.21 },
        { inset: 2.8, height: 0.79 },
        { inset: 0.2, height: 0.89 },
      ];
      const edgeExtras = bounds.width >= 1024 ? extras.slice(33) : [];
      const placementOrder = [...edgeExtras, ...extras.slice(0, interiorLimit)];
      extras.forEach((el) => {
        el.hidden = true;
      });
      const radialOrder: { el: HTMLElement; distance: number }[] = [];
      placementOrder.forEach((el, index) => {
        const edge = index < edgeExtras.length ? edgeSlots[index] : undefined;
        const i = edge ? 33 + index : index - edgeExtras.length;
        let seed = i + 17;
        const random = () =>
          (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
        let found = false;
        for (let attempt = 0; attempt < (edge ? 1 : 900) && !found; attempt++) {
          const r = 18 + (i % 6) * 2;
          const x = edge
            ? bounds.width - edge.inset * r
            : r + 4 + random() * (bounds.width - 2 * r - 8);
          const y = edge
            ? bounds.height * edge.height
            : r + 8 + random() * (bounds.height - 2 * r - 80);
          if (!edge && attempt < 40 && Math.sin(x / 65) * Math.cos(y / 85) < 0)
            continue;
          if (
            obstacles.some(
              (box) =>
                x + r + 6 > box.left - bounds.left &&
                x - r - 6 < box.right - bounds.left &&
                y + r + 6 > box.top - bounds.top &&
                y - r - 6 < box.bottom - bounds.top,
            )
          )
            continue;
          if (
            placed.some((pt) => Math.hypot(pt.x - x, pt.y - y) < r + pt.r + 8)
          )
            continue;
          radialOrder.push({
            el,
            distance: Math.hypot(x - bounds.width / 2, y - bounds.height / 2),
          });
          placed.push({ x, y, r });
          Object.assign(el.style, {
            left: x - r + "px",
            top: y - r + "px",
            width: 2 * r + "px",
            height: 2 * r + "px",
          });
          found = true;
        }
        el.hidden = !found;
      });
      radialOrder
        .sort((a, b) => a.distance - b.distance)
        .forEach(({ el }, index) => {
          if (!el.style.getPropertyValue("--arrival"))
            el.style.setProperty(
              "--arrival",
              750 + (groups.length - 1) * 100 + index * 65 + "ms",
            );
        });
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(scene);
    return () => observer.disconnect();
  }, [groups, roster, failed]);
  return (
    <div
      className="cast-field"
      ref={field}
      data-highlight={highlight || undefined}
    >
      <div className="cast-depth" aria-label="World characters">
        {surrounding.slice(0, 37).map((character) => {
          return (
            <button
              type="button"
              key={character.id}
              aria-label={character.name}
              className="story-profile cast-extra"
              onClick={(event) => event.currentTarget.focus()}
            >
              <img
                alt=""
                src={character.avatarUrl || undefined}
                className="size-full rounded-full object-cover"
                onError={() =>
                  setFailed((previous) => new Set([...previous, character.id]))
                }
              />
              <span>{character.name}</span>
            </button>
          );
        })}
      </div>
      <div role="group" aria-label="Starting groups" className="cast-presets">
        {groups.map((group) => (
          <Network
            key={group.name}
            group={group}
            order={group.members.map((member) => sequence.indexOf(member.id))}
            highlighted={highlight === group.name}
            onHover={setHover}
            onFocusGroup={setFocus}
            selected={group === selected}
            select={() => onSelect(group)}
          />
        ))}
      </div>
    </div>
  );
}

function portraitStyle(
  portrait: NonNullable<WorldCharacter["rolePortrait"]>,
): CSSProperties {
  const style: Record<string, string> = {};
  for (const [name, value] of Object.entries(portrait.position ?? {}))
    style[`--role-${name}`] = `${value}%`;
  for (const [name, value] of Object.entries(portrait.compactPosition ?? {}))
    style[`--role-compact-${name}`] = `${value}%`;
  if (portrait.shadowOffset) {
    const [x, y] = portrait.shadowOffset;
    style["--role-shadow"] = `${x}vw ${y}vh`;
  }
  return style;
}

export function StoryRoles({
  recommended,
  onChooseOther,
  value,
  onChange,
}: {
  recommended?: WorldCharacter;
  onChooseOther: () => void;
  value: string;
  onChange: (value: string) => void;
}) {
  const [failedPortrait, setFailedPortrait] = useState<string>();
  const choices = recommended ? [recommended] : [];
  const selected = choices.find((role) => role.id === value);
  return (
    <div className="role-stage">
      <section className="role-panel">
        <h1 className="story-title">Choose your character</h1>
        <RadioList
          label="Participation"
          value={selected ? "play" : OBSERVER}
          className="grid grid-cols-2"
          onValueChange={(next) =>
            onChange(
              next === OBSERVER ? OBSERVER : (choices[0]?.id ?? OBSERVER),
            )
          }
        >
          {!!choices.length && <RadioOption value="play" label="Play a role" />}
          <RadioOption value={OBSERVER} label="Just observe" />
        </RadioList>
        <div className="role-artboard">
          {choices.map((role) => {
            const portrait = role.rolePortrait;
            const affiliation = role.groups?.[0]?.replace(/[_-]/g, " ");
            return (
              <div
                className="role-layer"
                key={role.id}
                aria-hidden={role !== selected}
                data-visible={role === selected || undefined}
              >
                {portrait && portrait.url !== failedPortrait ? (
                  <img
                    className="role-illustration"
                    data-centered={portrait.center || undefined}
                    style={portraitStyle(portrait)}
                    src={portrait.url}
                    alt=""
                    onError={() => setFailedPortrait(portrait.url)}
                  />
                ) : (
                  <div className="role-portrait">
                    <Avatar
                      name={role.name}
                      src={role.avatarUrl}
                      decorative
                      size="lg"
                    />
                  </div>
                )}
                <div className="role-copy">
                  <h2>
                    {role.name}
                    <small>Player</small>
                  </h2>
                  <h3>{affiliation}</h3>
                  <p>{role.summary}</p>
                </div>
              </div>
            );
          })}
          <div
            className="role-layer"
            data-visible={!selected || undefined}
            aria-hidden={!!selected}
          >
            <div className="role-copy">
              <h2>Just observe</h2>
              <p>
                Take a front-row seat while the starting cast leads the story.
              </p>
            </div>
          </div>
        </div>
        <div className="role-choices">
          {recommended && <h3>Recommended role</h3>}
          <div role="group" aria-label="Recommended roles">
            {choices.map((role) => (
              <button
                key={role.id}
                type="button"
                className="role-face"
                aria-label={role.name}
                title={role.name}
                aria-pressed={role === selected}
                onClick={() => onChange(role.id)}
              >
                <Avatar
                  name={role.name}
                  src={role.avatarUrl}
                  size="sm"
                  decorative
                />
              </button>
            ))}
          </div>
          <button type="button" onClick={onChooseOther}>
            Choose another character
          </button>
        </div>
      </section>
    </div>
  );
}
