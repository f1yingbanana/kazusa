import { describe, expect, it } from "vitest";
import { characterVoice, voiceGaps } from "./card.ts";
import { parsePage } from "../memory/page.ts";

const page = (body: string) =>
  parsePage(
    `---\nname: Akane Murokasa\n---\n\n# Akane\n\nA C&C maid.\n\n${body}`,
    "characters/akane-murokasa.md",
  );

describe("characterVoice", () => {
  it("takes every part only they know, under its title, in the card's order", () => {
    const voice = characterVoice(
      page(
        [
          "## Profile\n\n- Age: 17",
          "## Inside Akane's Head\n\nKnown by: akane-murokasa\n\nYou tidy.",
          "## With the club\n\nKnown by: c-and-c\n\nThey trust her.",
          "## Voice examples\n\nKnown by: akane-murokasa\n\n1. At breakfast.\n\n   > Good morning, Master.",
        ].join("\n\n"),
      ),
    );
    expect(voice).toEqual({
      name: "Akane Murokasa",
      who: "Inside Akane's Head\n\nYou tidy.\n\nVoice examples\n\n1. At breakfast.\n\n   > Good morning, Master.",
    });
  });

  it("matches no section title: any part marked as theirs counts", () => {
    expect(
      characterVoice(
        page("## Being a Maid\n\nKnown by: akane-murokasa\n\nYou serve."),
      ),
    ).toMatchObject({ who: "Being a Maid\n\nYou serve." });
  });

  it("is the lead when no part is theirs alone", () => {
    expect(characterVoice(page("## Voice examples\n\n> Hello."))).toEqual({
      name: "Akane Murokasa",
      who: "A C&C maid.",
    });
  });

  it("says what a card lacks for the reminder", () => {
    expect(
      voiceGaps(page("## Inside\n\nKnown by: akane-murokasa\n\nYou tidy.")),
    ).toEqual([]);
    expect(voiceGaps(page("## Profile\n\n- Age: 17"))).toEqual([
      expect.stringContaining("Known by: akane-murokasa"),
    ]);
  });
});
