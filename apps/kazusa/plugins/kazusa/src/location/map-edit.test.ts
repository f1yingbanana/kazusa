import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PlaceEditSchema, type PlaceEdit } from "@kazusa/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildMap, parsePlace } from "./map.ts";
import {
  applyPlaceEdit,
  PlaceEditError,
  withKey,
  withName,
  withPosition,
} from "./map-edit.ts";

const page = (map?: string) => `---
pageType: entity
place_id: dock
name: "The Dock"   # kept as written
summary:
  "Long summary that wraps
  across lines."
${map ?? ""}
connections:
  - to: square
    ways:
      - { by: walk, minutes: 8 }
---

# The Dock

map: this line in the body is prose.
`;

describe("withPosition", () => {
  it("adds a position and leaves everything else byte for byte", () => {
    const before = page().replace("\n\nconnections", "\nconnections");
    const after = withPosition(before, { x: 0.25, y: 0.5 });
    expect(parsePlace(after).map).toEqual({ x: 0.25, y: 0.5 });
    expect(after.replace("map: { x: 0.25, y: 0.5 }\n", "")).toBe(before);
    expect(after).toContain('name: "The Dock"   # kept as written');
  });

  it("keeps the page's plane unless told otherwise", () => {
    const text = page("map: { plane: shadow, x: 0.1, y: 0.2 }");
    expect(withPosition(text, { x: 0.3, y: 0.4 })).toContain(
      "map: { plane: shadow, x: 0.3, y: 0.4 }",
    );
    expect(withPosition(text, { x: 0, y: 0, plane: null })).toContain(
      "map: { x: 0, y: 0 }",
    );
    expect(
      parsePlace(withPosition(text, { x: 0, y: 0, plane: "Dream Sea" })).map,
    ).toEqual({ plane: "Dream Sea", x: 0, y: 0 });
  });

  it("replaces a block value without touching the next key or the body", () => {
    const after = withPosition(page("map:\n  x: 0.1\n  y: 0.2"), {
      x: 1,
      y: 2,
    });
    expect(after).toContain("map: { x: 1, y: 2 }\nconnections:");
    expect(parsePlace(after).connections).toHaveLength(1);
    expect(after).toContain("map: this line in the body is prose.");
  });

  it("keeps Windows line endings", () => {
    const after = withPosition(
      page("map: { x: 0, y: 0 }").replace(/\n/gu, "\r\n"),
      { x: 1, y: 1 },
    );
    expect(after).toContain("map: { x: 1, y: 1 }\r\n");
    expect(after.replace(/\r\n/gu, "")).not.toContain("\n");
  });
});

describe("withKey", () => {
  it("refuses a flow list over several lines rather than break the page", () => {
    const text =
      "---\nname: A\nconnections: [\n  { to: b, ways: [] }\n]\nmap: x\n---\n";
    expect(() => withKey(text, "connections", undefined)).toThrow(
      PlaceEditError,
    );
  });

  it("refuses a list with a blank line inside", () => {
    const text = "---\nconnections:\n  - to: b\n\n  - to: c\nname: A\n---\n";
    expect(() => withKey(text, "connections", ["connections: []"])).toThrow(
      PlaceEditError,
    );
  });

  it("quotes ids YAML would read as numbers", () => {
    const after = withPosition(page(), { x: 0, y: 0, plane: "2" });
    expect(parsePlace(after).map).toEqual({ plane: "2", x: 0, y: 0 });
  });

  it("takes a top-level list written without indent with its key", () => {
    const text =
      "---\nname: A\nconnections:\n- to: b\n  ways: []\nmap: x\n---\n";
    expect(withKey(text, "connections", undefined)).toBe(
      "---\nname: A\nmap: x\n---\n",
    );
  });
});

describe("withName", () => {
  it("keeps the old name as an alias and renames a heading that said it", () => {
    const after = withName(page(), "dock", "Old Harbour");
    const place = parsePlace(after);
    expect(place.name).toBe("Old Harbour");
    expect(place.aliases).toEqual(["The Dock"]);
    expect(after).toContain("# Old Harbour\n");
    expect(after).toContain("map: this line in the body is prose.");
  });

  it("drops an alias the place is now called and leaves other headings", () => {
    const text = page()
      .replace("pageType: entity", "aliases: [Harbour, Pier]")
      .replace("# The Dock", "# The Dock (港)");
    const after = withName(text, "dock", "Pier");
    expect(parsePlace(after).aliases).toEqual(["Harbour", "The Dock"]);
    expect(after).toContain("# The Dock (港)");
  });
});

describe("applyPlaceEdit", () => {
  let wikiDir: string;
  let dir: string;
  const write = (id: string, front: string, file = id) =>
    writeFileSync(
      path.join(dir, `${file}.md`),
      `---\nplace_id: ${id}\nname: ${id[0].toUpperCase()}${id.slice(1)}\n${front}---\n\n# ${id[0].toUpperCase()}${id.slice(1)}\n`,
    );
  const read = (file: string) =>
    parsePlace(readFileSync(path.join(dir, `${file}.md`), "utf8"));
  const mapNow = () =>
    buildMap(
      readdirSync(dir).map((file) =>
        parsePlace(readFileSync(path.join(dir, file), "utf8")),
      ),
    );
  const apply = (edit: PlaceEdit) =>
    applyPlaceEdit({
      wikiDir,
      map: mapNow(),
      edit: PlaceEditSchema.parse(edit),
      cwd: wikiDir,
    });

  beforeEach(() => {
    wikiDir = mkdtempSync(path.join(tmpdir(), "map-edit-"));
    dir = path.join(wikiDir, "concepts");
    mkdirSync(dir, { recursive: true });
    write("town", "map: { plane: city, x: 0, y: 0 }\n");
    write("square", "parent: town\nmap: { x: 0.1, y: 0 }\n");
    write(
      "dock",
      "parent: town\nconnections:\n  - to: square\n    ways:\n      - { by: walk, minutes: 8 }\n",
      "harbour",
    );
  });
  afterEach(() => rmSync(wikiDir, { recursive: true, force: true }));

  it("creates a page beside the others, inside its area", () => {
    const result = apply({
      create: [{ id: "cafe", name: "Café Rose", parent: "town", x: 1, y: 2 }],
    });
    expect(result.changed).toEqual(["concepts/cafe.md"]);
    expect(read("cafe")).toMatchObject({
      id: "cafe",
      name: "Café Rose",
      parent: "town",
      entryMinutes: 1,
      map: { x: 1, y: 2 },
    });
    expect(readFileSync(path.join(dir, "cafe.md"), "utf8")).toContain(
      "# Café Rose\n",
    );
  });

  it("refuses an id any page already has, writing nothing", () => {
    mkdirSync(path.join(wikiDir, "characters"));
    writeFileSync(path.join(wikiDir, "characters", "mika.md"), "# Mika\n");
    expect(() =>
      apply({
        update: { square: { name: "Plaza" } },
        create: [{ id: "mika", name: "Mika", x: 0, y: 0 }],
      }),
    ).toThrow(PlaceEditError);
    expect(read("square").name).toBe("Square");
  });

  it("refuses a page it can't edit safely, having written nothing", () => {
    write(
      "dock",
      "parent: town\nconnections: [\n  { to: square, ways: [{ by: walk, minutes: 8 }] }\n]\n",
      "harbour",
    );
    expect(() =>
      apply({
        create: [{ id: "cafe", name: "Cafe", parent: "town", x: 0, y: 0 }],
        update: { square: { name: "Plaza" } },
        roads: [{ a: "dock", b: "square", on: "square", ways: [] }],
      }),
    ).toThrow(PlaceEditError);
    expect(readdirSync(dir)).not.toContain("cafe.md");
    expect(read("square").name).toBe("Square");
  });

  it("refuses a road to itself or written on a third place", () => {
    for (const road of [
      { a: "dock", b: "dock", on: "dock" },
      { a: "dock", b: "square", on: "town" },
    ])
      expect(() =>
        apply({ roads: [{ ...road, ways: [{ by: "walk", minutes: 1 }] }] }),
      ).toThrow(/joins two places/u);
  });

  it("writes a name with $ in it as it is, heading too", () => {
    apply({ update: { square: { name: "Pier $$ & $&" } } });
    expect(read("square").name).toBe("Pier $$ & $&");
    expect(readFileSync(path.join(dir, "square.md"), "utf8")).toContain(
      "# Pier $$ & $&\n",
    );
  });

  it("gives a new place the walk-in minutes it was made with", () => {
    apply({
      create: [
        {
          id: "kiosk",
          name: "Kiosk",
          parent: "town",
          x: 0,
          y: 0,
          entryMinutes: 4,
        },
      ],
    });
    expect(read("kiosk").entryMinutes).toBe(4);
  });

  it("refuses a loop before writing anything", () => {
    expect(() =>
      apply({
        update: {
          town: { parent: "square", map: { x: 9, y: 9 } },
        },
      }),
    ).toThrow(/inside itself/u);
    expect(read("town").parent).toBeUndefined();
    expect(read("town").map).toEqual({ plane: "city", x: 0, y: 0 });
  });

  it("writes a numeric parent id as a string", () => {
    writeFileSync(
      path.join(dir, "101.md"),
      '---\nplace_id: "101"\nname: Room 101\nparent: town\n---\n',
    );
    apply({ update: { square: { parent: "101" } } });
    expect(read("square").parent).toBe("101");
  });

  it("moves a place out to the top, keeping its map", () => {
    apply({
      update: {
        square: { parent: null, map: { x: 0.5, y: 0.5, plane: "city" } },
      },
    });
    expect(read("square").parent).toBeUndefined();
    expect(read("square").map).toEqual({ plane: "city", x: 0.5, y: 0.5 });
  });

  it("writes a road once, on the page asked, and takes it off the other", () => {
    apply({
      roads: [
        {
          a: "dock",
          b: "square",
          on: "square",
          ways: [
            { by: "tram", minutes: 3 },
            { by: "walk", minutes: 8 },
          ],
          note: "Every ten minutes.",
        },
      ],
    });
    expect(read("harbour").connections).toEqual([]);
    expect(readFileSync(path.join(dir, "harbour.md"), "utf8")).not.toContain(
      "connections",
    );
    expect(read("square").connections).toEqual([
      {
        to: "dock",
        ways: [
          { by: "tram", minutes: 3 },
          { by: "walk", minutes: 8 },
        ],
        note: "Every ten minutes.",
      },
    ]);
  });

  it("removes a road with no ways", () => {
    apply({ roads: [{ a: "dock", b: "square", on: "dock", ways: [] }] });
    expect(read("harbour").connections).toEqual([]);
    expect(read("square").connections).toEqual([]);
  });

  it("joins a new place by road in the same save", () => {
    apply({
      create: [{ id: "pier", name: "Pier", parent: "town", x: 0, y: 1 }],
      roads: [
        {
          a: "dock",
          b: "pier",
          on: "pier",
          ways: [{ by: "walk", minutes: 2 }],
        },
      ],
    });
    expect(read("pier").connections).toEqual([
      { to: "dock", ways: [{ by: "walk", minutes: 2 }] },
    ]);
  });

  it("skips what was removed meanwhile and leaves removals to the map", () => {
    const result = apply({
      update: { gone: { name: "Nothing" }, square: { entryMinutes: 4 } },
      roads: [{ a: "gone", b: "square", on: "square", ways: [] }],
      remove: ["dock", "ghost"],
    });
    expect(result.skipped.sort()).toEqual(["ghost", "gone"]);
    expect(result.remove).toEqual(["dock"]);
    expect(read("square").entryMinutes).toBe(4);
    expect(result.renamed).toEqual([]);
  });

  it("reports renames of places already on the map", () => {
    const result = apply({ update: { square: { name: "Plaza" } } });
    expect(result.renamed).toEqual([{ id: "square", name: "Plaza" }]);
    expect(read("square").aliases).toEqual(["Square"]);
  });
});
