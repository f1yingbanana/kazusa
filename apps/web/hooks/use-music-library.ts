"use client";

import type { MusicEditPayload, MusicLibraryResponse } from "@kazusa/client";
import useSWR, { useSWRConfig } from "swr";
import { useAccess } from "@/hooks/use-access";
import {
  editMusic,
  fetchMusicLibrary,
  MUSIC_KEY,
  MUSIC_LIBRARY_KEY,
  uploadTrack,
} from "@/lib/source/music/http";
import { useSources } from "@/lib/source/provider";
import { toast } from "@/ui/toast";

/**
 * The world's music as its owner changes it: on or off, each mood's description
 * and tracks. Every change is saved as it is made; one that fails says so and
 * resolves false.
 */
export function useMusicLibrary() {
  const { resolved } = useSources();
  const { canManage } = useAccess();
  const enabled = canManage && resolved.models === "live";
  const { data, error, mutate } = useSWR<MusicLibraryResponse, Error>(
    enabled ? ([MUSIC_LIBRARY_KEY] as const) : null,
    () => fetchMusicLibrary(),
    { revalidateOnFocus: false },
  );
  const { mutate: refresh } = useSWRConfig();

  const save = async (
    change: Promise<MusicLibraryResponse>,
    shown?: Partial<MusicLibraryResponse>,
  ): Promise<boolean> => {
    try {
      await mutate(change, {
        revalidate: false,
        ...(data && shown ? { optimisticData: { ...data, ...shown } } : {}),
      });
      await refresh([MUSIC_KEY]);
      return true;
    } catch (failure) {
      toast.error("Couldn't change the music", {
        description:
          failure instanceof Error ? failure.message : String(failure),
      });
      return false;
    }
  };

  return {
    enabled,
    data,
    error,
    set: (settings: { readonly on?: boolean; readonly visitors?: boolean }) =>
      save(editMusic({ action: "settings", ...settings }), settings),
    edit: (change: MusicEditPayload) => save(editMusic(change)),
    upload: (mood: string, track: string, file: File) =>
      save(uploadTrack(mood, track, file)),
  };
}
