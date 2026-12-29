import { describe, expect, it } from "vitest";
import {
  accountIn,
  blocksOf,
  type Line,
  learnedIn,
  nearest,
  type Note,
  noteLines,
  notesIn,
  numbersIn,
  openedIn,
  paragraphsFor,
  peopleIn,
  placedIn,
  staysOf,
  strengthOf,
  takenPartIn,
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

it("tells the texts they took part in from those they only read", () => {
  const text = { medium: "text", place: undefined } as const;
  const lines = [
    line({ text: "Someone fell." }),
    line({ ...text, chatId: "a", text: "Lunch?" }),
    line({ ...text, chatId: "b", text: "Boat?" }),
    line({ ...text, chatId: "b", text: "you: Now!", own: true }),
    line({ ...text, chatId: "b", at: START + 60 * MINUTE, text: "Later." }),
  ];
  expect(takenPartIn(lines).map((one) => one.text)).toEqual([
    "Someone fell.",
    "Boat?",
    "you: Now!",
  ]);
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
            { n: 7, blocks: "3-9", what: "Then." },
            { n: "x", blocks: 1, what: "First." },
            { blocks: "", what: "Never." },
            { blocks: "2" },
          ],
        }),
        4,
      ),
    ).toEqual([
      { n: 2, blocks: [0], what: "First." },
      { n: 7, blocks: [2, 3], what: "Then." },
    ]);
    expect(notesIn(json({ notes: [] }), 4)).toEqual([]);
    expect(() => notesIn("No.", 4)).toThrow("no JSON");
    expect(() => notesIn(json({ notes: [{ blocks: 1 }] }), 4)).toThrow(
      "no note",
    );
  });

  it("are saved from a list that breaks off", () => {
    expect(
      notesIn('{"notes": [{"blocks": "1", "what": "One."}, {"blocks": "2', 4),
    ).toEqual([{ n: 1, blocks: [0], what: "One." }]);
  });

  it("say when and where", () => {
    expect(noteLines([note(1), note(2)], "L")).toBe(
      "L1. Jan 5 08:01 [The Roof] Turn 1.\nL2. Jan 5 08:02 [The Roof] Turn 2.",
    );
  });
});

it("reads numbers however they are given, and no more than there are", () => {
  expect(numbersIn("3-5, 9, 4", 7)).toEqual([3, 4, 5]);
  expect(numbersIn("0-2", 7)).toEqual([1, 2]);
  expect(numbersIn("L2-L4", 7)).toEqual([2, 3, 4]);
  expect(numbersIn("1-99999999999", 3)).toEqual([1, 2, 3]);
});

describe("placing notes", () => {
  const made = [1, 2, 3, 4, 5, 6, 7].map((n) => note(n));
  const told = (story: string, notes: string, more: object = {}) => ({
    story,
    wanted: `after ${story}`,
    notes,
    over: "no",
    cameFrom: "",
    ...more,
  });
  const place = (stories: object[], shown = [{ n: 77, notes: [note(1)] }]) =>
    placedIn(json({ notes: [], stories }), shown, [], made);

  it("goes on with one they have, begins another, and leaves the rest", () => {
    expect(
      place([
        told("K1", "1-2", { over: "yes", what: "I won." }),
        told("N1", "2-5", { cameFrom: "K1", title: "The\n boat" }),
        told("N2", "6-7"),
      ]),
    ).toEqual([
      { kept: 77, title: "", what: "I won.", notes: [0, 1], over: true },
      // Note 2 is taken already, and two are too few for a new one.
      {
        title: "The boat",
        what: "",
        notes: [2, 3, 4],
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
    expect(b).toMatchObject({ title: "after N2", cameFrom: { told: 0 } });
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
      [],
      scene,
    );
    expect(joined).toMatchObject([{ notes: [0, 1, 2, 3, 4, 5] }]);
    expect(
      placedIn(
        json({ stories: [told("N1", "1-3", { cameFrom: "K1" })] }),
        [{ n: 5, notes: [note(0, { stay })] }],
        [],
        scene,
      ),
    ).toMatchObject([{ kept: 5, notes: [0, 1, 2] }]);
  });

  it("takes those left over from before by their own numbers", () => {
    const before = [note(1), note(2)];
    const stories = [told("N1", "1-2", { before: "L2" })];
    expect(placedIn(json({ stories }), [], before, made)).toMatchObject([
      { notes: [1, 2, 3] },
    ]);
  });

  it("asks for a whole reply where there is no story in it", () => {
    expect(place([])).toEqual([]);
    expect(() => placedIn('{"notes": [{"n": 1', [], [], made)).toThrow();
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
  // 8·2 + 7·3 + 6·(2 + 3) + 4·(2 + 1) − 30, and two doublings of their lines.
  expect(strengthOf(ANSWERS, 3)).toBe(55);
  expect(strengthOf({ ...ANSWERS, tell: 0.5, body: 0 }, 0)).toBe(14);
  expect(strengthOf({ ...ANSWERS, stake: 0, tell: 0, body: 0 }, 0)).toBe(0);
});

it("takes what a first telling is called from its top", () => {
  const text = "I ran.\n\nTitle: a word I said.";
  expect(
    openedIn(
      `**Title:** "The Key"\n\nIn short: I got it. Then I ran.\n\n${text}`,
    ),
  ).toEqual({ title: "The Key", what: "I got it. Then I ran.", text });
  expect(openedIn(text)).toEqual({ text });
  expect(() => openedIn("Title: The key")).toThrow("tells nothing");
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

it("takes what a day taught, three things at most", () => {
  const one = { stories: "S1 and E2", about: "Tobi", learned: "He cheats." };
  expect(
    learnedIn(
      JSON.stringify({
        learned: [
          { ...one, instead: "L2" },
          { ...one, learned: "" },
          { ...one, stories: "", instead: "nothing" },
          one,
          one,
        ],
        lately: "Tired.",
        states: "none",
      }),
    ),
  ).toEqual({
    lately: "Tired.",
    lessons: [
      { about: "Tobi", text: "He cheats.", stories: ["S1", "E2"], instead: 1 },
      { about: "Tobi", text: "He cheats.", stories: [] },
      { about: "Tobi", text: "He cheats.", stories: ["S1", "E2"] },
    ],
  });
  expect(() => learnedIn('{"lately": "Tired."}')).toThrow();
});

it("changes on people's pages only what they changed", () => {
  const said = {
    person: "P1",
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
  const people = (told: object[], ...blank: boolean[]) =>
    peopleIn(json({ people: told }), blank);
  // Who they are is written once, and again when they became someone else.
  expect(
    people(
      [
        { ...said, person: "P4", new: 0 },
        said,
        { ...said, person: "P2" },
        { ...said, person: "P3", new: 3 },
        { person: "P6" },
      ],
      ...[false, true, false, false, false, false],
    ),
  ).toEqual([
    change,
    { ...change, lead: "Someone fast." },
    { ...change, lead: "Someone fast." },
    undefined,
    undefined,
    undefined,
  ]);
  expect(() => people([{ person: "P1" }], false)).toThrow("about nobody");
});
