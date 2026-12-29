import { describe, expect, it } from "vitest";
import {
  answersIn,
  blocksOf,
  excerptOf,
  type Line,
  numbered,
  storiesIn,
  strengthOf,
} from "./stories.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 5, 8);
let sequence = 0;
const line = (chatId: string, minute: number, more: Partial<Line> = {}) => {
  sequence += 1;
  return {
    sequence,
    chatId,
    at: START + minute * MINUTE,
    own: false,
    sender: "tobi",
    senderName: "Tobi",
    text: `Tobi: ${chatId} at ${minute}`,
    medium: chatId.startsWith("huddle:") ? "in person" : "text",
    crowd: false,
    company: ["Tobi"],
    looks: 0,
    ...more,
  } satisfies Line;
};
const reply = (...stories: [string, number[], ("yes" | "no")?][]) =>
  JSON.stringify({
    stories: stories.map(([after, blocks, over = "yes"]) => ({
      after,
      blocks,
      ended: "done",
      over,
      telling: "It was.",
    })),
  });

it("cuts lines into places and talks, by who was there and when", () => {
  const blocks = blocksOf([
    line("huddle:a", 0, { place: "the roof" }),
    line("direct:b", 5),
    line("huddle:a", 10),
    // A quarter hour of silence ends a talk in person, not one by text.
    line("huddle:a", 30),
    line("direct:b", 50),
  ]);
  expect(numbered(blocks)).toBe(
    [
      "== 1. 08:00 to 08:10, in person, the roof, with Tobi",
      "Tobi: huddle:a at 0",
      "Tobi: huddle:a at 10",
      "",
      "== 2. 08:05 to 08:50, text messages, with Tobi",
      "Tobi: direct:b at 5",
      "Tobi: direct:b at 50",
      "",
      "== 3. 08:30 to 08:30, in person, somewhere, with Tobi",
      "Tobi: huddle:a at 30",
    ].join("\n"),
  );
});

describe("the stories in an answer", () => {
  const blocks = blocksOf([
    line("huddle:a", 0),
    line("huddle:b", 1),
    line("huddle:c", 2),
    line("group:all", 3, { crowd: true }),
  ]);

  it("joins the parts of one story, which is over when all of it is", () => {
    expect(
      storiesIn(
        `Sure! ${reply(["the taser", [2], "no"], ["the heist", [1, 2]], ["lunch", [3]])}`,
        blocks,
      ),
    ).toMatchObject([
      { about: "the heist", blocks: [0, 1], over: false },
      { about: "lunch", blocks: [2], over: true },
    ]);
  });

  it("doesn't join what only shares a crowd's chat, or make up places", () => {
    expect(
      storiesIn(reply(["tea", [1, 4]], ["cake", [3, 4]], ["air", [9]]), blocks),
    ).toMatchObject([
      { about: "tea", blocks: [0, 3] },
      { about: "cake", blocks: [2, 3] },
    ]);
  });

  it("is refused when it isn't one", () => {
    expect(() => storiesIn("Nothing.", blocks)).toThrow();
    expect(() => storiesIn('{"stories": [{}]}', blocks)).toThrow();
  });
});

it("shortens a long story to what is theirs, and more of its end", () => {
  const talk = Array.from({ length: 200 }, (_, i) =>
    line("huddle:a", i, {
      own: i % 4 === 0,
      text: `${i % 4 === 0 ? "you" : "Tobi"}: ${i} ${"word ".repeat(20)}`,
    }),
  );
  const excerpt = excerptOf(blocksOf(talk), () => false);
  expect(excerpt.length).toBeLessThan(8_000);
  const [start, end] = excerpt.split("…");
  expect(start).toContain("you: 0 ");
  expect(end).toContain("Tobi: 198 ");
  expect(end.length).toBeGreaterThan(start.length);
});

describe("strength", () => {
  const all = (level: number) => ({
    body: level,
    stake: level,
    hurt: level,
    rare: level,
    known: level,
    tell: level,
  });

  it("is a sum of the answers and how much they said, from 0 to 100", () => {
    expect(strengthOf(all(0), 3)).toBe(0);
    expect(strengthOf(all(1), 7)).toBe(22);
    expect(strengthOf(all(2), 7)).toBe(50);
    expect(strengthOf(all(2), 63)).toBe(57);
    expect(strengthOf(all(4), 63)).toBe(100);
  });

  it("takes only answers on the scale", () => {
    expect(answersIn(JSON.stringify(all(2)))).toEqual(all(2));
    expect(() => answersIn(JSON.stringify(all(5)))).toThrow();
    expect(() => answersIn('{"body": 1}')).toThrow();
  });
});
