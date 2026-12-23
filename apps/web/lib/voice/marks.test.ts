import { describe, expect, it } from "vitest";
import { voiceMarks, voiceSeconds } from "./marks";

describe("voiceMarks", () => {
  it("has a mark per word, longer words taller, with a breath at punctuation", () => {
    const marks = voiceMarks("No, absolutely not!");
    expect(marks.map(({ pause }) => pause)).toEqual([true, false, true]);
    expect(marks[1].weight).toBeGreaterThan(marks[0].weight);
    expect(marks[0].at).toBe(0);
    expect(marks[1].at).toBeLessThan(marks[2].at);
    expect(marks[2].at).toBeLessThan(1);
  });

  it("marks Japanese by its words, and never more than a bubble holds", () => {
    expect(voiceMarks("先生、おやすみなさい。").length).toBeGreaterThan(1);
    const long = voiceMarks("one two three four five ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long.at(-1)?.at).toBeGreaterThan(0.9);
    // A breath after any of the words sharing a mark is still there.
    expect(
      voiceMarks("one two three four, ".repeat(10)).every(({ pause }) => pause),
    ).toBe(false);
    expect(voiceMarks("one two, ".repeat(20)).every(({ pause }) => pause)).toBe(
      true,
    );
  });

  it("has nothing to mark, and still a length, for a sound without words", () => {
    expect(voiceMarks("...!")).toEqual([]);
    expect(voiceSeconds("...!")).toBeGreaterThanOrEqual(1);
  });
});
