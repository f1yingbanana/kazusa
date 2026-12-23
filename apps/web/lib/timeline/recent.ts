import type { JournalEvent, JournalKind } from "@kazusa/client";
import { formatSimTime } from "@/lib/time/sim";
import { KIND_KEY, KIND_LABEL, type TimelineKindKey } from "./chronicle";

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

export type RecentMessageKey =
  | `kinds.${TimelineKindKey}`
  | "recent.attention.ignored"
  | "recent.attention.deferred"
  | "recent.attention.stoppedFollowing"
  | "recent.attention.changed"
  | "recent.attention.quote"
  | "recent.attention.until"
  | "recent.attention.stoppedFollowingDetail"
  | "recent.noticed.someone"
  | "recent.noticed.arrive"
  | "recent.noticed.comes"
  | "recent.noticed.cross"
  | "recent.noticed.meet"
  | "recent.noticed.between"
  | "recent.noticed.at";

export interface RecentTextOptions {
  readonly t?: (
    key: RecentMessageKey,
    values?: Record<string, string | number>,
  ) => string;
  readonly formatTime?: (time: number) => string;
  readonly formatList?: (items: readonly string[]) => string;
}

const DEFAULT_KIND_BY_KEY = Object.fromEntries(
  (Object.keys(KIND_KEY) as JournalKind[]).map((kind) => [
    `kinds.${KIND_KEY[kind]}`,
    KIND_LABEL[kind],
  ]),
) as Record<`kinds.${TimelineKindKey}`, string>;

function defaultTranslate(
  key: RecentMessageKey,
  values?: Record<string, string | number>,
): string {
  switch (key) {
    case "recent.attention.ignored": {
      const count = Number(values?.count ?? 0);
      return count === 1 ? "Ignored a message" : `Ignored ${count} messages`;
    }
    case "recent.attention.deferred": {
      const count = Number(values?.count ?? 0);
      return count === 1 ? "Deferred a message" : `Deferred ${count} messages`;
    }
    case "recent.attention.stoppedFollowing":
      return "Stopped following a conversation";
    case "recent.attention.changed":
      return "Attention changed";
    case "recent.attention.quote":
      return `${values?.sender ?? ""}: “${values?.excerpt ?? ""}”`;
    case "recent.attention.until":
      return `Until ${values?.time ?? ""} · ${values?.description ?? ""}`;
    case "recent.attention.stoppedFollowingDetail":
      return "Stopped following the conversation.";
    case "recent.noticed.someone":
      return "someone";
    case "recent.noticed.arrive":
      return `Walked in on ${values?.people ?? ""}`;
    case "recent.noticed.comes":
      return `Saw ${values?.people ?? ""}`;
    case "recent.noticed.cross":
      return `Crossed paths with ${values?.people ?? ""}`;
    case "recent.noticed.meet":
      return `Passed ${values?.people ?? ""}`;
    case "recent.noticed.between":
      return `Between ${values?.place ?? ""} and ${values?.between ?? ""}`;
    case "recent.noticed.at":
      return `At ${values?.place ?? ""}`;
    default:
      return DEFAULT_KIND_BY_KEY[key];
  }
}

export function recentEventText(
  event: JournalEvent,
  names: RecentNames,
  options?: RecentTextOptions,
): { readonly title: string; readonly detail?: string } {
  const t = options?.t ?? defaultTranslate;
  const formatTime = options?.formatTime ?? formatSimTime;
  const formatList =
    options?.formatList ?? ((items: readonly string[]) => items.join(", "));

  switch (event.kind) {
    case "task.started":
    case "task.stopped":
      return {
        title: t(`kinds.${KIND_KEY[event.kind]}`),
        detail: event.payload.description,
      };
    case "task.delayed":
      return {
        title: t(`kinds.${KIND_KEY[event.kind]}`),
        detail: event.payload.reason,
      };
    case "attention.decided": {
      const { lines, outcome, tunedOut, activity } = event.payload;
      const count = lines.reduce((sum, line) => sum + (line.count ?? 1), 0);
      const title =
        lines.length && outcome
          ? t(
              outcome === "ignored"
                ? "recent.attention.ignored"
                : "recent.attention.deferred",
              { count },
            )
          : tunedOut
            ? t("recent.attention.stoppedFollowing")
            : t("recent.attention.changed");
      const detail = lines.map((line) =>
        t("recent.attention.quote", {
          sender: names.characterName(line.sender),
          excerpt: line.excerpt,
        }),
      );
      if (activity && outcome === "deferred")
        detail.push(
          t("recent.attention.until", {
            time: formatTime(activity.endAt),
            description: activity.description,
          }),
        );
      if (tunedOut && lines.length)
        detail.push(t("recent.attention.stoppedFollowingDetail"));
      return { title, detail: detail.join("\n") || undefined };
    }
    case "location.noticed": {
      const { subjects, placeId, moment, between } = event.payload;
      const people = subjects.length
        ? formatList(subjects.map(names.characterName))
        : t("recent.noticed.someone");
      return {
        title: t(`recent.noticed.${moment}`, { people }),
        detail: between
          ? t("recent.noticed.between", {
              place: names.placeName(placeId),
              between: names.placeName(between),
            })
          : t("recent.noticed.at", { place: names.placeName(placeId) }),
      };
    }
    default:
      return { title: t(`kinds.${KIND_KEY[event.kind]}`) };
  }
}
