// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { skippedUpdateVersion, skipUpdate } from "./skipped";

afterEach(() => {
  document.cookie = "kazusa-skipped-update=; Path=/; Max-Age=0";
});

it("remembers the exact skipped release and announces changes to subscribers", () => {
  expect(skippedUpdateVersion()).toBeNull();
  let changes = 0;
  const listener = () => changes++;
  window.addEventListener("kazusa:skipped-update", listener);
  skipUpdate("v1.2.3+test/1");
  expect(skippedUpdateVersion()).toBe("v1.2.3+test/1");
  expect(changes).toBe(1);
  skipUpdate("v1.2.4");
  expect(skippedUpdateVersion()).toBe("v1.2.4");
  window.removeEventListener("kazusa:skipped-update", listener);
});

it("ignores a malformed cookie", () => {
  document.cookie = "kazusa-skipped-update=%broken; Path=/";
  expect(skippedUpdateVersion()).toBeNull();
});
