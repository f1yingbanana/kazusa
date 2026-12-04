import { WORLD_SCOPE, personalScope, type MemoryIndex } from "./index.ts";
import { searchQuery } from "./index.ts";
import { noteCall } from "../recorder/calls.ts";

export interface Embedder {
  readonly model: string;
  readonly embed: (
    texts: readonly string[],
    signal?: AbortSignal,
  ) => Promise<number[][]>;
}

const BATCH = 96;
const QUERY_TIMEOUT_MS = 3_000;

/**
 * The OpenAI-compatible `/embeddings` call. The key is asked for on every call,
 * so one saved while the Gateway runs is used at once.
 */
export function openAiEmbedder(options: {
  readonly baseUrl: string;
  readonly apiKey: () => Promise<string | undefined>;
  readonly model: string;
}): Embedder {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/embeddings`;
  return {
    model: options.model,
    embed: async (texts, signal) => {
      const apiKey = await options.apiKey();
      if (!apiKey) throw new Error("Embeddings have no key.");
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "api-key": apiKey,
        },
        body: JSON.stringify({ model: options.model, input: texts }),
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) {
        throw new Error(`Embeddings failed: HTTP ${response.status}`);
      }
      const { data, usage } = (await response.json()) as {
        data: Array<{ index: number; embedding: number[] }>;
        usage?: { prompt_tokens?: number; total_tokens?: number };
      };
      noteCall({
        kind: "embed",
        model: options.model,
        texts: texts.length,
        chars: texts.reduce((sum, text) => sum + text.length, 0),
        ...(usage?.prompt_tokens === undefined
          ? {}
          : { input: usage.prompt_tokens }),
      });
      return [...data]
        .sort((a, b) => a.index - b.index)
        .map(({ embedding }) => embedding);
    },
  };
}

/** Embeds what has no vector yet, a batch at a time, until nothing is left. */
export async function embedPending(
  index: MemoryIndex,
  embedder: Embedder,
  agentId?: string,
): Promise<number> {
  const scopes = [WORLD_SCOPE, ...(agentId ? [personalScope(agentId)] : [])];
  let embedded = 0;
  for (;;) {
    const texts = index.unembedded(scopes, BATCH);
    if (!texts.length) return embedded;
    const vectors = await embedder.embed(texts);
    index.addVectors(texts.map((text, i) => [text, vectors[i]] as const));
    embedded += texts.length;
  }
}

/**
 * The texts as vectors, in order, in one request; undefined for a text with
 * nothing to search, or every one when the request fails: a turn never waits
 * long or fails.
 */
export async function embedQueries(
  embedder: Embedder,
  texts: readonly string[],
  warn: (message: string) => void,
): Promise<Array<Float32Array | undefined>> {
  const asked = texts.flatMap((text, i) => (searchQuery(text) ? [i] : []));
  const vectors: Array<Float32Array | undefined> = texts.map(() => undefined);
  if (!asked.length) return vectors;
  try {
    const embedded = await embedder.embed(
      asked.map((i) => texts[i]),
      AbortSignal.timeout(QUERY_TIMEOUT_MS),
    );
    asked.forEach((at, i) => {
      const vector = embedded[i];
      vectors[at] = vector ? Float32Array.from(vector) : undefined;
    });
  } catch (error: unknown) {
    warn(`Memory: keywords only this turn: ${String(error)}`);
  }
  return vectors;
}
