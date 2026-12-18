import { afterEach, describe, expect, it, vi } from "vitest";
import { setCallSink, type OwnCall } from "../recorder/calls.ts";
import {
  embedPending,
  embedQueries,
  openAiEmbedder,
  type Embedder,
} from "./embeddings.ts";
import type { MemoryIndex } from "./index.ts";

const embedderOf = (
  embed: Embedder["embed"],
): Embedder & { readonly vectors: string } => ({
  model: "text-embedding-3-small",
  vectors: "openai/text-embedding-3-small",
  embed: vi.fn(embed),
});

describe("a turn's query embeddings", () => {
  it("are one request, leaving out what has nothing to search", async () => {
    const embedder = embedderOf(async (texts) =>
      texts.map((text) => [text.length]),
    );
    const warn = vi.fn();
    const vectors = await embedQueries(
      embedder,
      ["Want ice cream?", "...", "Kazusa: the arcade later"],
      warn,
    );
    expect(embedder.embed).toHaveBeenCalledTimes(1);
    expect(vi.mocked(embedder.embed).mock.calls[0][0]).toEqual([
      "Want ice cream?",
      "Kazusa: the arcade later",
    ]);
    expect(vectors).toEqual([
      Float32Array.from([15]),
      undefined,
      Float32Array.from([24]),
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("ask nothing when nothing can be searched", async () => {
    const embedder = embedderOf(async () => []);
    expect(await embedQueries(embedder, ["...", ""], vi.fn())).toEqual([
      undefined,
      undefined,
    ]);
    expect(embedder.embed).not.toHaveBeenCalled();
  });

  it("fall back to words alone when the request fails", async () => {
    const embedder = embedderOf(async () => {
      throw new Error("HTTP 429");
    });
    const warn = vi.fn();
    expect(await embedQueries(embedder, ["Want cake?", "Hi?"], warn)).toEqual([
      undefined,
      undefined,
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("keywords only this turn"),
    );
  });
});

describe("an embeddings request, for the recorder", () => {
  afterEach(() => {
    setCallSink(undefined);
    vi.unstubAllGlobals();
  });

  it("is a failure when an answer has no vector", async () => {
    const calls: OwnCall[] = [];
    setCallSink((call) => calls.push(call));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [null] })),
    );
    const embedder = openAiEmbedder({
      baseUrl: "https://example.test/v1",
      apiKey: async () => "key",
      model: "e",
    });
    await expect(embedder.embed(["hello"])).rejects.toThrow("no vectors");
    expect(calls.map((call) => call.outcome)).toEqual(["invalid-response"]);
  });
});

describe("the background embed", () => {
  /** An index whose `count` passages have no vector until added. */
  const pending = (count: number) => {
    const texts = Array.from({ length: count }, (_, i) => `passage ${i}`);
    const added = new Map<string, readonly number[]>();
    const index = {
      chunkGeneration: 0,
      vectorsModel: "openai/text-embedding-3-small",
      unembedded: (_scopes: readonly string[], limit: number) =>
        texts.filter((text) => !added.has(text)).slice(0, limit),
      addVectors: vi.fn(
        (entries: ReadonlyArray<readonly [string, readonly number[]]>) => {
          for (const [text, vector] of entries) added.set(text, vector);
        },
      ),
    } as unknown as MemoryIndex;
    return { index, added, texts };
  };

  it("sends three batches at once and stores each as it comes", async () => {
    const { index, added } = pending(500);
    let open = 0;
    let most = 0;
    const embedder = embedderOf(async (texts) => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open -= 1;
      return texts.map(() => [1, 0]);
    });
    expect(await embedPending(index, embedder)).toBe(500);
    expect(added.size).toBe(500);
    expect(embedder.embed).toHaveBeenCalledTimes(6);
    expect(most).toBe(3);
    // Each batch has a deadline: a stuck answer can't hold the next run.
    expect(vi.mocked(embedder.embed).mock.calls[0][2]).toBe(60_000);
    expect(vi.mocked(index.addVectors)).toHaveBeenCalledTimes(6);
  });

  it("stops at the first failure, keeping what the other batches brought", async () => {
    const { index, added } = pending(1_000);
    let calls = 0;
    const embedder = embedderOf(async (texts) => {
      calls += 1;
      if (calls === 2) throw new Error("HTTP 429");
      await new Promise((resolve) => setTimeout(resolve, 1));
      return texts.map(() => [1, 0]);
    });
    await expect(embedPending(index, embedder)).rejects.toThrow("HTTP 429");
    expect(calls).toBe(3);
    expect(added.size).toBe(2 * 96);
  });

  it("never sends a passage a page stopped saying during the run", async () => {
    const { index, texts } = pending(1_000);
    const mutable = index as { chunkGeneration: number };
    const asked: string[] = [];
    const embedder = embedderOf(async (batch) => {
      asked.push(...batch);
      if (asked.length === 96) {
        // A page is rewritten: everything not yet sent is gone from it.
        texts.splice(3 * 96);
        mutable.chunkGeneration += 1;
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
      return batch.map(() => [1, 0]);
    });
    await embedPending(index, embedder);
    expect(asked).toHaveLength(3 * 96);
    expect(new Set(asked).size).toBe(3 * 96);
  });

  it("stops when the index switches to another model, filing what was sent under its own", async () => {
    const { index } = pending(1_000);
    const mutable = index as { vectorsModel: string };
    // Switched while the first three batches are out.
    const embedder = embedderOf(async (texts) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      mutable.vectorsModel = "mistral/mistral-embed";
      return texts.map(() => [1, 0]);
    });
    expect(await embedPending(index, embedder)).toBe(3 * 96);
    expect(embedder.embed).toHaveBeenCalledTimes(3);
    for (const [, model] of vi.mocked(index.addVectors).mock.calls)
      expect(model).toBe("openai/text-embedding-3-small");
  });
});

describe("a refused embeddings request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets go of its connection", async () => {
    let cancelled = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              cancel: () => {
                cancelled = true;
              },
            }),
            { status: 429 },
          ),
      ),
    );
    const embedder = openAiEmbedder({
      baseUrl: "https://example.test/v1",
      apiKey: async () => "key",
      model: "e",
    });
    await expect(embedder.embed(["hello"])).rejects.toThrow("HTTP 429");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cancelled).toBe(true);
  });
});

describe("a query embedding's time limit", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts once the key is known", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ data: [{ index: 0, embedding: [1, 0] }] }),
      ),
    );
    const embedder = openAiEmbedder({
      baseUrl: "https://example.test/v1",
      apiKey: () =>
        new Promise((resolve) => setTimeout(() => resolve("key"), 5_000)),
      model: "e",
    });
    const vectors = embedQueries(embedder, ["Want cake?"], vi.fn());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await vectors).toEqual([Float32Array.from([1, 0])]);
  });

  it("gives up on a provider that never answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new Error(String(init.signal?.reason))),
            );
          }),
      ),
    );
    const embedder = openAiEmbedder({
      baseUrl: "https://example.test/v1",
      apiKey: async () => "key",
      model: "e",
    });
    const warn = vi.fn();
    const vectors = embedQueries(embedder, ["Want cake?"], warn);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await vectors).toEqual([undefined]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("timed out"));
  });
});
