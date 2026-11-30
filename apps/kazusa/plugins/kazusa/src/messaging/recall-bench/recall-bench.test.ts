import { describe, expect, it } from "vitest";
import { DIALOGUE } from "../../context-engine/config.ts";
import { runBench, table } from "./bench.ts";

/**
 * The engineered recall benchmark at the shipped settings. It fails only on a
 * leak (a line the reader never heard coming back); recall and precision floors
 * per kind come once the settings are chosen (§4).
 */
describe("recall benchmark", () => {
  it("never brings back a line the reader didn't hear", async () => {
    const scores = await runBench({
      tailChunks: DIALOGUE.tailClosedChunks,
      budget: DIALOGUE.episodeTokens,
    });
    console.log(table(scores));
    expect(scores.all.leaks).toBe(0);
    expect(scores.all.needed).toBeGreaterThan(30);
  });
});
