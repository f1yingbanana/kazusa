import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@kazusa/client";
import { dwellMs } from "./director";
import { replayHoldMs, replaySteps } from "./replay";

let sequence = 0;
function line(
  senderId: string,
  heardBy: readonly string[] = [],
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  sequence += 1;
  return {
    id: `m${sequence}`,
    requestId: `r${sequence}`,
    sequence,
    senderId,
    senderName: senderId,
    text: `line ${sequence}`,
    timestamp: sequence * 1_000,
    receipts: heardBy.map((id) => ({ id })),
    ...extra,
  };
}

const members = (messages: readonly ChatMessage[], playerId = "sensei") =>
  replaySteps(messages, playerId).map((step) => step.members);

describe("replaySteps", () => {
  it("has whoever says a line and whoever it reached there for it", () => {
    expect(members([line("makoto", ["chiaki"])])).toEqual([
      ["makoto", "chiaki"],
    ]);
  });

  it("keeps people in the order they came, and adds who comes later", () => {
    expect(
      members([
        line("makoto", ["chiaki"]),
        line("chiaki", ["makoto"]),
        line("ibuki", ["chiaki", "makoto"]),
      ]),
    ).toEqual([
      ["makoto", "chiaki"],
      ["makoto", "chiaki"],
      ["makoto", "chiaki", "ibuki"],
    ]);
  });

  it("lets go of someone the next line no longer reaches", () => {
    expect(
      members([line("chiaki", ["makoto", "ibuki"]), line("makoto", ["ibuki"])]),
    ).toEqual([
      ["chiaki", "makoto", "ibuki"],
      ["makoto", "ibuki"],
    ]);
  });

  it("never counts the player, who is not drawn", () => {
    expect(
      members([line("sensei", ["ibuki"]), line("ibuki", ["sensei"])]),
    ).toEqual([["ibuki"], ["ibuki"]]);
  });

  it("puts lines in the order they were said", () => {
    const first = line("makoto");
    const second = line("ibuki", ["makoto"]);
    expect(
      replaySteps([second, first], "sensei").map((step) => step.message.id),
    ).toEqual([first.id, second.id]);
  });

  it("leaves out stickers and pictures", () => {
    const sticker = line("ibuki", ["makoto"], { type: "sticker" });
    const picture = line("sensei", ["makoto"], { type: "picture" });
    const said = line("makoto", ["ibuki"]);
    expect(
      replaySteps([sticker, picture, said], "sensei").map(
        (step) => step.message.id,
      ),
    ).toEqual([said.id]);
  });

  it("has a line nobody else heard said alone", () => {
    expect(members([line("iroha")])).toEqual([["iroha"]]);
  });
});

describe("replayHoldMs", () => {
  const message = { text: "Did the pudding survive the night?" };

  it("holds a line that is read for its reading time", () => {
    expect(replayHoldMs(message, false)).toBe(dwellMs(message));
  });

  it("holds a line that is heard only until it is typed out", () => {
    expect(replayHoldMs(message, true)).toBeLessThan(dwellMs(message));
    expect(replayHoldMs(message, true)).toBeGreaterThan(0);
  });
});
