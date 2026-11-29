"use client";

import { parseAsString, useQueryStates } from "nuqs";
import { useCharacters } from "@/hooks/use-characters";
import { usePlaces } from "@/hooks/use-location";
import { useRecentEvents } from "@/hooks/use-timeline";
import { RECENT_KINDS, recentEventText } from "@/lib/timeline/recent";
import type { EntityRef } from "@/lib/state/entity-ref";
import { formatSimTime } from "@/lib/time/sim";
import { Button } from "@/ui/button";
import { ClampText } from "@/ui/clamp-text";
import { Note } from "@/ui/note";
import { timelineParsers, timelinePatch } from "../timeline/search-params";

const SHOWN = 3;

function useRecentActivity(id: string) {
  const { events, isLoading } = useRecentEvents(id, SHOWN, RECENT_KINDS);
  const { byId } = useCharacters();
  const places = usePlaces();
  const names = {
    characterName: (id: string) => byId.get(id)?.name ?? id,
    placeName: (id: string) => places?.byId.get(id)?.name ?? id,
  };
  return {
    isLoading,
    events: events.map((event) => ({
      seq: event.seq,
      simTime: event.simTime,
      ...recentEventText(event, names),
    })),
  };
}

/** Their last few events, the Timeline's own rows, and the way into it. */
export function CharacterRecentSection({ entity }: { entity: EntityRef }) {
  const { events, isLoading } = useRecentActivity(entity.id);
  const [, setParams] = useQueryStates({
    view: parseAsString,
    "tl.actors": timelineParsers["tl.actors"],
    "tl.watch": timelineParsers["tl.watch"],
  });
  if (isLoading) return <Note>Loading…</Note>;
  return (
    <div className="flex flex-col gap-2">
      {events.length === 0 ? (
        <Note>Nothing recorded yet.</Note>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {events.map((event) => (
            <li
              key={event.seq}
              className="flex min-w-0 gap-2.5 text-[0.8125rem]"
            >
              <time
                className="w-10 shrink-0 text-xs leading-5 text-ui-soft tabular-nums"
                dateTime={new Date(event.simTime).toISOString()}
              >
                {formatSimTime(event.simTime)}
              </time>
              <div className="flex min-w-0 flex-col">
                <span className="font-bold">{event.title}</span>
                {event.detail ? (
                  <ClampText
                    lines={2}
                    className="whitespace-pre-line text-ui-soft"
                  >
                    {event.detail}
                  </ClampText>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
      <Button
        tone="soft"
        size="sm"
        className="self-start"
        onClick={() => void setParams(timelinePatch([entity.id]))}
      >
        Open in Timeline
      </Button>
    </div>
  );
}

/** Folded: what they did last, and when. Shares the section's request. */
export function CharacterRecentSummary({ entity }: { entity: EntityRef }) {
  const { events } = useRecentActivity(entity.id);
  const latest = events[0];
  if (!latest) return null;
  return <>{`${latest.title} at ${formatSimTime(latest.simTime)}`}</>;
}
