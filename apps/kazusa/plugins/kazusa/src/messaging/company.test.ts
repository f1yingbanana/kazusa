import { describe, expect, it } from "vitest";
import { companyIn, formatCompany, type CompanyChat } from "./company.ts";

const CHATS: Record<string, CompanyChat> = {
  "huddle:desk": { kind: "huddle", members: ["alice", "bob", "carol"] },
  "direct:alice-dan": { kind: "direct", members: ["alice", "dan"] },
  "group:club": { kind: "group", members: ["alice", "bob", "erin"] },
  "huddle:hall": { kind: "huddle", members: ["alice", "fay"] },
};
const line = (
  sender: string,
  chatId: string,
  timestamp: number,
  senderName?: string,
) => ({
  sender,
  chatId,
  timestamp,
  ...(senderName ? { senderName } : {}),
});

describe("companyIn", () => {
  it("names who spoke where they spoke too, in the order they first talked", () => {
    const company = companyIn(
      "alice",
      [
        line("bob", "huddle:desk", 1),
        line("alice", "huddle:desk", 2),
        line("carol", "huddle:desk", 3),
        // Texted, no answer yet: still someone they talked with.
        line("alice", "direct:alice-dan", 4),
        line("bob", "group:club", 5),
        line("alice", "group:club", 6),
        // Only listened: not company.
        line("fay", "huddle:hall", 7),
      ],
      (id) => CHATS[id],
    );
    expect(company.map(({ id }) => id)).toEqual(["bob", "carol", "dan"]);
    expect(formatCompany(company)).toBe(
      "bob (in person and by text), carol (in person), dan (by text)",
    );
  });

  it("names a guest, who has no page to look up", () => {
    const company = companyIn(
      "alice",
      [
        line("guest:discord-abc123defg", "group:club", 1, "Kai"),
        line("alice", "group:club", 2),
      ],
      (id) => CHATS[id],
    );
    expect(formatCompany(company)).toBe(
      "Kai `guest:discord-abc123defg` (by text)",
    );
  });

  it("is nobody when they said nothing", () => {
    expect(
      companyIn("alice", [line("bob", "huddle:desk", 1)], (id) => CHATS[id]),
    ).toEqual([]);
  });
});
