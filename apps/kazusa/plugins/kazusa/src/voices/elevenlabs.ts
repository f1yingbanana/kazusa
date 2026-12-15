import type { VoiceOption } from "@kazusa/client";

/**
 * What Kazusa asks ElevenLabs itself, since speech providers share no API for
 * it: the models it speaks with now (OpenClaw's plugin lists a fixed few), one
 * voice by id, and its Voice Library, searched on ElevenLabs' side. People find
 * voices in the library on ElevenLabs' site (`LIBRARY_URL`), where previews are
 * free, and paste an id; speaking with a library voice adds it to the account
 * and uses no custom-voice slot.
 */
export const ELEVENLABS = "elevenlabs";
export const LIBRARY_URL = "https://elevenlabs.io/app/voice-library";

const API = "https://api.elevenlabs.io";
const TIMEOUT_MS = 8_000;
/** Search results a character's voice is picked from. */
const SEARCH_SIZE = 15;

export interface ElevenLabsModel {
  readonly id: string;
  readonly name: string;
  readonly languages: readonly string[];
}

/** A library voice, as ElevenLabs describes it. */
export interface LibraryVoice extends VoiceOption {
  readonly gender?: string;
  readonly age?: string;
  readonly accent?: string;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

async function get(path: string, key: string): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    headers: { "xi-api-key": key },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok)
    throw new Error(
      `ElevenLabs answered ${response.status}: ${(await response.text()).slice(0, 200)}`,
    );
  return await response.json();
}

/** The models that speak, as ElevenLabs lists them now. */
export async function elevenLabsModels(
  key: string,
): Promise<ElevenLabsModel[]> {
  const listed = await get("/v1/models", key);
  return (Array.isArray(listed) ? listed : [])
    .map(record)
    .filter((model) => model.can_do_text_to_speech === true)
    .map((model) => ({
      id: String(model.model_id),
      name: text(model.name) ?? String(model.model_id),
      languages: (Array.isArray(model.languages) ? model.languages : [])
        .map((language) => text(record(language).language_id))
        .filter((code): code is string => code !== undefined),
    }));
}

function libraryVoice(raw: unknown): LibraryVoice {
  const voice = record(raw);
  const labels = record(voice.labels);
  const description = [
    text(voice.descriptive),
    text(voice.use_case)?.replaceAll("_", " "),
    text(voice.description),
  ]
    .filter(Boolean)
    .join(". ");
  const language = text(voice.language) ?? text(labels.language);
  const gender = text(voice.gender) ?? text(labels.gender);
  const age = text(voice.age) ?? text(labels.age);
  const accent = text(voice.accent) ?? text(labels.accent);
  return {
    id: String(voice.voice_id),
    name: text(voice.name) ?? String(voice.voice_id),
    ...(language ? { language } : {}),
    ...(description ? { description: description.slice(0, 300) } : {}),
    ...(gender ? { gender } : {}),
    ...(age ? { age } : {}),
    ...(accent ? { accent } : {}),
  };
}

/**
 * The voice id in what someone pasted: the id itself, or a link with one, from
 * ElevenLabs' Voice Library or Fish Audio's (`fish.audio/m/<id>`).
 */
export function voiceIdIn(pasted: string): string | undefined {
  const trimmed = pasted.trim();
  const fromLink =
    /[?&]voiceId=([A-Za-z0-9]{20})\b/.exec(trimmed)?.[1] ??
    /fish\.audio\/(?:[\w-]+\/)*m\/([0-9a-f]{32})\b/.exec(trimmed)?.[1];
  if (fromLink) return fromLink;
  return /^(?:[A-Za-z0-9]{20}|[0-9a-f]{32})$/.test(trimmed)
    ? trimmed
    : undefined;
}

/**
 * One voice by id: the account's, else the library's. Only the library search
 * finds a library voice not yet used here.
 */
export async function elevenLabsVoice(
  key: string,
  id: string,
): Promise<LibraryVoice | undefined> {
  const own = await get(`/v1/voices/${encodeURIComponent(id)}`, key).catch(
    () => undefined,
  );
  if (own) return libraryVoice(own);
  const found = record(
    await get(
      `/v1/shared-voices?page_size=5&search=${encodeURIComponent(id)}`,
      key,
    ),
  ).voices;
  const voice = (Array.isArray(found) ? (found as unknown[]) : []).find(
    (one) => record(one).voice_id === id,
  );
  return voice ? libraryVoice(voice) : undefined;
}

/**
 * The library's most used voices that match `query` (words of the name or
 * description) in `language`: one page, so the library is never read whole.
 */
export async function searchElevenLabs(
  key: string,
  query: string,
  language?: string,
): Promise<LibraryVoice[]> {
  const params = new URLSearchParams({
    page_size: String(SEARCH_SIZE),
    sort: "cloned_by_count",
    ...(query.trim() ? { search: query.trim() } : {}),
    ...(language ? { language: language.split("-")[0] } : {}),
  });
  const found = record(await get(`/v1/shared-voices?${params}`, key)).voices;
  return (Array.isArray(found) ? found : []).map(libraryVoice);
}
