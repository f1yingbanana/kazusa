"use client";

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import type {
  GeneralSettings,
  GeneralSettingsSavePayload,
  WorldPictureKind,
} from "@kazusa/client";
import {
  GENERAL_KEY,
  fetchGeneral,
  removeWorldPicture,
  saveGeneral,
  uploadWorldPicture,
} from "@/lib/source/general/http";
import { chatsKey } from "@/lib/source/chats/cache";
import { useSources, WORLD_KEY } from "@/lib/source/provider";

/** The world's own settings, from its `package.json`. Only live. */
export function useGeneral() {
  const { resolved } = useSources();
  const { mutate: mutateAny } = useSWRConfig();
  const enabled = resolved.general === "live";

  const resource = useSWR<GeneralSettings, Error>(
    enabled ? ([GENERAL_KEY] as const) : null,
    () => fetchGeneral(),
    { revalidateOnFocus: false },
  );
  const { mutate } = resource;

  /** Throws if the server refuses, so the form stays as it is. */
  const save = useCallback(
    async (change: GeneralSettingsSavePayload): Promise<void> => {
      const saved = await saveGeneral(change);
      await mutate(saved, { revalidate: false });
      // The world's name and who the console is are in `/kazusa/world`; the
      // console's chat is another once it wears someone else.
      await Promise.all([mutateAny(WORLD_KEY), mutateAny(chatsKey())]);
    },
    [mutate, mutateAny],
  );

  /** The world's cover or display picture: a new one, or `null` for none. */
  const setPicture = useCallback(
    async (kind: WorldPictureKind, file: Blob | null): Promise<void> => {
      const saved = file
        ? await uploadWorldPicture(kind, file)
        : await removeWorldPicture(kind);
      await mutate(saved, { revalidate: false });
    },
    [mutate],
  );

  return {
    enabled,
    data: resource.data,
    error: resource.error,
    save,
    setPicture,
  };
}
