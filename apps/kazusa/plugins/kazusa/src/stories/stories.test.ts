import { describe, expect, it } from "vitest";
import {
  accountIn,
  aimsIn,
  blocksOf,
  cutAt,
  type Line,
  nearest,
  type Note,
  noteLines,
  notesIn,
  numbersIn,
  paragraphsFor,
  personIn,
  placedIn,
  scoredIn,
  staysOf,
  strengthOf,
  turnIn,
} from "./stories.ts";

const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 5, 8);

const line = (more: Partial<Line> = {}): Line => ({
  sequence: 1,
  chatId: "huddle:a",
  at: START,
  own: false,
  sender: "tobi",
  senderName: "Tobi Lund",
  text: "Tobi Lund: Hey.",
  medium: "in person",
  crowd: false,
  place: "The Roof",
  placeId: "roof",
  company: ["Tobi Lund"],
  ...more,
});
const note = (n: number, more: Partial<Note> = {}): Note => ({
  n,
  at: START + n * MINUTE,
  where: "The Roof",
  what: `Turn ${n}.`,
  ...more,
});
const json = (value: unknown) => `Sure:\n${JSON.stringify(value)}\nDone.`;

describe("blocks", () => {
  it("are one place or one talk, with who spoke and how much was theirs", () => {
    const [block, ...rest] = blocksOf([
      line(),
      line({ own: true, sender: "mara", text: "you: Hi." }),
    ]);
    expect(rest).toEqual([]);
    expect(block).toMatchObject({
      own: 1,
      where: "The Roof",
      room: "The Roof",
      placeId: "roof",
      cast: [{ id: "tobi", name: "Tobi Lund" }],
    });
    expect(block.text).toBe(
      "08:00 to 08:00, in person, The Roof, with Tobi Lund\nTobi Lund: Hey.\nyou: Hi.",
    );
  });

  it("end where a chat pauses, and where a talk grows long", () => {
    const text = {
      medium: "text",
      place: undefined,
      placeId: undefined,
    } as const;
    const said = (at: number) => line({ ...text, at: START + at * MINUTE });
    expect(blocksOf([said(0), said(9), said(20)])).toHaveLength(2);
    expect(blocksOf([said(0)])[0].where).toBe("texts with Tobi Lund");
    expect(
      blocksOf([
        line({ text: "a".repeat(900) }),
        line({ text: "b".repeat(900) }),
      ]),
    ).toHaveLength(2);
  });

  it("leave out a crowd they said nothing in", () => {
    const crowd = line({ medium: "text", crowd: true, company: [] });
    expect(blocksOf([crowd])).toEqual([]);
    expect(blocksOf([crowd, { ...crowd, own: true }])[0].where).toBe(
      "group chat",
    );
  });
});

it("knows a stay in a place from going there again, chats aside", () => {
  const at = (minute: number, place?: string) =>
    blocksOf([
      line({
        at: START + minute * MINUTE,
        ...(place ? { place } : { medium: "text", place: undefined }),
      }),
    ])[0];
  const blocks = [
    at(0, "Roof"),
    at(1),
    at(2, "Roof"),
    at(3, "way:x"),
    at(4, "Roof"),
  ];
  const { stays, last } = staysOf(blocks);
  const began = START + 4 * MINUTE;
  expect(stays).toEqual([START, undefined, START, undefined, began]);
  // The next look goes on with the last.
  expect(staysOf([at(9, "Roof")], last).stays).toEqual([began]);
});

describe("notes", () => {
  it("are read in order, by the blocks they are of", () => {
    expect(
      notesIn(
        json({
          notes: [
            { blocks: "3-9", what: "Then." },
            { blocks: 1, what: "First." },
            { blocks: "", what: "Never." },
            { blocks: "2" },
          ],
        }),
        4,
      ),
    ).toEqual([
      { blocks: [0], what: "First." },
      { blocks: [2, 3], what: "Then." },
    ]);
    expect(notesIn(json({ notes: [] }), 4)).toEqual([]);
    expect(() => notesIn("No.", 4)).toThrow("no JSON");
  });

  it("are saved from a list that breaks off", () => {
    expect(
      notesIn('{"notes": [{"blocks": "1", "what": "One."}, {"blocks": "2', 4),
    ).toEqual([{ blocks: [0], what: "One." }]);
  });

  it("say when and where", () => {
    expect(noteLines([note(1), note(2)], 4)).toBe(
      "4. Jan 5 08:01 [The Roof] Turn 1.\n5. Jan 5 08:02 [The Roof] Turn 2.",
    );
  });
});

it("reads numbers however they are given, and no more than there are", () => {
  expect(numbersIn("3-5, 9, 4", 7)).toEqual([3, 4, 5]);
  expect(numbersIn("0-2", 7)).toEqual([1, 2]);
  expect(numbersIn("1-99999999999", 3)).toEqual([1, 2, 3]);
});

describe("placing notes", () => {
  const open = [1, 2, 3, 4, 5, 6, 7].map((n) => note(n * 10));
  const told = (story: string, notes: string, more: object = {}) => ({
    story,
    wanted: `after ${story}`,
    notes,
    over: "no",
    cameFrom: "",
    ...more,
  });
  const place = (stories: object[], shown = [{ n: 77, notes: [note(1)] }]) =>
    placedIn(json({ stories, rest: "" }), shown, open);

  it("goes on with one they have, begins another, and leaves the rest", () => {
    expect(
      place([
        told("K1", "1-2", { over: "yes" }),
        told("N1", "2-5", { cameFrom: "K1" }),
        told("N2", "6-7"),
      ]),
    ).toEqual([
      { kept: 77, wanted: "", notes: [10, 20], over: true },
      // Note 2 is taken already, and two are too few for a new one.
      {
        wanted: "after N1",
        notes: [30, 40, 50],
        over: false,
        cameFrom: { kept: 77 },
      },
    ]);
  });

  it("links new ones with each other, never with themselves or nothing", () => {
    const [a, b] = place([
      told("N1", "1-3", { cameFrom: "K9" }),
      told("N2", "4-6", { cameFrom: "N1" }),
    ]);
    expect(a.cameFrom).toBeUndefined();
    expect(b.cameFrom).toEqual({ told: 0 });
    expect(place([told("N1", "1-3", { cameFrom: "N1" })])[0].cameFrom).toBe(
      undefined,
    );
  });

  it("tells a scene once: what mostly happens in the same stay is one story", () => {
    const stay = START;
    const scene = [1, 2, 3, 4, 5, 6].map((n) => note(n, { stay }));
    const joined = placedIn(
      json({
        stories: [told("N1", "1-3"), told("N2", "4-6", { cameFrom: "N1" })],
      }),
      [],
      scene,
    );
    expect(joined).toMatchObject([{ notes: [1, 2, 3, 4, 5, 6] }]);
    expect(
      placedIn(
        json({ stories: [told("N1", "1-3", { cameFrom: "K1" })] }),
        [{ n: 5, notes: [note(0, { stay })] }],
        scene,
      ),
    ).toMatchObject([{ kept: 5, notes: [1, 2, 3] }]);
  });
});

it("finds the older stories the new notes have words of", () => {
  const stories = [
    { title: "The music box", what: "I lost the music box." },
    { title: "Mara and tea", what: "Mara had tea." },
  ];
  expect(nearest(stories, "Mara found the music box.", ["Mara"], 5)).toEqual([
    stories[0],
  ]);
});

const ANSWERS = {
  part: 3,
  body: 3,
  stake: 2,
  hurt: 1,
  rare: 2,
  known: 2,
  tell: 3,
};

it("adds up plain answers about a story", () => {
  const said = { title: "The key", what: "I got it.", ...ANSWERS };
  expect(scoredIn(json({ ...said, body: "3" }))).toEqual({
    title: "The key",
    what: "I got it.",
    answers: ANSWERS,
  });
  expect(() => scoredIn(json({ ...said, rare: 9 }))).toThrow();
  // 7·2 + 5·3 + 4·(3 + 2 + 1 + 2) − 14, and two doublings of their lines.
  expect(strengthOf(ANSWERS, 3)).toBe(52);
  expect(strengthOf({ ...ANSWERS, rare: 0, tell: 0, body: 0 }, 0)).toBe(6);
});

describe("two stories in one", () => {
  const notes = [1, 2, 3, 4, 5, 6, 7].map((n) => note(n));
  const turn = (at: number) => ({ at, ledTo: true, next: "the boat" });

  it("are told by what they set out for next", () => {
    expect(aimsIn(json({ first: "the key", next: "the boat" })).next).toBe(
      "the boat",
    );
    expect(aimsIn(json({ first: "the key", next: "None." }))).toEqual({
      first: "the key",
    });
    const at = (how: number, from: number) =>
      turnIn(json({ how, from }), "the boat", 7);
    expect(at(2, 4)).toEqual(turn(3));
    expect(at(3, 4)).toMatchObject({ ledTo: false });
    // What came of the first belongs to it, and neither may be a scrap.
    expect(at(1, 4)).toBeUndefined();
    expect(at(2, 3)).toBeUndefined();
    expect(at(2, 6)).toBeUndefined();
  });

  it("are cut where most answers say, never in one scene or what is told", () => {
    expect(cutAt([turn(3), undefined, turn(4)], notes, 0)).toEqual(turn(3));
    expect(cutAt([turn(3), undefined, undefined], notes, 0)).toBeUndefined();
    expect(cutAt([turn(3), turn(3), turn(3)], notes, 4)).toBeUndefined();
    const scene = notes.map((one) => ({ ...one, stay: START }));
    expect(cutAt([turn(3), turn(3), turn(3)], scene, 0)).toBeUndefined();
  });
});

it("takes a telling as plain text, with no section of its own", () => {
  expect(accountIn("```\n# Title\n\nIt was.\nThen.\n```")).toBe(
    "Title\n\nIt was.\n\nThen.",
  );
  expect(() => accountIn(" \n")).toThrow("tells nothing");
  expect([1, 40, 900].map(paragraphsFor)).toEqual([1, 2, 10]);
});

it("leaves out what a telling copies from the page", () => {
  const before = "I ran to the pier. She was there first, as she always is.";
  const copied = "She was there first, as she always is!";
  expect(accountIn(`${copied}\n\nThen she swam.`, before)).toBe(
    "Then she swam.",
  );
  expect(() => accountIn(copied, before)).toThrow("tells nothing");
});

it("changes on someone's page only what they changed", () => {
  const said = {
    new: 1,
    relation: "rival",
    lately: "We\n\n race.",
    open: ["a race", "", "a debt", "a bet", "a dare"],
    think: "She finds me slow.",
    lead: "Someone fast.",
  };
  const change = {
    relation: "rival",
    lately: "We race.",
    openThreads: ["a race", "a debt", "a bet"],
    theyThinkOfMe: "She finds me slow.",
  };
  expect(personIn(json(said), false)).toEqual(change);
  // Who they are is written once, and again when they became someone else.
  expect(personIn(json(said), true)).toEqual({
    ...change,
    lead: "Someone fast.",
  });
  expect(personIn(json({ ...said, new: 3 }), false)?.lead).toBe(
    "Someone fast.",
  );
  expect(personIn(json({ ...said, new: 0 }), false)).toBeUndefined();
});
