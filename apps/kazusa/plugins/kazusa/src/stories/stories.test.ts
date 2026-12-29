import { describe, expect, it } from "vitest";
import {
  answersIn,
  blocksOf,
  excerptOf,
  highest,
  type Line,
  numbered,
  sameStory,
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

it("cuts a chat that is never quiet into stretches of their own", () => {
  const busy = Array.from({ length: 90 }, (_, i) =>
    line("group:busy", i, { text: `Tobi: ${i} ${"word ".repeat(18)}` }),
  );
  const blocks = blocksOf(busy);
  expect(blocks.length).toBe(8);
  expect(blocks.flatMap(({ lines }) => lines)).toEqual(busy);
  expect(blocksOf(busy, Infinity)).toHaveLength(1);
});

describe("the stories in an answer", () => {
  const blocks = blocksOf([
    line("huddle:a", 0),
    line("huddle:b", 1),
    line("huddle:c", 2),
    line("group:all", 3, { crowd: true }),
  ]);

  it("are each their own, wherever they happened, in the places there are", () => {
    expect(
      storiesIn(
        `Sure! ${reply(["cake", [2, 1, 9], "no"], ["tea", [1, 2]], ["air", [9]])}`,
        blocks,
      ),
    ).toMatchObject([
      { about: "cake", blocks: [0, 1], over: false },
      { about: "tea", blocks: [0, 1], over: true },
    ]);
  });

  it("joins what it calls parts of one another, and knows them by id", () => {
    const one = { ended: "done", over: "yes", telling: "It was." };
    const answer = JSON.stringify({
      stories: [
        { id: "S1", after: "tea", blocks: [1], partOf: "K2", ...one },
        { id: "S2", after: "milk", blocks: [2], partOf: "S1", ...one },
        // Not every model leaves out what there is none of the same way.
        {
          id: 3,
          after: "nap",
          blocks: [3],
          partOf: null,
          cameFrom: "S2",
          ...one,
        },
      ],
    });
    const [tea, nap, ...rest] = storiesIn(answer, blocks);
    expect(rest).toEqual([]);
    expect(tea).toMatchObject({
      about: "tea",
      blocks: [0, 1],
      telling: "It was. It was.",
      ids: ["S1", "S2"],
      partOf: "K2",
    });
    expect(nap).toMatchObject({ about: "nap", ids: [], cameFrom: "S2" });
    expect(nap.partOf).toBeUndefined();
  });

  it("joins those told from the same lines of theirs, and loses nothing of either", () => {
    const own = blocksOf(
      ["a", "a", "b", "b", "c", "d"].map((chat, i) =>
        line(`huddle:${chat}`, i, { own: true }),
      ),
    );
    const one = { ended: "done", over: "yes" };
    const answer = JSON.stringify({
      stories: [
        {
          id: "S1",
          after: "crown",
          blocks: [2, 3],
          telling: "No crown.",
          ...one,
        },
        {
          id: "S2",
          after: "throne",
          blocks: [1, 2],
          telling: "I lost.",
          ...one,
        },
        { id: "S3", after: "nap", blocks: [3, 4], telling: "I slept.", ...one },
      ],
    });
    // Two of the crown's three lines are in the throne, one of the nap's two.
    expect(storiesIn(answer, own)).toMatchObject([
      {
        about: "throne",
        blocks: [0, 1, 2],
        telling: "I lost. No crown.",
        ids: ["S2", "S1"],
      },
      { about: "nap", blocks: [2, 3] },
    ]);
  });

  it("is refused when it isn't one", () => {
    expect(() => storiesIn("Nothing.", blocks)).toThrow();
    expect(() => storiesIn('{"stories": [{}]}', blocks)).toThrow();
  });
});

it("knows a story it goes on with, by what it was about and when", () => {
  const names = ["Mara Vell", "Tobi Lund"];
  const kept = [{ about: "Mara after the apple soda", from: 0, to: 30 }];
  const known = (about: string, from: number, to: number) =>
    sameStory({ about, from, to }, kept, names) === kept[0];
  expect(known("Tobi after apple soda", 10, 32)).toBe(true);
  // One word is not enough to tell by.
  expect(known("the soda", 40, 90)).toBe(false);
  expect(known("Mara after the apple soda", 40, 90)).toBe(true);
  // One over before it began isn't it.
  expect(known("Mara after the apple soda", -90, -40)).toBe(false);
  // Another day, another thing, or nothing in common but a name.
  const day = 24 * 60 * MINUTE;
  expect(known("Mara after the apple soda", day, day + 30)).toBe(false);
  expect(known("Mara after the lost key", 0, 30)).toBe(false);
  expect(known("Mara after Tobi", 0, 30)).toBe(false);
});

it("shortens a long story to what is theirs, and more of its end", () => {
  const talk = Array.from({ length: 400 }, (_, i) =>
    line("huddle:a", i, {
      own: i % 4 === 0,
      text: `${i % 4 === 0 ? "you" : "Tobi"}: ${i} ${"word ".repeat(20)}`,
    }),
  );
  const excerpt = excerptOf(blocksOf(talk, Infinity), () => false);
  expect(excerpt.length).toBeLessThan(25_000);
  const [start, end] = excerpt.split("…");
  expect(start).toContain("you: 0 ");
  expect(end).toContain("Tobi: 398 ");
  expect(end.length).toBeGreaterThan(start.length);
});

describe("strength", () => {
  const all = (level: number) => ({
    part: level,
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

  it("goes by the most of each question over a story's parts", () => {
    expect(highest([{ ...all(1), hurt: 4 }, all(2)])).toEqual({
      ...all(2),
      hurt: 4,
    });
  });

  it("takes only answers on the scale", () => {
    const told = (text: string) =>
      answersIn(`\`\`\`json\n${JSON.stringify(all(1))}\n\`\`\`\n\n${text}\n`);
    expect(answersIn(JSON.stringify(all(2)))).toEqual({
      answers: all(2),
      told: { title: "", telling: "", account: "" },
    });
    // Told under them in plain text, whatever is in it: a title, in short, then
    // in full.
    expect(
      told('## **Title: "The key"**\n\nI got it.\nI said "{mine}".\n\nHe ran.'),
    ).toEqual({
      answers: all(1),
      told: {
        title: "The key",
        telling: "I got it.",
        account: 'I said "{mine}".\n\nHe ran.',
      },
    });
    // One without a title begins at once.
    const long = "I went up to the roof and looked for it. ".repeat(4).trim();
    expect(told(`${long}\n\nHe ran.`).told).toEqual({
      title: "",
      telling: long,
      account: "He ran.",
    });
    expect(told("I got it.").told).toMatchObject({
      title: "",
      telling: "I got it.",
    });
    expect(() => answersIn(JSON.stringify(all(5)))).toThrow();
    expect(() => answersIn('{"body": 1}')).toThrow();
  });
});
