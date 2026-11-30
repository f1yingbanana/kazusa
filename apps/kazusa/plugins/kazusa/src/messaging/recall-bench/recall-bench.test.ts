import { describe, expect, it } from "vitest";
import { missingVectors, runBench, table } from "./bench.ts";

/**
 * The engineered recall benchmark at the shipped settings, wiki and chats as
 * the prompt gets them. It fails on a leak (a line the reader never heard, or a
 * page they don't know, coming back), below what the shipped settings find
 * (chat-context-migration.md §5, §6): every alias a wiki page answers to, every
 * needed note, 96 of 103 needed items in all; and if On your mind grows past
 * what bears on the moment.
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
    expect(scores.all.wikiFound).toBe(scores.all.wikiNeeded);
    expect(scores.all.found + scores.all.wikiFound).toBeGreaterThanOrEqual(96);
    expect(scores.all.mindTokens / scores.all.scenarios).toBeLessThan(200);
  });
});
