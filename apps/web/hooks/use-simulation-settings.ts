"use client";

import type {
  SimulationOverrides,
  SimulationSettings,
  SimulationSettingsResponse,
} from "@kazusa/client";
import { useCallback } from "react";
import useSWR from "swr";
import { useTranslations } from "use-intl";
import { useAccess } from "@/hooks/use-access";
import { useSources } from "@/lib/source/provider";
import {
  SIMULATION_SETTINGS_KEY,
  fetchSimulationSettings,
  saveSimulationSettings,
} from "@/lib/source/simulation/http";
import { toast } from "@/ui/toast";

/**
 * How the world's characters are simulated. `save` replaces its choices;
 * `setMain` changes one character among them.
 */
export function useSimulationSettings() {
  const t = useTranslations("hooks.simulation");
  const { resolved } = useSources();
  const { canManage } = useAccess();
  const enabled = canManage && resolved.simulation === "live";
  const { data, error, mutate } = useSWR<SimulationSettingsResponse, Error>(
    enabled ? SIMULATION_SETTINGS_KEY : null,
    fetchSimulationSettings,
    { revalidateOnFocus: false },
  );

  const write = useCallback(
    async (
      saved: () => Promise<SimulationSettingsResponse>,
      optimistic?: (data: SimulationSettingsResponse) => SimulationSettings,
    ): Promise<boolean> => {
      if (!canManage) return false;
      try {
        await mutate(saved(), {
          revalidate: false,
          ...(optimistic && data
            ? { optimisticData: { ...data, effective: optimistic(data) } }
            : {}),
        });
        return true;
      } catch (error) {
        toast.error(t("saveError"), {
          description: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
    },
    [canManage, data, mutate, t],
  );

  const save = useCallback(
    (overrides: SimulationOverrides) =>
      write(() => saveSimulationSettings(overrides)),
    [write],
  );

  const setMain = useCallback(
    (id: string, main: boolean) => {
      const marked = ({ effective }: SimulationSettingsResponse) => {
        const others = effective.mainCharacters.filter((one) => one !== id);
        return main ? [...others, id] : others;
      };
      return write(
        async () => {
          // Read again first: the other settings may have changed elsewhere.
          const now = await fetchSimulationSettings();
          return await saveSimulationSettings({
            ...now.overrides,
            mainCharacters: marked(now),
          });
        },
        (shown) => ({ ...shown.effective, mainCharacters: marked(shown) }),
      );
    },
    [write],
  );

  return { enabled, data, error, save, setMain };
}
