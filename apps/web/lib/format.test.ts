import { describe, expect, it } from "vitest";
import { formatBytes, shortVersion } from "./format";

describe("formatBytes", () => {
  it("reads like a disk's sizes", () => {
    expect(formatBytes(512)).toBe("512 bytes");
    expect(formatBytes(35_400_000)).toBe("35 MB");
    expect(formatBytes(1_020_000_000)).toBe("1.0 GB");
  });
});

it("numbers a world's versions as its page does", () => {
  expect(["2.0.0", "1.4.0", "10.0.0"].map(shortVersion)).toEqual([
    "2",
    "1.4.0",
    "10",
  ]);
});
