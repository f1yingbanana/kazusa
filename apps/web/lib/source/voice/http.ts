import {
  MODEL_OFF,
  VoiceCastResponseSchema,
  VoiceSettingsSchema,
  VoiceModelsResponseSchema,
  VoiceResponseSchema,
  type VoiceDescribePayload,
  type VoiceModelsResponse,
  type VoiceResponse,
  type VoiceSettings,
  type VoiceSettingsPayload,
  type VoiceSpeakPayload,
} from "@kazusa/client";
import { buildUrl, KazusaApiError, postJson, request } from "../http";

export const VOICE_MODELS_KEY = "kazusa/models/voice";
export const VOICE_KEY = "kazusa/voice";
export const VOICE_CAST_KEY = "kazusa/voice/cast";
export const VOICE_SETTINGS_KEY = "kazusa/voice/settings";

/** Who this viewer can hear, and whether new lines are heard unasked. */
export interface VoiceCast {
  readonly ids: ReadonlySet<string>;
  readonly auto: boolean;
}

export async function fetchVoiceCast(): Promise<VoiceCast> {
  const data = await request<unknown>(buildUrl("/kazusa/voice/cast"));
  const { ids, auto } = VoiceCastResponseSchema.parse(data);
  return { ids: new Set(ids), auto };
}

export async function fetchVoiceModels(): Promise<VoiceModelsResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/models/voice"));
  return VoiceModelsResponseSchema.parse(data);
}

/** `MODEL_OFF` turns voices off. */
export async function selectVoiceModel(
  ref: string | null,
): Promise<VoiceModelsResponse> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/models/voice/select"),
    { ref: ref ?? MODEL_OFF },
  );
  return VoiceModelsResponseSchema.parse(data);
}

export async function fetchVoiceSettings(): Promise<VoiceSettings> {
  const data = await request<unknown>(buildUrl("/kazusa/voice/settings"));
  return VoiceSettingsSchema.parse(data);
}

export async function saveVoiceSettings(
  patch: VoiceSettingsPayload,
): Promise<VoiceSettings> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/voice/settings/save"),
    patch,
  );
  return VoiceSettingsSchema.parse(data);
}

/** A change to one character's voice, answered with their voice after it. */
const change = async (path: string, body: unknown): Promise<VoiceResponse> =>
  VoiceResponseSchema.parse(
    await postJson<unknown>(buildUrl(`/kazusa/voice/${path}`), body),
  );

export const pickVoice = (id: string, voice: string) =>
  change("pick", { id, voice });

export const describeVoice = (payload: VoiceDescribePayload) =>
  change("describe", payload);

export const saveVoiceStyle = (id: string, style: string) =>
  change("style", { id, style });

/** Removes one of their voices: where a pick is kept, or `RECORDING`. */
export const deleteVoice = (id: string, remove: string) =>
  change("delete", { id, remove });

export async function fetchVoice(id: string): Promise<VoiceResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/voice", { id }));
  return VoiceResponseSchema.parse(data);
}

/** `file`, the name it was uploaded as, is shown with it. */
export async function recordVoice(
  id: string,
  wav: Blob,
  file?: string,
): Promise<VoiceResponse> {
  const data = await request<unknown>(
    buildUrl("/kazusa/voice/record", { id, ...(file ? { file } : {}) }),
    {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wav,
    },
  );
  return VoiceResponseSchema.parse(data);
}

/** Their recording, to hear it. */
export async function fetchRecording(
  id: string,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(buildUrl("/kazusa/voice/recording", { id }), {
    signal,
  });
  if (!response.ok)
    throw new KazusaApiError(
      `No recording (${response.status}).`,
      response.status,
    );
  return await response.blob();
}

/** A line's audio, or nothing when it isn't spoken. */
export async function speakLine(
  payload: VoiceSpeakPayload,
  signal?: AbortSignal,
): Promise<Blob | undefined> {
  let response: Response;
  try {
    response = await fetch(buildUrl("/kazusa/voice/speak"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) return undefined;
    throw error;
  }
  if (response.status === 204) return undefined;
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new KazusaApiError(
      body.error ?? `Couldn't speak the line (${response.status}).`,
      response.status,
    );
  }
  return await response.blob();
}
