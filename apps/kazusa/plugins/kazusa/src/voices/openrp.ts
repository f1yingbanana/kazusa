import type { VoiceOption } from "@kazusa/client";
import { LIBRARY_URL, type ElevenLabsModel } from "./elevenlabs.ts";

/**
 * OpenRP's speech models, spoken through its OpenClaw plugin's speech provider.
 * Kazusa reads OpenRP's listing for their names and which clone, and knows
 * where the voices of each model's maker are found.
 */
export const OPENRP = "openrp";

const API = "https://openrp.ai/api/v1";
const TIMEOUT_MS = 8_000;

/** Where a model maker's voices are found and heard for free, by id prefix. */
const LIBRARIES: Readonly<Record<string, string>> = {
  elevenlabs: LIBRARY_URL,
  "fish-audio": "https://fish.audio/discovery/",
};

export const libraryOf = (model: string): string | undefined =>
  LIBRARIES[model.split("/")[0] ?? ""];

/** A speech model as its provider lists it now. */
export interface ListedSpeechModel extends ElevenLabsModel {
  /** It clones a voice from a recording sent with each line. */
  readonly clone?: boolean;
}

/**
 * The models in OpenRP's listing that put out audio, with their names; those
 * that also take audio in clone a voice from it.
 */
export async function openRpSpeechModels(): Promise<ListedSpeechModel[]> {
  const response = await fetch(`${API}/models`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`OpenRP answered ${response.status}`);
  const { data } = (await response.json()) as { data?: unknown };
  return (Array.isArray(data) ? data : []).flatMap((row: unknown) => {
    const { id, name, architecture } = (row ?? {}) as {
      id?: unknown;
      name?: unknown;
      architecture?: {
        input_modalities?: unknown;
        output_modalities?: unknown;
      };
    };
    const inputs = architecture?.input_modalities;
    const outputs = architecture?.output_modalities;
    if (
      typeof id !== "string" ||
      !Array.isArray(outputs) ||
      !outputs.includes("audio")
    )
      return [];
    return [
      {
        id,
        name: typeof name === "string" ? name : id,
        languages: [],
        clone: Array.isArray(inputs) && inputs.includes("audio"),
      },
    ];
  });
}

/**
 * One of `model`'s voices by id, named, where OpenRP finds it (ElevenLabs'
 * account or library); undefined where it doesn't, as for Fish Audio's.
 */
export async function openRpVoice(
  model: string,
  id: string,
): Promise<VoiceOption | undefined> {
  const response = await fetch(
    `${API}/audio/voices/${encodeURIComponent(id)}?model=${encodeURIComponent(model)}`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!response.ok) return undefined;
  const { name } = (await response.json()) as { name?: unknown };
  return { id, name: typeof name === "string" ? name : id };
}
