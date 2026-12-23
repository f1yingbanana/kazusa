"use client";

import { useTranslations } from "use-intl";

/** What an empty Favorites filter says before anyone is favorited, everywhere. */
export const NO_FAVORITES =
  "Favorite someone from the More menu on their panel to follow them here.";

/** Translated empty-favorites message, shared across features. */
export function useNoFavorites(): string {
  const t = useTranslations("characters.favorites");
  return t("empty");
}
