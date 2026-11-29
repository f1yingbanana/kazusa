import type { JournalEvent, JournalKind } from "@kazusa/client";
import { formatSimTime } from "@/lib/time/sim";
import { KIND_LABEL } from "./chronicle";

export const RECENT_KINDS: readonly JournalKind[] = [
  "task.started",
  "task.delayed",
  "chat.created",
  "chat.renamed",
  "chat.members_changed",
  "location.noticed",
  "attention.decided",
];

interface RecentNames {
  readonly characterName: (id: string) => string;
  readonly placeName: (id: string) => string;
}

export function recentEventText(
  event: JournalEvent,
  names: RecentNames,
): { readonly title: string; readonly detail?: string } {
  switch (event.kind) {
    case "task.started":
    case "task.stopped":
      return {
        title: KIND_LABEL[event.kind],
        detail: event.payload.description,
      };
    case "task.delayed":
      return { title: KIND_LABEL[event.kind], detail: event.payload.reason };
    case "attention.decided": {
      const { lines, outcome, tunedOut, activity } = event.payload;
      const count = lines.reduce((sum, line) => sum + (line.count ?? 1), 0);
      const messages = count === 1 ? "a message" : `${count} messages`;
      const title =
        lines.length && outcome
          ? `${outcome === "ignored" ? "Ignored" : "Deferred"} ${messages}`
          : tunedOut
            ? "Stopped following a conversation"
            : "Attention changed";
      const detail = lines.map(
        (line) => `${names.characterName(line.sender)}: “${line.excerpt}”`,
      );
      if (activity && outcome === "deferred")
        detail.push(
          `Until ${formatSimTime(activity.endAt)} · ${activity.description}`,
        );
      if (tunedOut && lines.length)
        detail.push("Stopped following the conversation.");
      return { title, detail: detail.join("\n") || undefined };
    }
    case "location.noticed": {
      const { subjects, placeId, moment, between } = event.payload;
      const people = subjects.map(names.characterName).join(", ") || "someone";
      const lead = {
        arrive: "Walked in on",
        comes: "Saw",
        cross: "Crossed paths with",
        meet: "Passed",
      }[moment];
      return {
        title: `${lead} ${people}`,
        detail: between
          ? `Between ${names.placeName(placeId)} and ${names.placeName(between)}`
          : `At ${names.placeName(placeId)}`,
      };
    }
    default:
      return { title: KIND_LABEL[event.kind] };
  }
}
