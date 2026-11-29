import { describe, it, expect } from "vitest";
import { cleanText, roleplayRequest } from "./prompt.mjs";
const body = {
  messages: [
    {
      role: "system",
      content:
        "<!-- openclaw:attempt:STABLE -->\n## SOUL.md\n# Alice\nKnown by: alice\nShe likes [[music_room|the music room]].\n## IDENTITY.md\n# Alice\n---\nname: Alice\n---\n## Profile\nA student.\n## MEMORY.md\n# My memory\nA promise is still uncertain.\n<!-- /openclaw:attempt:STABLE -->\n# Kazusa Character Perspective\nOld host instructions.\nCurrent model identity: private/model",
    },
    {
      role: "user",
      content:
        "[Thu 2026-11-05 00:00] What you remember of the last while\n\n### chat:direct:bob\n[you 07:00] Maybe tomorrow.\n[bob] [face=happy] Fine.",
    },
    {
      role: "user",
      content:
        "[Thu 2026-11-05 07:07] Current simulation time\n\n### Current activity\nStudying.\n\n### Where you are\nMusic Room `music_room`.\nWith you: nobody.\nAround you: Hall `hall` 2 min\n\n### How you feel\nsocial: low\n\n### Your state\nmood: calm\n\n### On your mind\nYou suspect Bob forgot.",
    },
    {
      role: "user",
      content:
        "[Thu 2026-11-05 07:07]\n- [Bob `bob` Thu 2026-11-05 07:07] (chat:direct:bob): Want lunch?\n\n(Speak only if something new.)",
    },
    { role: "user", content: " " },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "send_message",
        description: "Speak",
        parameters: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        },
      },
    },
  ],
};
describe("roleplay-first projection", () => {
  it("preserves tools exactly, original facts/uncertainty and routing, without mutating the capture", () => {
    const original = structuredClone(body);
    const clean = roleplayRequest(body, "You are {name}.");
    expect(body).toEqual(original);
    expect(clean.body.tools).toBe(body.tools);
    const text = clean.body.messages.map((m) => m.content).join("\n");
    for (const fact of [
      "Maybe tomorrow.",
      "You suspect Bob forgot.",
      "social: low",
      "mood: calm",
      "chat:direct:bob",
      "hall",
      "Want lunch?",
    ])
      expect(text).toContain(fact);
    expect(text).not.toContain("lonely");
    expect(text).not.toContain("Current model identity");
    expect(text).not.toContain("Old host instructions");
    expect(text).not.toContain("Speak only");
    expect(text).not.toContain("Known by:");
    expect(text).not.toContain("<!--");
    expect(text).not.toContain("name: Alice");
  });
  it("does not mistake instructions mentioning the clock for the current situation", () => {
    const capture = structuredClone(body);
    capture.messages.splice(1, 0, {
      role: "user",
      content:
        "Check Current simulation time and MEMORY.md. Use `start_task`. No real state here.",
    });
    const text = roleplayRequest(capture, "You are {name}.")
      .body.messages.map((m) => m.content)
      .join("\n");
    expect(text).toContain("Your body and mood");
    expect(text).toContain("social: low");
    expect(text).not.toContain("No real state here.");
    expect(text).not.toContain("MEMORY.md");
  });
  it("rejects a tool-loop continuation rather than losing its assistant/tool protocol", () => {
    expect(() =>
      roleplayRequest(
        {
          ...body,
          messages: [...body.messages, { role: "tool", content: "done" }],
        },
        "You are {name}.",
      ),
    ).toThrow("initial model call");
  });
  it("cleans link labels and expression syntax without rewriting their meaning", () => {
    expect(
      cleanText(
        "---\nname: Alice\n---\nKnown by: alice\n[[music_room|Music Room]] [face=shy] [sticker=laughing]",
      ),
    ).toBe("Music Room (shy) (sends a laughing sticker)");
  });
});
