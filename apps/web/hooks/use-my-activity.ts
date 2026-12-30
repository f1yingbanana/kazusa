"use client";

import type { PlayedActivityPayload } from "@kazusa/client";
import { useCallback } from "react";
import { useCharacterStatus } from "@/hooks/use-characters";
import { usePlay } from "@/hooks/use-play";
import { updateStatuses } from "@/lib/live/state";
import { setActivity } from "@/lib/source/player/http";
import { useSources } from "@/lib/source/provider";

/**
 * What the character you play is doing, the kinds this world has, and `change`
 * to say so (`null`: nothing). `change` is absent while watching or without the
 * permission.
 */
export function useMyActivity() {
  const { resolved, world } = useSources();
  const { player, canAct } = usePlay();
  const status = useCharacterStatus(canAct ? player.id : undefined);
  const change = useCallback(
    async (activity: PlayedActivityPayload["activity"]) => {
      const { status: next } = await setActivity(activity);
      // SSE brings the same status; don't wait for it.
      updateStatuses([[player.id, next]]);
    },
    [player.id],
  );
  return {
    activity: status?.task,
    kinds: world?.activities ?? [],
    change: canAct && resolved.status === "live" ? change : undefined,
  };
}
