import type { JournalEvent } from "@kazusa/client";
import { expect, it } from "vitest";
import { RECENT_KINDS, recentEventText } from "./recent";

const names = {
  characterName: (id: string) => id,
  placeName: (id: string) => id,
};
const base = { seq: 1, simTime: 0, actors: ["Alice"] };

it("includes attention decisions without filling Recent with sent messages or dreams", () => {
  expect(RECENT_KINDS).toContain("attention.decided");
  expect(RECENT_KINDS).not.toContain("message.sent");
  expect(RECENT_KINDS).not.toContain("memory.consolidated");
});

it("counts every message in ignored bursts", () => {
  const event: JournalEvent = {
    ...base,
    kind: "attention.decided",
    payload: {
      outcome: "ignored",
      lines: [
        {
          sender: "Bob",
          chatId: "direct:one",
          messageId: "1",
          excerpt: "Hello",
          count: 3,
        },
        {
          sender: "Eve",
          chatId: "direct:two",
          messageId: "2",
          excerpt: "Anyone there?",
        },
      ],
    },
  };
  expect(recentEventText(event, names)).toEqual({
    title: "Ignored 4 messages",
    detail: "Bob: “Hello”\nEve: “Anyone there?”",
  });
});

it("distinguishes deferring a message from ignoring it", () => {
  const event: JournalEvent = {
    ...base,
    kind: "attention.decided",
    payload: {
      outcome: "deferred",
      lines: [
        {
          sender: "Bob",
          chatId: "direct:one",
          messageId: "1",
          excerpt: "Lunch?",
        },
      ],
      activity: {
        type: "studying",
        description: "Finishing class",
        endAt: Date.UTC(2026, 10, 28, 12),
      },
    },
  };
  expect(recentEventText(event, names)).toEqual({
    title: "Deferred a message",
    detail: "Bob: “Lunch?”\nUntil 12:00 · Finishing class",
  });
});

it("does not label stopping a conversation as ignoring a message", () => {
  expect(
    recentEventText(
      {
        ...base,
        kind: "attention.decided",
        payload: { lines: [], tunedOut: "huddle:one" },
      },
      names,
    ).title,
  ).toBe("Stopped following a conversation");
});

it("describes crossing paths between named places", () => {
  expect(
    recentEventText(
      {
        ...base,
        kind: "location.noticed",
        payload: {
          subjects: ["Bob"],
          placeId: "Cafe",
          between: "Library",
          moment: "meet",
          word: "spotted",
          probability: 1,
          roll: 0,
          source: "test",
        },
      },
      names,
    ),
  ).toEqual({ title: "Passed Bob", detail: "Between Cafe and Library" });
});
