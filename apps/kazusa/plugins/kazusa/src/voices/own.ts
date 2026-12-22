import type { VoiceOption } from "@kazusa/client";
import { z } from "zod";

/** A server with OpenAI's speech API that a player added as a provider. */
export interface OwnServer {
  /** Its base URL, `/v1` and all. */
  readonly address: string;
  readonly key?: string;
}

const READ_MS = 4_000;

/** Kokoro-FastAPI and OpenRP list objects; Orpheus-FastAPI bare names. */
const VoiceSchema = z.union([
  z.string().transform((id) => ({ id, name: undefined, language: undefined })),
  z.object({
    id: z.string(),
    name: z.string().nullish(),
    language: z.string().nullish(),
  }),
]);

/**
 * The voices a server says `model` has. OpenAI's API has no list of them, so
 * this asks where the common servers put one; a server without it has none
 * here, and its voices are typed.
 */
export async function ownVoices(
  { address, key }: OwnServer,
  model: string,
): Promise<VoiceOption[]> {
  const response = await fetch(
    `${address}/audio/voices?model=${encodeURIComponent(model)}`,
    {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(READ_MS),
    },
  );
  if (!response.ok) return [];
  const body = (await response.json().catch(() => undefined)) as
    { voices?: unknown } | undefined;
  return (Array.isArray(body?.voices) ? body.voices : []).flatMap((row) => {
    const voice = VoiceSchema.safeParse(row).data;
    if (!voice?.id) return [];
    const { id, name, language } = voice;
    return [{ id, name: name || id, ...(language ? { language } : {}) }];
  });
}
