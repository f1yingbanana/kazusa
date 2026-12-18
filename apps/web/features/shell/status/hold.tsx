"use client";

import type { ClockHold } from "@kazusa/client";
import { ChevronUpIcon, CirclePauseIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useClockAnchor } from "@/hooks/use-clock";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useProviderLabel, useProvidersLoaded } from "@/hooks/use-providers";
import { Button } from "@/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverText,
  PopoverTitle,
  PopoverTrigger,
} from "@/ui/popover";
import { toast } from "@/ui/toast";
import { useOpenSettings } from "../../settings/search-params";
import { STATUS_DANGER } from "./look";

/** Why the world paused itself, while it stays paused for that. */
export function useHold(): ClockHold | undefined {
  const anchor = useClockAnchor();
  return anchor && anchor.clock.speed === 0 ? anchor.clock.hold : undefined;
}

/** The line that says what stopped, with the provider's own name. */
export function useHoldTitle(hold: ClockHold | undefined): string {
  const label = useProviderLabel()(hold?.provider ?? "");
  if (!hold) return "";
  return hold.problem === "credit"
    ? `${label} is out of credit`
    : `${label} rejected its key`;
}

const WHAT_TO_DO: Record<ClockHold["problem"], string> = {
  credit:
    "Time stopped so characters don't fail their turns. Add credit or raise the key's limit, then resume time.",
  key: "Time stopped so characters don't fail their turns. Check the key under Models, then resume time.",
};

/** What happened and where it's fixed: the popover's and the phone's. */
export function HoldNotice({
  hold,
  onOpen,
}: {
  hold: ClockHold;
  onOpen?: () => void;
}) {
  const openSettings = useOpenSettings();
  return (
    <>
      <PopoverText>{WHAT_TO_DO[hold.problem]}</PopoverText>
      <Button
        tone="soft"
        size="sm"
        className="self-end"
        onClick={() => {
          onOpen?.();
          openSettings("models");
        }}
      >
        Open Models
      </Button>
    </>
  );
}

/** The pause whose notice the owner closed, kept across reloads. */
const useDismissedHold = create<{
  readonly at: number | null;
  readonly dismiss: (at: number) => void;
}>()(
  persist((set) => ({ at: null, dismiss: (at) => set({ at }) }), {
    name: "kazusa:dismissed-hold",
  }),
);

/**
 * The moment the world pauses itself, a notice that stays until it's dismissed
 * or time runs again: the owner may be looking anywhere.
 */
function useHoldToast(hold: ClockHold | undefined, title: string) {
  const desktop = useMediaQuery("(min-width: 768px)");
  // Raised once, so only when the provider's own name is there to put in it.
  const named = useProvidersLoaded();
  const openSettings = useOpenSettings();
  const openRef = useRef(() => openSettings("models"));
  openRef.current = () => openSettings("models");
  const shown = useRef<string | null>(null);
  const dismissed = useDismissedHold((state) => state.at);
  const dismiss = useDismissedHold((state) => state.dismiss);

  useEffect(() => {
    const id = hold ? `hold:${hold.at}` : null;
    if (shown.current && shown.current !== id) {
      toast.dismiss(shown.current);
      shown.current = null;
    }
    if (
      !hold ||
      !id ||
      !desktop ||
      !named ||
      dismissed === hold.at ||
      shown.current === id
    )
      return;
    shown.current = id;
    const at = hold.at;
    toast.error(title, {
      id,
      description: WHAT_TO_DO[hold.problem],
      duration: Infinity,
      action: {
        label: "Open Models",
        onAction: () => {
          dismiss(at);
          openRef.current();
        },
      },
      onDismiss: () => dismiss(at),
    });
  }, [hold, title, desktop, named, dismissed, dismiss]);
}

/**
 * The world paused itself because a provider stopped serving it: the cause of
 * the failed turns beside it, for the owner, until time runs again.
 */
export function HoldItem() {
  const hold = useHold();
  const title = useHoldTitle(hold);
  const [open, setOpen] = useState(false);
  useHoldToast(hold, title);
  if (!hold) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={STATUS_DANGER}>
        <CirclePauseIcon aria-hidden />
        {hold.problem === "credit" ? "Out of credit" : "Key rejected"}
        <ChevronUpIcon aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-[min(22rem,calc(100vw-2rem))]"
      >
        <PopoverTitle>{title}</PopoverTitle>
        <HoldNotice hold={hold} onOpen={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
