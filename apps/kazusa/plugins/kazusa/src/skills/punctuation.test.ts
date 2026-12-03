import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** The skills every character reads, as they ship. */
const SHARED_SKILLS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../shared/skills",
);

function markdownUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownUnder(full);
    return entry.name.endsWith(".md") ? [full] : [];
  });
}

describe("character skills", () => {
  // What a model reads it writes back: an em dash or centre dot here turns up
  // in every character's speech.
  it("have no em dashes or centre dots", () => {
    const found = markdownUnder(SHARED_SKILLS).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, at) =>
          /[—·]/.test(line)
            ? [`${path.relative(SHARED_SKILLS, file)}:${at + 1}`]
            : [],
        ),
    );
    expect(found).toEqual([]);
  });
});
