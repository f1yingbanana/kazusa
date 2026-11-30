import { describe, expect, it } from "vitest";
import { missingVectors, runBench, table } from "./bench.ts";

/**
 * The engineered recall benchmark at the shipped settings. It fails on a leak
 * (a line the reader never heard coming back), and below what the shipped
 * settings find (chat-context-migration.md §5): every alias a wiki page answers
 * to, and 83 of 86 needed lines in all.
 */
describe("recall benchmark", () => {
  it("never brings back a line the reader didn't hear", async () => {
    const scores = await runBench({});
    console.log(table(scores));
    expect(scores.all.leaks).toBe(0);
    // Every chunk and query has its vector: a stale vectors.json would
    // quietly test keywords instead (run `bench.ts embed`).
    expect(missingVectors()).toEqual([]);
    expect(scores.all.needed).toBeGreaterThan(30);
    expect(scores["wiki-link"].found).toBe(scores["wiki-link"].needed);
    expect(scores.all.found).toBeGreaterThanOrEqual(83);
  });
});
