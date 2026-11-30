import type { MessageStore } from "./message-database.ts";

/** What chunks embed with: the model and the key its vectors are kept under. */
export interface ChunkEmbedderLike {
  readonly vectors: string;
  readonly embed: (
    texts: readonly string[],
    signal?: AbortSignal,
  ) => Promise<number[][]>;
}

export interface ChunkIndexDeps {
  readonly store: MessageStore;
  /** The chosen model, asked for each pass: none means words only for now. */
  readonly embedder: () => Promise<ChunkEmbedderLike | undefined>;
  /** Sim time, for closing chunks a silence has ended. */
  readonly now: () => number;
  readonly warn: (message: string) => void;
  /** Texts per `/embeddings` call. */
  readonly batch?: number;
}

/** Texts per `/embeddings` call: about 22k tokens of 350-token chunks. */
const BATCH = 64;
/** How often the index looks for closed chunks (real time). */
const INTERVAL_MS = 2_000;
/** How long one `/embeddings` call may take before the pass fails. */
const CALL_TIMEOUT_MS = 60_000;
/** After a failed pass, the wait doubles from this, up to `MAX_BACKOFF_MS`. */
const BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 10 * 60_000;

/**
 * One pass of the chunk index (chat-context-migration.md §4): closes what a
 * silence has ended by sim time, then embeds every closed chunk after the
 * model's checkpoint, a batch at a time, each batch's vectors and the moved
 * checkpoint saved in one write. A failed batch moves nothing, so the next pass
 * tries it again; a restart, or a pass that never ran, resumes from the
 * checkpoint. Texts already embedded with the model (a rebuilt table, a chunk
 * said twice) cost nothing. How many chunks it embedded.
 */
export async function indexChunks(
  deps: ChunkIndexDeps,
  signal?: AbortSignal,
): Promise<number> {
  deps.store.closeQuiet(deps.now());
  const embedder = await deps.embedder();
  if (!embedder) return 0;
  let embedded = 0;
  for (;;) {
    if (signal?.aborted) return embedded;
    const { texts, through } = deps.store.pendingChunks(
      embedder.vectors,
      deps.batch ?? BATCH,
    );
    if (
      through === deps.store.chunkIndexState(embedder.vectors).embeddedThrough
    )
      return embedded;
    const vectors = texts.length
      ? await embedWithin(
          embedder,
          texts.map((item) => item.text),
          signal,
        )
      : [];
    // Released while it waited: write nothing more.
    if (signal?.aborted) return embedded;
    checkVectors(vectors, texts.length);
    deps.store.addChunkVectors(
      embedder.vectors,
      texts.map((item, i) => ({
        hash: item.hash,
        vector: Float32Array.from(vectors[i]),
      })),
      through,
    );
    embedded += texts.length;
  }
}

/**
 * One `/embeddings` call within `CALL_TIMEOUT_MS`, and no longer than `signal`
 * lasts: a provider that accepts the call and never answers fails the pass, so
 * its backoff starts. A plain timer, cleared when the call settles: a combined
 * timeout signal would outlive it.
 */
async function embedWithin(
  embedder: ChunkEmbedderLike,
  texts: readonly string[],
  signal?: AbortSignal,
): Promise<number[][]> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("Embeddings timed out.")),
    CALL_TIMEOUT_MS,
  );
  const release = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", release, { once: true });
  try {
    return await embedder.embed(texts, controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", release);
  }
}

/**
 * Throws unless there is one usable vector per text: non-empty, finite and all
 * one size. A bad batch moves no checkpoint, so it is tried again.
 */
function checkVectors(vectors: readonly number[][], count: number): void {
  if (vectors.length !== count)
    throw new Error(
      `Embeddings returned ${vectors.length} vectors for ${count} chunks.`,
    );
  const size = vectors[0]?.length ?? 0;
  for (const vector of vectors)
    if (
      !vector.length ||
      vector.length !== size ||
      !vector.every((value) => Number.isFinite(value))
    )
      throw new Error("Embeddings returned an unusable vector.");
}

const INDEXERS = Symbol.for("kazusa.chunkIndexers");

interface Running {
  deps: ChunkIndexDeps;
  timer?: ReturnType<typeof setTimeout>;
  failures: number;
}

/**
 * Keeps the store's chunk index current in the background, outside any
 * delivery: a pass every couple of seconds, waiting longer after failures. One
 * per store for the whole process, however many times the plugin registers; the
 * latest registration's deps are used. Stops when `signal` aborts.
 */
export function startChunkIndex(
  deps: ChunkIndexDeps,
  signal?: AbortSignal,
): void {
  if (signal?.aborted) return;
  const holder = globalThis as {
    [INDEXERS]?: WeakMap<MessageStore, Running>;
  };
  const indexers = (holder[INDEXERS] ??= new WeakMap());
  const existing = indexers.get(deps.store);
  if (existing) {
    existing.deps = deps;
    return;
  }
  const running: Running = { deps, failures: 0 };
  indexers.set(deps.store, running);
  const schedule = (ms: number): void => {
    if (signal?.aborted) return;
    running.timer = setTimeout(pass, ms);
    running.timer.unref?.();
  };
  const pass = (): void => {
    indexChunks(running.deps, signal).then(
      () => {
        running.failures = 0;
        schedule(INTERVAL_MS);
      },
      (error: unknown) => {
        running.failures += 1;
        const wait = Math.min(
          BACKOFF_MS * 2 ** (running.failures - 1),
          MAX_BACKOFF_MS,
        );
        running.deps.warn(
          `Messaging: chat chunks not embedded, trying again in ${Math.round(wait / 1000)} s: ${String(error)}`,
        );
        schedule(wait);
      },
    );
  };
  signal?.addEventListener(
    "abort",
    () => {
      clearTimeout(running.timer);
      indexers.delete(deps.store);
    },
    { once: true },
  );
  schedule(0);
}
