import { describe, expect, it } from "vitest";
import { missingVectors, runBench, table } from "./bench.ts";
import { HELD_OUT } from "./heldout.ts";
import { SCENARIOS } from "./scenarios.ts";

const held = new Set(HELD_OUT);
const ENGINEERED = SCENARIOS.filter((scenario) => !held.has(scenario));

/**
 * The engineered recall benchmark at the shipped settings, wiki and chats as
 * the prompt gets them. It fails on a leak (a line the reader never heard, or a
 * page they don't know, coming back), below what the shipped settings find
 * (chat-context-migration.md §5–§7), and if On your mind grows past what bears
 * on the moment.
 */
describe("recall benchmark", () => {
  it("never brings back a line the reader didn't hear", async () => {
    const scores = await runBench({}, ENGINEERED);
    console.log(table(scores));
    expect(scores.all.leaks).toBe(0);
    // Every chunk and query has its vector: a stale vectors.json would
    // quietly test keywords instead (run `bench.ts embed`).
    expect(missingVectors()).toEqual([]);
    expect(scores.all.needed).toBeGreaterThan(30);
    // Every alias a wiki page answers to, every needed note but one, 97 of
    // 103 needed items in all. The one: a page a recalled chat names shows
    // only its notes and threads the cue reached, and episode-annex's note
    // isn't reached. Shown whole, those pages were most of On your mind on
    // real turns and almost never needed (render.ts NAMED_PARTS).
    expect(scores["wiki-link"].found).toBe(scores["wiki-link"].needed);
    expect(scores.all.wikiFound).toBe(scores.all.wikiNeeded - 1);
    expect(scores.all.found + scores.all.wikiFound).toBeGreaterThanOrEqual(97);
    expect(scores.all.mindTokens / scores.all.scenarios).toBeLessThan(200);
  });

  it("finds what the held-out set needs, written after the weights", async () => {
    // Ten of each way a past line links to the moment, over a busy week
    // (`heldout.ts`): 90 of 92 found at the shipped settings (§7).
    const scores = await runBench({}, HELD_OUT);
    console.log(table(scores));
    expect(scores.all.leaks).toBe(0);
    expect(missingVectors()).toEqual([]);
    expect(scores.all.found).toBeGreaterThanOrEqual(90);
    // The busy week names everyone; only the 3 strongest episodes bring
    // their pages.
    expect(scores.all.mindTokens / scores.all.scenarios).toBeLessThan(250);
  });
});
