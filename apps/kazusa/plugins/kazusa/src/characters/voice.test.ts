import { describe, expect, it } from "vitest";
import { characterVoice } from "./card.ts";
import { parsePage } from "../memory/page.ts";

const page = (body: string) =>
  parsePage(
    `---\nname: Akane Murokasa\n---\n\n# Akane\n\nA C&C maid.\n\n${body}`,
    "characters/akane-murokasa.md",
  );

describe("characterVoice", () => {
  it("takes the inner voice and only the quoted voice lines", () => {
    const voice = characterVoice(
      page(
        [
          "## Inner voice\n\nKnown by: akane-murokasa\n\nGentle, composed, fond of explosives.",
          "## Voice examples\n\nKnown by: akane-murokasa\n\n> Good morning, Master.\n> Heehee.\n\n> Shall I pour you a cup?\n\nYou are Akane Murokasa, a student living in Kivotos. Respond as yourself.",
        ].join("\n\n"),
      ),
    );
    expect(voice).toEqual({
      name: "Akane Murokasa",
      who: "Gentle, composed, fond of explosives.",
      lines: "> Good morning, Master.\n> Heehee.\n\n> Shall I pour you a cup?",
    });
  });

  it("reads the older layout, and the lead when there is no inner voice", () => {
    expect(
      characterVoice(
        page(
          "## Core personality traits\n\nCheerful and kind.\n\n## Speaking style and voice lines\n\n> Yay!",
        ),
      ),
    ).toMatchObject({ who: "Cheerful and kind.", lines: "> Yay!" });
    expect(characterVoice(page("## Voice examples\n\n> Hello."))).toMatchObject(
      { who: "A C&C maid.", lines: "> Hello." },
    );
  });

  it("is nothing without voice lines", () => {
    expect(characterVoice(page("## Inner voice\n\nQuiet."))).toBeUndefined();
  });
});
