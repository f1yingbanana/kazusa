import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  queryVectorsFor,
  queryVectorStats,
  resetQueryVectors,
} from "./register.ts";

const embedder = { model: "text-embedding-3-small" };
const vectorOf = (text: string) => Float32Array.from([text.length]);
const embedding = () =>
  vi.fn(async (texts: readonly string[]) => texts.map(vectorOf));

describe("query embeddings started at handoff", () => {
  beforeEach(resetQueryVectors);
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives a turn the embedding warm started, once", async () => {
    const embed = embedding();
    const warmed = queryVectorsFor(embedder, ["Want ice cream?"], true, embed);
    const used = await queryVectorsFor(
      embedder,
      ["Want ice cream?"],
      false,
      embed,
    );
    expect(used).toEqual(await warmed);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(queryVectorStats()).toMatchObject({
      warmed: 1,
      hits: 1,
      misses: 0,
      wasted: 0,
      entries: 1,
    });
  });

  it("asks for every text not kept yet in one request, in order", async () => {
    const embed = embedding();
    await queryVectorsFor(embedder, ["Kazusa: Want cake?"], true, embed);
    const vectors = await queryVectorsFor(
      embedder,
      [
        "Want ice cream?",
        "Kazusa: Want cake?",
        "Later, the arcade",
        "Want ice cream?",
      ],
      false,
      embed,
    );
    expect(embed).toHaveBeenCalledTimes(2);
    expect(embed).toHaveBeenLastCalledWith([
      "Want ice cream?",
      "Later, the arcade",
    ]);
    expect(vectors).toEqual(
      [
        "Want ice cream?",
        "Kazusa: Want cake?",
        "Later, the arcade",
        "Want ice cream?",
      ].map(vectorOf),
    );
    expect(queryVectorStats()).toMatchObject({ hits: 1, misses: 2 });
  });

  it("keeps apart two endpoints that share a model name", async () => {
    const embed = embedding();
    await queryVectorsFor(
      {
        model: "text-embedding-3-small",
        vectors: "openai/text-embedding-3-small",
      },
      ["Want ice cream?"],
      false,
      embed,
    );
    await queryVectorsFor(
      { model: "text-embedding-3-small", vectors: "text-embedding-3-small" },
      ["Want ice cream?"],
      false,
      embed,
    );
    expect(embed).toHaveBeenCalledTimes(2);
  });

  it("embeds again for other words or another model", async () => {
    const embed = embedding();
    await queryVectorsFor(embedder, ["Want ice cream?"], true, embed);
    await queryVectorsFor(embedder, ["Want cake?"], false, embed);
    await queryVectorsFor(
      { model: "other" },
      ["Want ice cream?"],
      false,
      embed,
    );
    expect(embed).toHaveBeenCalledTimes(3);
    expect(queryVectorStats()).toMatchObject({ hits: 0, misses: 2 });
  });

  it("forgets a failed embedding, so the turn asks again", async () => {
    const embed = vi
      .fn<
        (texts: readonly string[]) => Promise<Array<Float32Array | undefined>>
      >()
      .mockResolvedValueOnce([undefined])
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValueOnce([vectorOf("x")]);
    expect(await queryVectorsFor(embedder, ["Hi?"], true, embed)).toEqual([
      undefined,
    ]);
    expect(await queryVectorsFor(embedder, ["Hi?"], false, embed)).toEqual([
      undefined,
    ]);
    expect(await queryVectorsFor(embedder, ["Hi?"], false, embed)).toEqual([
      vectorOf("x"),
    ]);
    expect(embed).toHaveBeenCalledTimes(3);
  });

  it("counts a warmed embedding no turn used as wasted once it expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const embed = embedding();
    await queryVectorsFor(embedder, ["Ignored line"], true, embed);
    vi.setSystemTime(121_000);
    await queryVectorsFor(embedder, ["Later line"], false, embed);
    expect(queryVectorStats()).toMatchObject({
      warmed: 1,
      wasted: 1,
      entries: 1,
    });
  });

  it("keeps at most 1024", async () => {
    const embed = embedding();
    for (let i = 0; i < 1100; i++)
      await queryVectorsFor(embedder, [`line ${i}`], false, embed);
    expect(queryVectorStats().entries).toBe(1024);
  });
});
