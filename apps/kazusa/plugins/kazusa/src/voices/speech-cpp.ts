import type { VoiceOption } from "@kazusa/client";
import { normalizeProviderAddress } from "../providers/http.ts";

/**
 * Speech.cpp's `speech serve`, a voice provider someone runs like Ollama:
 * Kazusa never starts it. One server holds one synthesis model at a time and
 * loads another it has fetched on request (`POST /speech/load`), so one address
 * offers every model fetched there. Fetching one is its owner's job (`speech
 * pull`), never Kazusa's. It speaks OpenAI's speech API at `/v1`, and says more
 * of the model it holds: languages, voices, the options it takes and whether it
 * takes a recording, which it is given at `POST /speech/voices` and forgets
 * when it stops or loads another model.
 */

/** A synthesis model of the server's catalog that it has fetched. */
export interface CatalogModel {
  /** Its catalog name, as `speech serve` and `/speech/load` take it. */
  readonly name: string;
  readonly languages: readonly string[];
  /** It takes a recording as a voice. */
  readonly clone: boolean;
}

/** The synthesis model the server holds now. */
export interface HeldModel {
  /** Its catalog name, when it came from the catalog. */
  readonly name: string;
  /** The id `/v1/audio/speech` takes. */
  readonly id: string;
  readonly languages: readonly string[];
  readonly voices: readonly VoiceOption[];
  readonly clone: boolean;
  /** The request options it takes. */
  readonly options: readonly string[];
}

export interface SpeechCppReading {
  readonly models: readonly CatalogModel[];
  readonly held?: HeldModel;
}

const READ_MS = 4_000;
/** A large model takes a while to load. */
const LOAD_MS = 5 * 60_000;
const UPLOAD_MS = 60_000;

/** `127.0.0.1:8090`, `http://127.0.0.1:8090/v1/` → `http://127.0.0.1:8090`. */
export const normalizeAddress = (raw: string): string =>
  normalizeProviderAddress(raw).replace(/\/v1$/, "");

const headers = (key: string | undefined): Record<string, string> =>
  key ? { Authorization: `Bearer ${key}` } : {};

async function getJson(url: string, key?: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: headers(key),
    signal: AbortSignal.timeout(READ_MS),
  });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return await response.json();
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

function voiceList(value: unknown): VoiceOption[] {
  return (Array.isArray(value) ? value : []).flatMap((voice): VoiceOption[] => {
    const { name, language, description } = record(voice);
    // `none` is speaking without a voice, not a voice.
    if (typeof name !== "string" || !name || name === "none") return [];
    return [
      {
        id: name,
        name,
        ...(typeof language === "string" && language ? { language } : {}),
        ...(typeof description === "string" && description
          ? { description }
          : {}),
      },
    ];
  });
}

/** What speech.cpp says of a model: a held model's `model`, or a `speech`. */
function heldModel(name: string, id: string, info: unknown): HeldModel {
  const model = record(info);
  return {
    name,
    id,
    languages: strings(model.languages),
    voices: voiceList(model.voices),
    clone: model.voice_recordings === true,
    options: (Array.isArray(model.options) ? model.options : []).map((option) =>
      String(record(option).name),
    ),
  };
}

function catalogModels(catalog: unknown): CatalogModel[] {
  const models = record(catalog).models;
  return (Array.isArray(models) ? models : [])
    .map(record)
    .filter(
      (model) =>
        model.task === "synthesis" &&
        Array.isArray(model.files) &&
        model.files.some((file) => record(file).fetched === true),
    )
    .map((model) => ({
      name: String(model.name),
      languages: strings(model.languages),
      clone: model.voice_files === true,
    }));
}

/**
 * The server's catalog and the model it holds; throws when nothing answers. A
 * server that keeps its catalog to itself offers only what it holds.
 */
export async function readSpeechCpp(
  address: string,
  key?: string,
): Promise<SpeechCppReading> {
  const own = await getJson(`${address}/speech/models`, key).catch(
    () => undefined,
  );
  if (own) {
    const held = record(record(record(own).synthesis).held);
    const info = record(held.model);
    return {
      models: catalogModels(record(own).catalog),
      ...(typeof held.name === "string" && typeof info.name === "string"
        ? { held: heldModel(held.name, info.name, info) }
        : {}),
    };
  }
  const listed = record(await getJson(`${address}/v1/models`, key));
  const entry = (Array.isArray(listed.data) ? listed.data : [])
    .map(record)
    .find((one) => record(one.speech).task === "synthesis");
  if (!entry) return { models: [] };
  const id = String(entry.id);
  const held = heldModel(id, id, entry.speech);
  return {
    models: [{ name: id, languages: held.languages, clone: held.clone }],
    held,
  };
}

/** Has the server load `name`, one of the models it has fetched. */
export async function loadModel(
  address: string,
  name: string,
  key?: string,
): Promise<void> {
  const response = await fetch(`${address}/speech/load`, {
    method: "POST",
    headers: { ...headers(key), "Content-Type": "application/json" },
    body: JSON.stringify({ model: name }),
    signal: AbortSignal.timeout(LOAD_MS),
  });
  if (!response.ok || !response.body)
    throw new Error(
      `speech.cpp couldn't load ${name} (${response.status}): ${(await response.text()).slice(0, 300)}`,
    );
  // Server-sent events: fetch and load progress, then `loaded` or `error`.
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (
      let end = buffer.indexOf("\n\n");
      end >= 0;
      end = buffer.indexOf("\n\n")
    ) {
      const data = buffer
        .slice(0, end)
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n");
      buffer = buffer.slice(end + 2);
      if (!data) continue;
      const event = record(JSON.parse(data));
      if (event.type === "loaded") return;
      if (event.type === "error")
        throw new Error(
          `speech.cpp couldn't load ${name}: ${JSON.stringify(event.error)}`,
        );
    }
  }
  throw new Error(`speech.cpp stopped loading ${name} before it finished.`);
}

/** Gives the held model a recording as voice `name`, until it stops. */
export async function addVoice(
  address: string,
  name: string,
  wav: Buffer,
  key?: string,
): Promise<void> {
  const form = new FormData();
  form.set("task", "synthesis");
  form.set("name", name);
  form.set(
    "file",
    new Blob([new Uint8Array(wav)], { type: "audio/wav" }),
    `${name}.wav`,
  );
  const response = await fetch(`${address}/speech/voices`, {
    method: "POST",
    headers: headers(key),
    body: form,
    signal: AbortSignal.timeout(UPLOAD_MS),
  });
  if (response.ok) return;
  const body = await response.text();
  // A name holds one recording (Kazusa's carry its version), so it's given.
  if (response.status === 400 && body.includes("is already a voice")) return;
  throw new Error(
    `speech.cpp refused the recording (${response.status}): ${body.slice(0, 300)}`,
  );
}

/** Of `wanted`, only the options the model says it takes. */
export function takenOptions(
  model: Pick<HeldModel, "options">,
  wanted: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(wanted).filter(
      ([name, value]) => value !== undefined && model.options.includes(name),
    ),
  );
}
