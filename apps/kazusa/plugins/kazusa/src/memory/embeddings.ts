import { WORLD_SCOPE, personalScope, type MemoryIndex } from "./index.ts";
import { searchQuery } from "./index.ts";
import { noteCall } from "../recorder/calls.ts";

export interface Embedder {
  readonly model: string;
  /**
   * `timeoutMs` bounds the request itself, counted once the key is known: on a
   * busy Gateway the key lookup alone can take a while.
   */
  readonly embed: (
    texts: readonly string[],
    signal?: AbortSignal,
    timeoutMs?: number,
  ) => Promise<number[][]>;
}

const BATCH = 96;
/**
 * Background batches sent at once: about a third of the wait, few enough for
 * rate limits.
 */
const IN_FLIGHT = 3;
const QUERY_TIMEOUT_MS = 3_000;
/** A background batch: long enough for 96 passages, short of a stuck answer. */
const BATCH_TIMEOUT_MS = 60_000;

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
    embed: async (texts, given, timeoutMs) => {
      const apiKey = await options.apiKey();
      if (!apiKey) throw new Error("Embeddings have no key.");
      // A plain timer, cleared when the call settles: a combined timeout
      // signal would outlive it.
      const limited =
        timeoutMs === undefined ? undefined : new AbortController();
      const timer =
        limited &&
        setTimeout(
          () => limited.abort(new Error("Embeddings timed out.")),
          timeoutMs,
        );
      const release = () => limited?.abort(given?.reason);
      if (limited && given?.aborted) release();
      else if (limited)
        given?.addEventListener("abort", release, { once: true });
      const signal = limited?.signal ?? given;
      try {
        // Every request is reported, a failed one with why.
        const attempted = (outcome: string, input?: number) =>
          noteCall({
            kind: "embed",
            model: options.model,
            texts: texts.length,
            chars: texts.reduce((sum, text) => sum + text.length, 0),
            outcome,
            ...(input === undefined ? {} : { input }),
          });
        let response: Response;
        try {
          response = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
              "api-key": apiKey,
            },
            body: JSON.stringify({ model: options.model, input: texts }),
            ...(signal ? { signal } : {}),
          });
        } catch (error: unknown) {
          attempted(signal?.aborted ? "aborted" : "transport");
          throw error;
        }
        if (!response.ok) {
          attempted(`http-${response.status}`);
          // Unread, the body would hold the connection once the timer is gone.
          response.body?.cancel().catch(() => undefined);
          throw new Error(`Embeddings failed: HTTP ${response.status}`);
        }
        let body: {
          data: Array<{ index: number; embedding: number[] }>;
          usage?: { prompt_tokens?: number; total_tokens?: number };
        };
        try {
          body = (await response.json()) as typeof body;
        } catch (error: unknown) {
          attempted("invalid-response");
          throw error;
        }
        if (
          !Array.isArray(body?.data) ||
          !body.data.every(
            (item) =>
              typeof item?.index === "number" && Array.isArray(item.embedding),
          )
        ) {
          attempted("invalid-response");
          throw new Error("Embeddings failed: no vectors in the response");
        }
        attempted("ok", body.usage?.prompt_tokens);
        return [...body.data]
          .sort((a, b) => a.index - b.index)
          .map(({ embedding }) => embedding);
      } finally {
        clearTimeout(timer);
        given?.removeEventListener("abort", release);
      }
    },
  };
}

/**
 * Embeds what has no vector yet with `embedder`, whose vectors are kept under
 * `vectors`, `IN_FLIGHT` batches at a time. What is written meanwhile waits for
 * the next call, and a switch to another model stops it: what was sent is still
 * stored under its own. The first failure stops it too, once the batches
 * already sent have settled.
 */
export async function embedPending(
  index: MemoryIndex,
  embedder: Embedder & { readonly vectors: string },
  agentIds: readonly string[] = [],
): Promise<number> {
  const scopes = [WORLD_SCOPE, ...agentIds.map(personalScope)];
  if (index.vectorsModel !== embedder.vectors) return 0;
  let texts = index.unembedded(scopes, Number.POSITIVE_INFINITY);
  let seen = index.chunkGeneration;
  /** Sent already, or on its way. */
  const sent = new Set<string>();
  let next = 0;
  let embedded = 0;
  let failure: { readonly error: unknown } | undefined;
  const sending = async (): Promise<void> => {
    while (
      !failure &&
      next < texts.length &&
      index.vectorsModel === embedder.vectors
    ) {
      // A page changed meanwhile: what it no longer says is never sent.
      if (index.chunkGeneration !== seen) {
        seen = index.chunkGeneration;
        texts = index
          .unembedded(scopes, Number.POSITIVE_INFINITY)
          .filter((text) => !sent.has(text));
        next = 0;
        if (!texts.length) break;
      }
      const batch = texts.slice(next, (next += BATCH));
      for (const text of batch) sent.add(text);
      try {
        const vectors = await embedder.embed(
          batch,
          undefined,
          BATCH_TIMEOUT_MS,
        );
        index.addVectors(
          batch.map((text, i) => [text, vectors[i]] as const),
          embedder.vectors,
        );
        embedded += batch.length;
      } catch (error: unknown) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: IN_FLIGHT }, sending));
  if (failure) throw failure.error;
  return embedded;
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
      undefined,
      QUERY_TIMEOUT_MS,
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
