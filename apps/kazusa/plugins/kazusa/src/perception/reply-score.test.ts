import { describe, expect, it } from "vitest";
import {
  REPLY_RUBRIC,
  patience,
  weighReply,
  type Habit,
  type ReplyCounts,
} from "./reply-score.ts";

const { weights, again } = REPLY_RUBRIC.omit({ questions: true }).parse({});

const weigh = (
  scores: Record<string, string>,
  counts: Partial<ReplyCounts> = {},
  habit: Habit = "ORDINARY",
) =>
  weighReply(
    { need: "TALK", pull: "FRIEND", free: "YES", spark: "NO", ...scores },
    {
      habit,
      weights,
      counts: {
        texts: 1,
        live: 0,
        ago: null,
        minutesLeft: 40,
        asleep: false,
        player: false,
        ...counts,
      },
    },
  );

describe("Weighing a private text", () => {
  it("answers a friend now, and at the end of a lesson", () => {
    expect(weigh({})).toEqual({ when: "now", minutes: 1.5 });
    expect(weigh({}, { ago: 3 })).toEqual({ when: "now", minutes: 0.25 });
    expect(weigh({ free: "NO" })).toEqual({ when: "break" });
  });

  it("lets a joking chat run out, sooner for most than for someone who floods", () => {
    expect(weigh({}, { texts: 24 })).toEqual({ when: "rest" });
    expect(weigh({}, { texts: 60 }, "FLOODS")).toMatchObject({ when: "now" });
    expect(weigh({}, { texts: 130 }, "FLOODS")).toEqual({ when: "rest" });
  });

  it("never drops someone who can't go on without them", () => {
    for (const pull of ["NONE", "SOME", "FRIEND", "COMPELS"])
      for (const free of ["NO", "PEEK", "YES"])
        for (const texts of [1, 200])
          for (const asleep of [false, true])
            expect(
              weigh({ need: "STUCK", pull, free }, { texts, live: 9, asleep }),
            ).not.toEqual({ when: "rest" });
  });

  it("treats a person as a friend, however long they talk", () => {
    const player = { player: true, texts: 200, live: 5 };
    expect(weigh({ pull: "NONE" })).toEqual({ when: "rest" });
    expect(weigh({ pull: "NONE" }, player)).toMatchObject({ when: "now" });
    // Busy or asleep, they hear back once it is over, never not at all.
    expect(weigh({ pull: "NONE", free: "NO" }, player)).toEqual({
      when: "break",
    });
    expect(weigh({ free: "NO" }, { ...player, asleep: true })).toEqual({
      when: "break",
    });
    expect(weigh({ need: "NOTHING" }, player)).toEqual({ when: "rest" });
  });

  it("wakes nobody, and answers no goodbye", () => {
    expect(weigh({ need: "ASK" }, { asleep: true })).toEqual({ when: "break" });
    expect(weigh({ need: "NOTHING", pull: "COMPELS" })).toEqual({
      when: "rest",
    });
  });

  it("comes back in 15 minutes to a real need a free person put off", () => {
    expect(weigh({ need: "ASK", pull: "NONE" }, { minutesLeft: 480 })).toEqual({
      when: "later",
      minutes: 15,
    });
  });

  it("gives no verdict without every score", () => {
    expect(weigh({ need: "MAYBE" })).toBeUndefined();
  });
});

describe("Waiting for an answer", () => {
  const wait = (
    left: string,
    look = 0,
    habit: Habit = "ORDINARY",
    pull = "FRIEND",
  ) => patience({ left, pull, free: "YES" }, { habit, again }, look);

  it("grows with each look, and ends", () => {
    expect([0, 1, 2, 3].map((look) => wait("ASK", look))).toEqual([
      15,
      30,
      60,
      undefined,
    ]);
    expect([0, 1, 2, 3].map((look) => wait("TALK", look, "FLOODS"))).toEqual([
      3,
      6,
      12,
      undefined,
    ]);
  });

  it("depends on what was left open, and with whom", () => {
    expect(wait("STUCK")).toBe(3);
    expect(wait("TALK")).toBe(30);
    expect(wait("TALK", 1)).toBeUndefined();
    expect(wait("NOTHING")).toBeUndefined();
    expect(wait("ASK", 0, "SLOW")).toBe(30);
    expect(wait("ASK", 0, "ORDINARY", "COMPELS")).toBe(9);
  });
});
