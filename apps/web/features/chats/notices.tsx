"use client";

import type { RunFailure } from "@kazusa/client";
import { CircleAlertIcon, XIcon } from "lucide-react";
import { parseAsString, useQueryStates } from "nuqs";
import { useShallow } from "zustand/react/shallow";
import { useCharacters } from "@/hooks/use-characters";
import { firstName } from "@/lib/format";
import { useLiveStore } from "@/lib/live/state";
import type { Chat } from "@/lib/source/chats/types";
import { dismissFailures, useUiStore } from "@/lib/state/ui-store";
import { Button, IconButton } from "@/ui/button";
import { cx } from "@/ui/cx";
import { EmptySeats } from "@/ui/empty-seats";
import { useFailureText } from "../shell/status/failure-text";
import { AddPeople, aloneCopy } from "./chat-controls";

const keyOf = (id: string, error: string): string => `${id}\n${error}`;

/**
 * Why nobody is answering, for as long as that stays true, until it's closed.
 * `onScene` draws it on a scene's scrim instead of the page. The console isn't
 * a character with a status, so its chat hands in its failure (`own`): who it
 * speaks as, and why its latest run failed.
 */
export function ChatFailure({
  members,
  own,
  onScene = false,
}: {
  members: readonly string[];
  own?: { readonly id: string; readonly failure?: RunFailure };
  onScene?: boolean;
}) {
  const closed = useUiStore((state) => state.dismissedFailures);
  const { byId } = useCharacters();
  const [, setParams] = useQueryStates({
    view: parseAsString,
    "settings.tab": parseAsString,
  });
  const statusFailures = useLiveStore(
    useShallow(
      (state) =>
        new Map(
          (own ? [] : members).flatMap((id) => {
            const status = state.statuses.get(id);
            return status?.failure && status.brain !== "thinking"
              ? [[id, status.failure] as const]
              : [];
          }),
        ),
    ),
  );
  const failing = (
    own
      ? own.failure
        ? [[own.id, own.failure] as const]
        : []
      : [...statusFailures]
  ).filter(([id, failure]) => !closed.has(keyOf(id, failure.error)));
  const describe = useFailureText({ linked: true });
  const first = failing[0];
  if (!first) return null;
  const { text, settings } = describe(first[1]);
  const name = firstName(byId.get(first[0])?.name ?? first[0]);
  const title =
    failing.length > 1
      ? `${failing.length} people here couldn't respond`
      : `${name} couldn't respond`;

  // Title and close share the top row; the reason wraps under the title in
  // full, since a phone has no room to put it beside it.
  return (
    <div
      role="status"
      className={cx(
        "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-[1.125rem] py-1.5 ps-3.5 pe-1.5 text-[0.8125rem] leading-[1.45] motion-safe:animate-ui-enter",
        onScene
          ? "bg-ui-surface/88 inset-ring inset-ring-ui-danger/40"
          : "mx-auto mb-2 w-[calc(100%-2rem)] max-w-3xl bg-ui-surface inset-ring inset-ring-ui-danger/40",
      )}
    >
      <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-ui-danger" />
      <span className="min-w-0 font-bold text-pretty text-ui-danger">
        {title}
      </span>
      <IconButton
        label="Dismiss"
        size="sm"
        onClick={() =>
          dismissFailures(
            failing.map(([id, failure]) => keyOf(id, failure.error)),
          )
        }
      >
        <XIcon aria-hidden />
      </IconButton>
      <p className="col-start-2 col-end-4 pe-2 pb-1 text-pretty text-ui-soft">
        {text}
        {settings ? (
          <>
            {" "}
            <Button
              tone="link"
              size="sm"
              className="inline h-auto p-0 align-baseline"
              onClick={() =>
                void setParams({ view: "settings", "settings.tab": "models" })
              }
            >
              Open Models
            </Button>
          </>
        ) : null}
      </p>
    </div>
  );
}

/**
 * Nobody else in a group or a talk you're in: said once, at the end of the
 * conversation, with the way to bring someone in.
 */
export function ChatAlone({
  chat,
  canAdd,
  placeName,
  onScene = false,
}: {
  chat: Chat;
  canAdd: boolean;
  placeName?: string;
  onScene?: boolean;
}) {
  const copy = aloneCopy(chat, canAdd);
  return (
    <aside
      aria-label="No one else here"
      className={cx(
        "motion-safe:animate-ui-enter",
        onScene
          ? "rounded-[1.125rem] bg-ui-surface/88"
          : "mx-auto mt-2 w-full max-w-md rounded-[1.25rem] bg-ui-tint/60",
      )}
    >
      <EmptySeats
        slim
        title={copy.title}
        action={
          canAdd ? <AddPeople chat={chat} placeName={placeName} /> : undefined
        }
      >
        {copy.body}
      </EmptySeats>
    </aside>
  );
}

/** A talk you're watching that everyone has left. */
export function EmptyRoom({ slim = false }: { slim?: boolean }) {
  return (
    <aside
      aria-label="No one here"
      className={slim ? "rounded-[1.125rem] bg-ui-surface/88" : "m-auto"}
    >
      <EmptySeats slim={slim} title="The room is empty">
        Everyone has left. Wait for someone to wander in.
      </EmptySeats>
    </aside>
  );
}
