import { expect, it } from "vitest";
import { isPrivate } from "./address.ts";

it.each([
  ["https://example.com/a", false],
  ["https://93.184.215.14", false],
  ["https://[2606:4700::1111]", false],
  ["https://10.0.0.9", true],
  ["https://192.168.0.5/harbor.git", true],
  ["https://172.31.0.1", true],
  ["https://169.254.169.254", true],
  ["https://100.100.0.1", true],
  // One written another way.
  ["https://0x7f.1", true],
  ["https://3232235525", true],
  ["https://[::1]", true],
  ["https://[::ffff:10.0.0.9]", true],
  ["https://[fd00::1]", true],
  ["https://[fe80::1]", true],
  ["https://router", true],
  ["https://nas.local./x", true],
  ["https://a.localhost", true],
  ["https://localhost.localdomain", true],
  // 192.168.0.5, by 6to4.
  ["https://[2002:c0a8:5::1]", true],
  ["not an address", true],
])("%s: %s", (url, own) => {
  expect(isPrivate(url)).toBe(own);
});
