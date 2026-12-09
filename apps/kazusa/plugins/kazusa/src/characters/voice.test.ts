import { describe, expect, it } from "vitest";
import { characterVoice, voiceGaps } from "./card.ts";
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

  it("takes the lead when the card has no part only they know", () => {
    expect(characterVoice(page("## Voice examples\n\n> Hello."))).toMatchObject(
      { who: "A C&C maid.", lines: "> Hello." },
    );
    expect(
      characterVoice(page("## Speaking style and voice lines\n\n> Yay!")),
    ).toMatchObject({ lines: "> Yay!" });
  });

  it("is nothing without voice lines or prose on how they talk", () => {
    expect(characterVoice(page("## Inner voice\n\nQuiet."))).toBeUndefined();
  });

  it("finds the inner voice by what it is, whatever its title", () => {
    for (const title of [
      "Inside Akane's Head",
      "Inside Your Head",
      "Inside the Great Akane's Head",
      "Inside Akane’s Heart",
    ])
      expect(
        characterVoice(
          page(
            `## Profile\n\n- Age: 17\n\n## ${title}\n\nKnown by: akane-murokasa\n\nYou tidy.\n\n## Voice examples\n\n> Hello.`,
          ),
        ),
      ).toMatchObject({ who: "You tidy.", lines: "> Hello." });
  });

  it("takes the first part only they know when no title says inner voice", () => {
    expect(
      characterVoice(
        page(
          [
            "## Profile\n\n- Age: 17",
            "## Voice & Mannerisms\n\nKnown by: akane-murokasa\n\nSoft-spoken.",
            "## Being a Maid\n\nKnown by: akane-murokasa\n\nYou serve.",
            "## Voice examples\n\nKnown by: akane-murokasa\n\n> Hello.",
          ].join("\n\n"),
        ),
      ),
    ).toMatchObject({ who: "You serve.", lines: "> Hello." });
  });

  it("reads quotes whatever their indentation", () => {
    expect(
      characterVoice(
        page(
          "## Inner voice\n\nCalm.\n\n## Voice examples\n\n1. Teasing a student; scripted dialogue.\n\n   > This is Rinny!\n\n2. At night.\n\n   > Can't say no to that.\n   > Ever.",
        ),
      ),
    ).toMatchObject({
      lines: "> This is Rinny!\n\n> Can't say no to that.\n> Ever.",
    });
  });

  it("falls back to how they talk in prose when the card quotes nothing", () => {
    expect(
      characterVoice(
        page(
          "## Inside Akane's Head\n\nKnown by: akane-murokasa\n\nYou tidy.\n\n## Voice & Mannerisms\n\nKnown by: akane-murokasa\n\nYou talk in a rush: \"What does this do?\"",
        ),
      ),
    ).toMatchObject({
      who: "You tidy.",
      lines: 'You talk in a rush: "What does this do?"',
    });
  });

  it("says what a card lacks for the reminder", () => {
    expect(
      voiceGaps(
        page(
          "## Inside Akane's Head\n\nKnown by: akane-murokasa\n\nYou tidy.\n\n## Voice examples\n\n> Hello.",
        ),
      ),
    ).toEqual([]);
    expect(voiceGaps(page("## Profile\n\n- Age: 17"))).toEqual([
      expect.stringContaining("no inner voice"),
      expect.stringContaining("no voice lines"),
    ]);
  });
});
