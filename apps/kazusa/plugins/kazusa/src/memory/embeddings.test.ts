import { afterEach, describe, expect, it, vi } from "vitest";
import { setCallSink, type OwnCall } from "../recorder/calls.ts";
import { embedQueries, openAiEmbedder, type Embedder } from "./embeddings.ts";

const embedderOf = (embed: Embedder["embed"]): Embedder => ({
  model: "text-embedding-3-small",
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
