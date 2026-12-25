"use client";

import type { CharacterPastResponse } from "@kazusa/client";
import { HistoryIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { fetchCharacterPast } from "@/lib/source/characters/http";
import { Callout } from "@/ui/settings";

const READING_MS = 500;

/**
 * Warns before a new character takes an id someone had: others' memories and
 * old chats go by it. `mayTake` is false the first time, which shows `warning`,
 * and true once it has been seen.
 */
export function useIdPast(id: string): {
  warning: ReactNode;
  mayTake: () => Promise<boolean>;
} {
  const t = useTranslations("characters.idPast");
  const [seen, setSeen] = useState<
    CharacterPastResponse & { id: string; at: number }
  >();
  const past = seen?.id === id ? seen : undefined;
  return {
    warning: past ? (
      <Callout
        icon={<HistoryIcon />}
        title={past.name ? t("named", { name: past.name }) : t("unnamed")}
      >
        {t("body")}
      </Callout>
    ) : null,
    async mayTake() {
      // The second tap of a double tap hasn't read it.
      if (past) return Date.now() - past.at > READING_MS;
      const found = await fetchCharacterPast(id);
      if (found.used) setSeen({ ...found, id, at: Date.now() });
      return !found.used;
    },
  };
}
