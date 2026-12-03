import { describe, expect, it } from "vitest";
import { editDistance, typoBudget, typoCost } from "@kazusa/client";
import {
  anyOf,
  joinsOf,
  mergeTiers,
  Speller,
  splitOf,
  typosOf,
  type Vocabulary,
} from "./spelling.ts";

const vocabularyOf = (texts: readonly string[]): Vocabulary => {
  const lower = texts.map((text) => ` ${text.toLowerCase()} `);
  const count = (phrase: string) =>
    lower.filter((text) => text.includes(` ${phrase} `)).length;
  const words = new Map<string, number>();
  for (const text of lower)
    for (const word of new Set(text.trim().split(/\s+/)))
      words.set(word, (words.get(word) ?? 0) + 1);
  return {
    count,
    phraseCount: (parts) => count(parts.join(" ")),
    words: () => [...words].map(([term, texts]) => ({ term, texts })),
  };
};

const wiki = vocabularyOf([
  "kazusa was cath palug",
  "reisa named her cath palug",
  "kazusa eats sweets",
  "kazuha plays",
  "news paper stand",
  "the newspaper",
  "saturday market",
  "any way you like",
  "anyway",
]);

describe("typo budget and cost", () => {
  it("allows none under five letters, one to eight, two from nine", () => {
    expect([
      typoBudget("cath"),
      typoBudget("kazsu"),
      typoBudget("kazusa"),
    ]).toEqual([0, 1, 1]);
    expect(typoBudget("newspapre")).toBe(2);
  });
  it("counts a swap as one, and a wrong first letter twice", () => {
    expect(editDistance("kazsua", "kazusa", 2)).toBe(1);
    expect(typoCost("caturday", "saturday", 2)).toBe(2);
  });
});

describe("typosOf", () => {
  it("offers the closest words within budget, the most used first", () => {
    expect(typosOf("kazsua", wiki)).toEqual([{ match: '"kazusa"', typos: 1 }]);
    // One letter of budget, and a first letter costs two.
    expect(typosOf("caturday", wiki)).toEqual([]);
    expect(typosOf("cath", wiki)).toEqual([]);
  });
});

describe("splitOf", () => {
  it("splits where both halves are most used and are written side by side", () => {
    expect(splitOf("cathpalug", wiki)).toEqual({
      match: '"cath palug"',
      typos: 1,
    });
    expect(splitOf("newspaper", wiki)).toEqual({
      match: '"news paper"',
      typos: 1,
    });
    expect(splitOf("sweetskazusa", wiki)).toBeUndefined();
  });
  it("takes the most used split the texts write side by side", () => {
    const texts = vocabularyOf([
      "black birdsong",
      "blackbird nests",
      "blackbird nests",
      "song echoes",
      "song echoes",
    ]);
    expect(splitOf("blackbirdsong", texts)).toEqual({
      match: '"black birdsong"',
      typos: 1,
    });
  });
});

describe("joinsOf", () => {
  it("joins two or three typed words the texts write as one", () => {
    expect(joinsOf(["any", "way", "please"], wiki)).toEqual([
      { from: 0, to: 1, match: '"anyway"' },
    ]);
    expect(joinsOf(["kazu", "sa"], wiki)).toEqual([
      { from: 0, to: 1, match: '"kazusa"' },
    ]);
  });
});

describe("Speller", () => {
  const speller = () =>
    new Speller({
      count: (query) => wiki.count(query.replaceAll('"', "")),
      words: () => wiki.words(),
    });

  it("keeps each word and adds what it may have meant, by tier", () => {
    const { words, tiers } = speller().spell("is kazsua cathpalug", [
      "kazsua",
      "cathpalug",
    ]);
    expect(words.map(anyOf)).toEqual([
      '"kazsua" OR "kazusa"',
      '"cathpalug" OR "cath palug"',
    ]);
    expect(tiers).toEqual([
      { match: '"kazsua" OR "cathpalug"', weight: 1 },
      { match: '"kazusa" OR "cath palug"', weight: 0.5 },
    ]);
  });

  it("asks the index once per word until it forgets", () => {
    let asked = 0;
    const counted = new Speller({
      count: (query) => {
        asked++;
        return wiki.count(query.replaceAll('"', ""));
      },
      words: () => wiki.words(),
    });
    counted.spell("cathpalug", ["cathpalug"]);
    const first = asked;
    counted.spell("cathpalug", ["cathpalug"]);
    expect(asked).toBe(first);
    counted.forget();
    counted.spell("cathpalug", ["cathpalug"]);
    expect(asked).toBe(first * 2);
  });
});

describe("fewest typos win", () => {
  it("gives a word the index has no other spellings", () => {
    const { words, tiers } = new Speller({
      count: (query) => wiki.count(query.replaceAll('"', "")),
      words: () => wiki.words(),
    }).spell("kazusa any way", ["kazusa"]);
    expect(words).toEqual([{ word: "kazusa", alternatives: [] }]);
    expect(tiers).toEqual([{ match: '"kazusa"', weight: 1 }]);
  });

  it("never takes a typo for a common word, and credits a join to one word", () => {
    const texts = vocabularyOf([
      "which their about should",
      "which their about should",
      "kazusa naps",
    ]);
    const speller = new Speller({
      count: (query) => texts.count(query.replaceAll('"', "")),
      words: () => texts.words(),
    });
    // "whihc" is "which", which says nothing about any page.
    expect(speller.spell("whihc thier", ["whihc", "thier"]).words).toEqual([
      { word: "whihc", alternatives: [] },
      { word: "thier", alternatives: [] },
    ]);
    // "kaz usa" is one word, matched once.
    const joined = speller.spell("kaz usa", ["kaz", "usa"]).words;
    expect(joined.map(({ alternatives }) => alternatives.length)).toEqual([
      1, 0,
    ]);
  });
  it("gives a join to a searched word, or makes it one", () => {
    const texts = vocabularyOf(["somebody", "kazusa naps"]);
    const speller = new Speller({
      count: (query) => texts.count(query.replaceAll('"', "")),
      words: () => texts.words(),
    });
    // "some" is a stopword: "body" is searched, and takes the join.
    expect(speller.spell("some body", ["body"]).words).toEqual([
      { word: "body", alternatives: [{ match: '"somebody"', typos: 1 }] },
    ]);
    // Every part too short to search: the join is a word of its own.
    const spelled = speller.spell("ka zu sa", []);
    expect(spelled.words).toEqual([
      { word: "kazusa", alternatives: [{ match: '"kazusa"', typos: 1 }] },
    ]);
    expect(spelled.tiers).toEqual([{ match: '"kazusa"', weight: 0.5 }]);
  });
});

describe("mergeTiers", () => {
  it("adds a row's weighted scores, so exact matches stay on top", () => {
    const merged = mergeTiers(
      [
        { weight: 1, rows: [{ id: "exact", score: 3 }] },
        {
          weight: 0.5,
          rows: [
            { id: "typo", score: 4 },
            { id: "exact", score: 1 },
          ],
        },
      ],
      (row) => row.id,
      (row) => row.score,
    );
    expect(merged.map(({ row, score }) => [row.id, score])).toEqual([
      ["exact", 3.5],
      ["typo", 2],
    ]);
  });
});
