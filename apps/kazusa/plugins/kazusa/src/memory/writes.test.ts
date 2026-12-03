import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parsePage } from "./page.ts";
import {
  applyOperation,
  newPage,
  withField,
  withNote,
  withNoteCap,
  withViewEdit,
  plansOn,
  withPlan,
} from "./writes.ts";

const note = {
  date: "2026-10-30",
  source: "told by natsu",
  certainty: "suspect",
  text: "It may\nclose.",
} as const;

describe("withNote", () => {
  it("puts the newest first, in a form the parser reads", () => {
    const once = withNote(
      "# Angel 24\n\nOpen.\n\n## Notes\n\n- 2026-10-01 (seen it, sure): Old.\n",
      note,
    );
    const page = parsePage(once, "concepts/angel.md");
    expect(page.problems).toEqual([]);
    expect(page.notes.map(({ text }) => text)).toEqual([
      "It may close.",
      "Old.",
    ]);
  });

  it("makes the section on a page without one", () => {
    const page = parsePage(
      withNote(newPage("Tea", "seen it"), note),
      "concepts/tea.md",
    );
    expect(page.name).toBe("Tea");
    expect(page.notes).toHaveLength(1);
  });
});

describe("withNoteCap", () => {
  it("drops the oldest but never what they have always known", () => {
    const next = withNoteCap(
      "## Notes\n\n- 2026-03-03 (seen it, sure): c\n- 2026-03-02 (seen it, sure): b\n- 2026-01-01 (always known, sure): a\n",
      1,
    );
    expect(next).toContain("): c");
    expect(next).not.toContain("): b");
    expect(next).toContain("): a");
  });

  it("counts and keeps a wrapped note whole", () => {
    const raw =
      "## Notes\n\n- 2026-11-02 (seen it, sure): Sensei isn't strong in a\n  straight fight, which\n  doesn't matter.\n- 2026-11-01 (seen it, sure): They sat with me\n  in the library.\n";
    // Two notes over five lines: under a cap of two, nothing goes.
    expect(withNoteCap(raw, 2)).toBe(raw);
    const capped = withNoteCap(raw, 1);
    expect(capped).toContain(
      "- 2026-11-02 (seen it, sure): Sensei isn't strong in a\n  straight fight, which\n  doesn't matter.\n",
    );
    expect(capped).not.toContain("in the library");
    expect(parsePage(capped, "characters/sensei.md").problems).toEqual([]);
  });
});

describe("withViewEdit", () => {
  const page =
    "---\nname: Ilse\n---\n\n# Ilse\n\nShe keeps the ledger at the inn, and she counts every\ncopper twice. I owe her for the room.\n\nShe laughs at my jokes.\n\n## Open threads\n\n- The dinner I still owe her.\n\n## Notes\n\n- 2026-03-01 (seen it, sure): She lent me the room.\n";
  it("adds a paragraph and keeps every line", () => {
    const { raw } = withViewEdit(page, { add: "She hums when she counts." });
    expect(raw).toContain(
      "copper twice. I owe her for the room.\n\nShe laughs at my jokes.\n\nShe hums when she counts.\n\n## Open threads",
    );
  });
  it("rewrites one line, even one that wraps, and lets one go", () => {
    const paid = withViewEdit(page, {
      replace:
        "She keeps the ledger at the inn, and she counts every copper twice.",
      with: "She keeps the inn's ledger, and has started trusting my count.",
    }).raw;
    expect(paid).toContain(
      "She keeps the inn's ledger, and has started trusting my count. I owe her for the room.",
    );
    expect(paid).toContain("She laughs at my jokes.");
    const gone = withViewEdit(page, {
      replace: "I owe her for the room.",
      with: "",
    }).raw;
    expect(gone).not.toContain("I owe her");
    expect(gone).toContain("counts every copper twice.\n\nShe laughs");
  });
  it("says where a line is when it isn't in the view, and changes nothing", () => {
    expect(
      withViewEdit(page, { replace: "The dinner I still owe her." }),
    ).toEqual({ raw: page, missing: "thread" });
    expect(withViewEdit(page, { replace: "She lent me the room." })).toEqual({
      raw: page,
      missing: "note",
    });
    expect(withViewEdit(page, { replace: "She hates me." })).toEqual({
      raw: page,
      missing: "line",
    });
  });
});

describe("withPlan", () => {
  it("adds to the day's section without touching the next", () => {
    const raw =
      "# Memory\n\n## Plans recorded for 2026-10-30\n\n- Lunch.\n\n## Long-Term Goals\n\n- Pass.\n";
    const next = withPlan(raw, "2026-10-30", "Meet Airi.");
    expect(next).toContain("- Lunch.\n- Meet Airi.\n\n## Long-Term Goals");
    expect(withPlan(raw, "2026-10-31", "Bake.")).toContain(
      "## Plans recorded for 2026-10-31\n\n- Bake.\n",
    );
  });
});

describe("plansOn", () => {
  it("reads one day's plans, each as one line", () => {
    const raw =
      "## Plans recorded for 2026-10-30\n\n- [HARD_BLOCK] 16:00 Meet Airi\n  at the club room.\n- Bake.\n\n## Plans recorded for 2026-10-31\n\n- Rest.\n";
    expect(plansOn(raw, "2026-10-30")).toEqual([
      "[HARD_BLOCK] 16:00 Meet Airi at the club room.",
      "Bake.",
    ]);
    expect(plansOn(raw, "2026-11-01")).toEqual([]);
  });
});

describe("applyOperation", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "kazusa-writes-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps an edit made while the operation ran", () => {
    const file = path.join(root, "page.md");
    writeFileSync(file, "first");
    let raced = false;
    applyOperation(file, (current) => {
      if (!raced) {
        raced = true;
        writeFileSync(file, "human edit");
      }
      return `${current} + note`;
    });
    expect(readFileSync(file, "utf8")).toBe("human edit + note");
  });

  it("creates what is missing", () => {
    const file = path.join(root, "deep", "er", "page.md");
    applyOperation(file, (current) => current ?? "new");
    expect(readFileSync(file, "utf8")).toBe("new");
  });
});

describe("withField", () => {
  it("replaces a multi-line wrapped field cleanly without leaving trailing lines", () => {
    const raw = [
      "---",
      'name: "Neru Mikamo"',
      'aliases: ["Neru", "President"]',
      "summary:",
      '  "Our president is a dear, so long as someone keeps her game controller out of',
      '  reach."',
      'relation: "club president"',
      "learned: always known",
      "---",
      "",
      "# Neru Mikamo",
      "",
      "Body.",
      "",
    ].join("\n");
    const next = withField(raw, "summary", JSON.stringify("Updated summary."));
    const page = parsePage(next, "characters/neru-mikamo.md");
    expect(page.problems).toEqual([]);
    expect(page.summary).toBe("Updated summary.");
    expect(page.relation).toBe("club president");
    expect(next).not.toContain("game controller");
    expect(next).toContain("# Neru Mikamo\n\nBody.\n");
  });

  it("replaces a block scalar containing blank lines while keeping blank lines between keys", () => {
    const raw = [
      "---",
      "name: Tea",
      "summary: |",
      "  First paragraph.",
      "",
      "  Second paragraph.",
      "",
      "relation: staple",
      "---",
      "",
      "# Tea",
      "",
    ].join("\n");
    const next = withField(raw, "summary", JSON.stringify("Simple tea."));
    const page = parsePage(next, "concepts/tea.md");
    expect(page.problems).toEqual([]);
    expect(page.summary).toBe("Simple tea.");
    expect(page.relation).toBe("staple");
    expect(next).toContain('summary: "Simple tea."\n\nrelation: staple');
  });

  it("preserves literal dollar signs in values", () => {
    const raw = "---\nname: Shop\nsummary: Old.\n---\n\n# Shop\n";
    const next = withField(
      raw,
      "summary",
      JSON.stringify("Costs $100 or $$2."),
    );
    const page = parsePage(next, "concepts/shop.md");
    expect(page.problems).toEqual([]);
    expect(page.summary).toBe("Costs $100 or $$2.");
  });

  it("heals front matter that already has orphaned continuation lines", () => {
    const broken = [
      "---",
      'name: "Neru Mikamo"',
      'summary: "Broken earlier."',
      '  "Old line 1',
      '  old line 2."',
      'relation: "club president"',
      "---",
      "",
      "# Neru Mikamo",
      "",
    ].join("\n");
    const next = withField(broken, "summary", JSON.stringify("Healed."));
    const page = parsePage(next, "characters/neru-mikamo.md");
    expect(page.problems).toEqual([]);
    expect(page.summary).toBe("Healed.");
    expect(page.relation).toBe("club president");
  });

  it("handles empty front matter and missing front matter", () => {
    const empty = "---\n---\n\n# Empty\n";
    expect(withField(empty, "seen", "2026-11-27")).toBe(
      "---\nseen: 2026-11-27\n---\n\n# Empty\n",
    );
    expect(withField("# Bare\n", "seen", "2026-11-27")).toBe(
      "---\nseen: 2026-11-27\n---\n\n# Bare\n",
    );
  });
});
