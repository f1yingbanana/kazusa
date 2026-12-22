import {
  ensureAuthProfileStore,
  upsertAuthProfileWithLock,
} from "openclaw/plugin-sdk/provider-auth";
import {
  CUSTOM_PROVIDER_IDS,
  CustomModelSchema,
  customModel,
  type CustomModel,
  type CustomModelsResponse,
} from "@kazusa/client";
import { z } from "zod";
import { profileIdFor } from "./keys.ts";

/**
 * OpenAI-compatible providers a player added: each one's name, address and
 * models, as JSON on its key's auth profile. Saved and forgotten with the key,
 * kept by this machine rather than a world's saves, and never in
 * `openclaw.json`, where a change reloads every plugin. The
 * `kazusa-custom-providers` plugin gives OpenClaw their chat models; memory
 * search and decisions are read from here.
 */
const DetailsSchema = z.object({
  label: z.string(),
  address: z.string(),
  models: z.array(CustomModelSchema),
});
type Details = z.infer<typeof DetailsSchema>;

export interface CustomProvider extends Details {
  readonly id: string;
}

export interface CustomProviders {
  readonly list: () => readonly CustomProvider[];
  readonly save: (provider: CustomProvider, key: string) => Promise<void>;
}

/** The profile field the details are in; both plugins name it. */
const FIELD = "kazusa";

export const customProviders: CustomProviders = {
  list: () => {
    const { profiles } = ensureAuthProfileStore();
    return CUSTOM_PROVIDER_IDS.flatMap((id) => {
      const credential = profiles[profileIdFor(id)];
      if (credential?.type !== "api_key") return [];
      const saved = credential.metadata?.[FIELD];
      return saved ? [{ id, ...DetailsSchema.parse(JSON.parse(saved)) }] : [];
    });
  },
  save: async ({ id, label, address, models }, key) => {
    const details: Details = { label, address, models };
    const saved = await upsertAuthProfileWithLock({
      profileId: profileIdFor(id),
      credential: {
        type: "api_key",
        provider: id,
        key,
        metadata: { [FIELD]: JSON.stringify(details) },
      },
    });
    if (!saved) throw new Error("The key store is busy. Try again.");
  },
};

/** Players' own models for one use, with where each is served. */
export const customModels = (
  use: CustomModel["use"],
  list: () => readonly CustomProvider[] = customProviders.list,
): Array<
  CustomModel & { readonly provider: string; readonly address: string }
> =>
  list().flatMap(({ id: provider, address, models }) =>
    models
      .filter((model) => model.use === use)
      .map((model) => ({ ...model, provider, address })),
  );

const LOOPBACK_OR_LAN =
  /^(localhost|[^.:]+|.+\.(local|lan|home|internal)|\d+\.\d+\.\d+\.\d+)$/i;

/**
 * The base URLs an address as typed may mean, likeliest first: OpenAI's API
 * sits at `/v1` nearly everywhere, and people paste a whole endpoint or leave
 * the `/v1` out. Without a scheme, `https`, except for this computer or
 * network.
 */
export function baseUrls(raw: string): string[] {
  const text = raw.trim();
  const bare = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`);
  const plain =
    LOOPBACK_OR_LAN.test(bare.hostname) || bare.hostname.startsWith("[");
  const scheme = /^https?:\/\//i.test(text)
    ? bare.protocol
    : plain
      ? "http:"
      : "https:";
  const path = bare.pathname
    .replace(/\/+$/, "")
    .replace(
      /\/(chat\/completions|completions|models|embeddings|systemone)$/,
      "",
    );
  const base = `${scheme}//${bare.host}${path}`;
  if (/\/v\d+[a-z0-9]*$/i.test(path)) return [base];
  return path ? [base, `${base}/v1`] : [`${base}/v1`, base];
}

/** Listed models by the fields the common servers add to OpenAI's. */
const ListedModelSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  /** Together, vLLM forks: `chat`, `embedding`... */
  type: z.string().nullish(),
  /** VLLM. */
  max_model_len: z.number().nullish(),
  /** OpenRouter and Together. */
  context_length: z.number().nullish(),
  /** `llama-server`. */
  meta: z.looseObject({ n_ctx_train: z.number().nullish() }).nullish(),
  architecture: z
    .looseObject({ input_modalities: z.array(z.string()).nullish() })
    .nullish(),
});

/** What a `/models` answer lists; undefined when it isn't a list. */
export function listedModels(body: unknown): CustomModel[] | undefined {
  const list = Array.isArray(body)
    ? body
    : (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return undefined;
  const models = new Map<string, CustomModel>();
  for (const row of list) {
    const listed = ListedModelSchema.safeParse(row).data;
    const id = listed?.id;
    if (!listed || !id) continue;
    const named = customModel(id, listed.type ?? undefined);
    const { use } = named;
    const context =
      listed.max_model_len ?? listed.context_length ?? listed.meta?.n_ctx_train;
    const model = CustomModelSchema.safeParse({
      ...named,
      ...(listed.name?.trim()
        ? { name: listed.name.trim().slice(0, 100) }
        : {}),
      ...(use === "chat" && context ? { contextWindow: context } : {}),
      ...(use === "chat" &&
      listed.architecture?.input_modalities?.includes("image")
        ? { pictures: true }
        : {}),
    });
    if (model.success) models.set(id, model.data);
  }
  return [...models.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

const LOOKUP_MS = 8_000;

export type Lookup = CustomModelsResponse | { readonly problem: string };

/**
 * Asks an address which models it serves. A server that answers but has no list
 * still counts: its models can be typed. One that refuses the key, or doesn't
 * answer, says so.
 */
export async function lookUp(
  raw: string,
  key: string | undefined,
  request: typeof fetch = fetch,
): Promise<Lookup> {
  let candidates: string[];
  try {
    candidates = baseUrls(raw);
  } catch {
    return {
      problem: `"${raw}" isn't an address. Write it like https://api.example.com/v1.`,
    };
  }
  let reached: string | undefined;
  for (const address of candidates) {
    let response: Response;
    try {
      response = await request(`${address}/models`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: AbortSignal.timeout(LOOKUP_MS),
      });
    } catch {
      break;
    }
    if (response.status === 401 || response.status === 403)
      return {
        problem: key
          ? "The server rejected this key."
          : "The server asks for an API key.",
      };
    if (response.status >= 500)
      return {
        problem: `The server answered with an error (${response.status}).`,
      };
    reached ??= address;
    if (!response.ok) continue;
    const models = listedModels(await response.json().catch(() => undefined));
    if (models) return { address, models };
  }
  return reached
    ? { address: reached, models: [] }
    : {
        problem: `Couldn't reach ${candidates[0].replace(/^https?:\/\//, "")}. Is the server running?`,
      };
}
