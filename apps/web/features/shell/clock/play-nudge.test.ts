import { describe, expect, it } from "vitest";
import { waitsOnPlay } from "./play-nudge";

const NEW_WORLD = {
  canManage: true,
  speed: 0,
  held: false,
  firstPlay: null,
} as const;

describe("waitsOnPlay", () => {
  it("asks the owner of a world nobody has started", () => {
    expect(waitsOnPlay(NEW_WORLD)).toBe(true);
  });

  it("says nothing once time runs or was ever started", () => {
    expect(waitsOnPlay({ ...NEW_WORLD, speed: 1 })).toBe(false);
    expect(
      waitsOnPlay({ ...NEW_WORLD, firstPlay: "2026-12-20T10:00:00.000Z" }),
    ).toBe(false);
  });

  it("says nothing before it knows, to visitors, or over a provider's hold", () => {
    expect(waitsOnPlay({ ...NEW_WORLD, firstPlay: undefined })).toBe(false);
    expect(waitsOnPlay({ ...NEW_WORLD, canManage: false })).toBe(false);
    expect(waitsOnPlay({ ...NEW_WORLD, held: true })).toBe(false);
  });
});
