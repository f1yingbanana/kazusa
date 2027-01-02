import { describe, expect, it } from "vitest";
import {
  beginTurn,
  chooseActivity,
  rejectActivityChoice,
  reopenActivityChoice,
  turnOf,
} from "./turn.ts";

describe("a turn", () => {
  it("starts each run fresh", () => {
    beginTurn("c");
    turnOf("c").lookups.recall = 2;
    chooseActivity("c", "a", 0);
    beginTurn("c");
    expect(turnOf("c")).toEqual({ lookups: {} });
  });
});

describe("choosing an activity", () => {
  it("allows one choice a run, however much time passes in it", () => {
    beginTurn("one");
    expect(chooseActivity("one", "a", 0)).toBe(true);
    expect(chooseActivity("one", "b", 0)).toBe(false);
    expect(chooseActivity("one", "c", 0)).toBe(false);
    beginTurn("one");
    expect(chooseActivity("one", "d", 0)).toBe(true);
  });

  it("is not fooled by one call reaching the hook twice", () => {
    beginTurn("twice");
    expect(chooseActivity("twice", "a", 0)).toBe(true);
    expect(chooseActivity("twice", "a", 0)).toBe(true);
    expect(chooseActivity("twice", "b", 0)).toBe(false);
  });

  it("allows correction after a rejection without clearing another choice", () => {
    beginTurn("rejected");
    expect(chooseActivity("rejected", "first", 0)).toBe(true);
    rejectActivityChoice("rejected", "first");
    expect(chooseActivity("rejected", "corrected", 0)).toBe(true);
    rejectActivityChoice("rejected", "first");
    expect(chooseActivity("rejected", "third", 0)).toBe(false);
  });

  it("allows one more choice once someone reaches them mid-run", () => {
    beginTurn("news");
    expect(chooseActivity("news", "a", 0)).toBe(true);
    reopenActivityChoice("news");
    expect(chooseActivity("news", "b", 0)).toBe(true);
    expect(chooseActivity("news", "c", 0)).toBe(false);
  });
});
