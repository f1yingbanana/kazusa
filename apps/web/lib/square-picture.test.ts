import { expect, it } from "vitest";
import { isAnimated } from "./square-picture";

it("tells a moving picture from a still one", async () => {
  const moves = (type: string, start: string) =>
    isAnimated(new Blob([start], { type }));
  expect(await moves("image/gif", "GIF89a")).toBe(true);
  expect(await moves("image/webp", "RIFF....WEBPVP8X....ANIM")).toBe(true);
  expect(await moves("image/webp", "RIFF....WEBPVP8 ")).toBe(false);
  expect(await moves("image/png", ".PNG....IHDR....acTL")).toBe(true);
  expect(await moves("image/png", ".PNG....IHDR....IDAT")).toBe(false);
  expect(await moves("image/avif", "....ftypavis")).toBe(true);
  expect(await moves("image/avif", "....ftypavif")).toBe(false);
  expect(await moves("image/jpeg", "ANIM acTL")).toBe(false);
});
