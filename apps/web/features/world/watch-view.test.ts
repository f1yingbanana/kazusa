import { describe, expect, it } from "vitest";
import type { ChatInfo } from "@/lib/source/chats/types";
import { followedTalk } from "./watch-view";

const huddle = (
  id: string,
  members: string[],
  extra: Partial<ChatInfo> = {},
): ChatInfo => ({
  id,
  name: id,
  type: "huddle",
  members,
  placeId: "kitchen",
  ...extra,
});
const at = (timestamp: number) => ({
  lastMessage: { sequence: 1, text: "", timestamp },
});

describe("followedTalk", () => {
  it("follows someone into the talk they are in now, their own included, ended ones left out", () => {
    const observed = [
      huddle("old", ["fuuka", "juri"], { ended: true, ...at(9) }),
      huddle("alone", ["fuuka"], at(5)),
      huddle("other", ["juri", "haruna"], at(7)),
      { ...huddle("dm", ["fuuka", "juri"], at(8)), type: "direct" as const },
    ];
    expect(followedTalk("fuuka", [], observed).observed?.id).toBe("alone");
    expect(followedTalk("kei", [], observed)).toEqual({
      own: null,
      observed: null,
    });
  });

  it("is yours when you're in it too", () => {
    const yours = huddle("h", ["me", "fuuka"]);
    expect(followedTalk("fuuka", [yours], [yours])).toEqual({
      own: yours,
      observed: null,
    });
  });
});
