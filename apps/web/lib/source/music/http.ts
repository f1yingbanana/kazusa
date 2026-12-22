import {
  MusicLibraryResponseSchema,
  MusicMisreadResponseSchema,
  MusicMoodResponseSchema,
  MusicResponseSchema,
  type MusicEditPayload,
  type MusicLibraryResponse,
  type MusicResponse,
} from "@kazusa/client";
import { buildUrl, request } from "../http";

export const MUSIC_KEY = "kazusa/music";

export async function fetchMusic(): Promise<MusicResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/music"));
  return MusicResponseSchema.parse(data);
}

/** How likely each mood is for a talk as it stood at a line; empty, unknown. */
export async function fetchMood(
  message: string,
): Promise<Readonly<Record<string, number>>> {
  const data = await request<unknown>(
    buildUrl("/kazusa/music/mood", { message }),
  );
  return MusicMoodResponseSchema.parse(data).moods;
}

/** What a line sounds like with its talk left out, when that is clear. */
export async function fetchMisread(
  message: string,
): Promise<string | undefined> {
  const data = await request<unknown>(
    buildUrl("/kazusa/music/misread", { message }),
  );
  return MusicMisreadResponseSchema.parse(data).misread;
}

export const MUSIC_LIBRARY_KEY = "kazusa/music/library";

export async function fetchMusicLibrary(): Promise<MusicLibraryResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/music/library"));
  return MusicLibraryResponseSchema.parse(data);
}

export async function editMusic(
  payload: MusicEditPayload,
): Promise<MusicLibraryResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/music/edit"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return MusicLibraryResponseSchema.parse(data);
}

export async function uploadTrack(
  mood: string,
  track: string,
  file: File,
): Promise<MusicLibraryResponse> {
  const data = await request<unknown>(
    buildUrl("/kazusa/music/upload", { mood, track }),
    {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    },
  );
  return MusicLibraryResponseSchema.parse(data);
}
