import { describe, expect, it } from "vitest";
import { renderAuthoredPage } from "./render.ts";

describe("authored character pages", () => {
  it("preserves the entire authored page and resolves names without fetching linked content", () => {
    const page =
      "---\nname: Ada\ncustom: keep me\n---\n# Ada\nKnown by: ada\nHer [[club|old alias]] and [[mira]] matter.\n## A user section\nKeep all of this.\n";
    expect(
      renderAuthoredPage(
        page,
        (id) => ({ club: "Astronomy Club", mira: "Mira Sato" })[id],
      ),
    ).toBe(
      page
        .replace("[[club|old alias]]", "Astronomy Club")
        .replace("[[mira]]", "Mira Sato"),
    );
  });
  it("keeps an unresolved authored label and section reference readable", () => {
    expect(
      renderAuthoredPage(
        "[[unknown|my nickname]] [[club#Evenings]] [[club#C# practice]]",
        (id) => (id === "club" ? "Music Club" : undefined),
      ),
    ).toBe("my nickname Music Club (Evenings) Music Club (C# practice)");
  });
});
