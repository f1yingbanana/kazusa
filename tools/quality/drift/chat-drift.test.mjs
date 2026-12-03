import { describe, expect, it } from "vitest";
import {
  annotate,
  flags,
  measure,
  measureMonologue,
  spread,
  shingles,
  slopHits,
} from "./chat-drift.mjs";

const line = (sender, text, sim, extra = {}) => ({
  sender,
  name: sender,
  text,
  sim,
  real: sim,
  type: "speech",
  ...extra,
});
const HOUR = 3_600_000;

describe("slopHits", () => {
  it("finds each family of the known slop", () => {
    const hits = slopHits(
      "By the lamp at 7:40 the clerk counted the ledger, ten minutes, for the record.",
    );
    expect(Object.keys(hits).sort()).toEqual([
      "clerks",
      "counting",
      "detective",
      "lamps",
      "ledgers",
      "times",
    ]);
    expect(hits.times).toEqual(["7:40", "ten minutes"]);
  });

  it("leaves ordinary student talk alone", () => {
    expect(slopHits("Sensei! Want to get ice cream after class?")).toEqual({});
  });
});

describe("shingles", () => {
  it("skips phrases made of stop words only", () => {
    expect(shingles("it is what it is and that is that")).toEqual(new Set());
    expect(shingles("the chalk's still half a stick")).toEqual(
      new Set(["the chalk's still half a", "chalk's still half a stick"]),
    );
  });
});

describe("annotate", () => {
  it("marks a phrase repeated from the speaker's own earlier line, not another's", () => {
    const lines = [
      line("a", "the chalk's still half a stick today", 0),
      line("b", "the chalk's still half a stick today", 1),
      line("a", "well the chalk's still half a stick", 2),
    ];
    annotate(lines);
    expect(lines.map((l) => l.repeated.length > 0)).toEqual([
      false,
      false,
      true,
    ]);
  });
});

describe("measure", () => {
  it("compares the latest sim hour against each speaker's opening lines", () => {
    const opening = Array.from({ length: 3 }, (_, i) =>
      line("a", `ice cream with the club after class ${i}`, i),
    );
    const latest = Array.from({ length: 9 }, (_, i) =>
      line(
        "a",
        `the lamp and the ledger and the clerk counted again ${i}`,
        HOUR * 5 + i,
      ),
    );
    const { characters, byHour } = measure([...opening, ...latest], {
      opening: 3,
    });
    expect(byHour).toHaveLength(2);
    const [a] = characters;
    expect(a.opening.slopPer100w).toBe(0);
    expect(a.latest.lines).toBe(9);
    expect(a.flags.some((f) => f.startsWith("slop"))).toBe(true);
    expect(a.flags.some((f) => f.startsWith("repeats own phrases"))).toBe(true);
  });
});

describe("measureMonologue", () => {
  it("counts a retried call's identical monologue once", () => {
    const m = (text, real) => ({ sender: "a", name: "a", text, real });
    const { characters } = measureMonologue([
      m("toast first then maybe catch kazusa before homeroom", 0),
      m("toast first then maybe catch kazusa before homeroom", 2_000),
      m("toast first then maybe catch kazusa before homeroom", 3 * HOUR),
    ]);
    expect(characters[0].count).toBe(2);
    expect(characters[0].latest.pctRepeating).toBe(100);
  });

  it("counts a monologue said again every few minutes, not only its first", () => {
    const m = (real) => ({ sender: "a", name: "a", text: "same again", real });
    const { characters } = measureMonologue(
      [0, 4, 8, 12, 16].map((minute) => m(minute * 60_000)),
    );
    // 0, 8 and 16: each five minutes or more after the last one counted.
    expect(characters[0].count).toBe(3);
  });
});

describe("flags", () => {
  it("says nothing on too few latest lines", () => {
    const stats = { lines: 2, words: 40, slopPer100w: 9, pctRepeating: 100 };
    expect(
      flags({
        lines: 30,
        opening: { ...stats, lines: 15, words: 10, slopPer100w: 0 },
        latest: stats,
        latestRepeats: [],
        cosineLatestToOpening: 0,
        cosineOpeningToCard: null,
        cosineLatestToCard: null,
      }),
    ).toEqual([]);
  });
});

describe("spread", () => {
  it("keeps n evenly spaced items, the last among them", () => {
    const items = Array.from({ length: 60 }, (_, i) => i);
    expect(spread(items, 3)).toEqual([19, 39, 59]);
    expect(spread(items.slice(0, 2), 3)).toEqual([0, 1]);
  });
});
