import { describe, expect, it } from "vitest";
import {
  HOLD_MS,
  judged,
  leaves,
  LULL_MS,
  pickTrack,
  type Playing,
} from "./score";

const cozy: Playing = { mood: "cozy", since: 0 };

describe("judged", () => {
  it("plays the likeliest mood out of silence, and nothing without one", () => {
    expect(judged(undefined, { cozy: 0.3, tense: 0.4 }, 5)).toEqual({
      mood: "tense",
      since: 5,
    });
    expect(judged(undefined, {}, 5)).toBeUndefined();
    expect(judged(cozy, {}, 5)).toBe(cozy);
  });

  it("changes mid-talk only for a mood clearly ahead twice running", () => {
    const tense = { cozy: 0.1, tense: 0.8 };
    const once = judged(cozy, tense, HOLD_MS);
    expect(once).toEqual({ ...cozy, rival: "tense" });
    expect(judged(once, tense, HOLD_MS + 1)).toEqual({
      mood: "tense",
      since: HOLD_MS + 1,
    });
    // Back to the mood playing, or a lead that isn't clear: it starts over.
    expect(judged(once, { cozy: 0.9, tense: 0.1 }, HOLD_MS)).toEqual(cozy);
    expect(judged(once, { cozy: 0.4, tense: 0.6 }, HOLD_MS)).toEqual(cozy);
    expect(judged(once, { cozy: 0.1, sad: 0.8 }, HOLD_MS)).toEqual({
      ...cozy,
      rival: "sad",
    });
  });

  it("never changes a track before its time", () => {
    const tense = { cozy: 0, tense: 1 };
    const rival: Playing = { ...cozy, rival: "tense" };
    expect(judged(rival, tense, HOLD_MS - 1)?.mood).toBe("cozy");
  });
});

describe("leaves", () => {
  it("leaves in a lull, once the track has had its time", () => {
    expect(leaves(cozy, HOLD_MS, HOLD_MS + LULL_MS)).toBe(true);
    expect(leaves(cozy, HOLD_MS, HOLD_MS + LULL_MS - 1)).toBe(false);
    expect(leaves(cozy, 0, LULL_MS)).toBe(false);
  });
});

describe("pickTrack", () => {
  it("doesn't repeat the last track unless it is the only one", () => {
    expect(pickTrack(["a", "b"], { last: "a" }, () => 0)).toBe("b");
    expect(pickTrack(["a"], { last: "a" }, () => 0)).toBe("a");
    expect(pickTrack([])).toBeUndefined();
    expect(pickTrack(undefined)).toBeUndefined();
  });

  it("carries on with the track only just left, if it is this mood's", () => {
    expect(pickTrack(["a", "b"], { last: "a", left: "a" }, () => 0)).toBe("a");
    expect(pickTrack(["a", "b"], { left: "c" }, () => 0)).toBe("a");
  });
});
