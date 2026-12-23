import { afterEach, describe, expect, it, vi } from "vitest";
import { findRegistry, isAddress } from "./registry.mjs";

afterEach(() => vi.unstubAllGlobals());

describe("isAddress", () => {
  it.each([
    ["https://example.com/a", true],
    ["http://localhost:3000/a", true],
    ["http://lab.localhost/a", true],
    ["http://127.0.0.1", true],
    ["http://example.com/a", false],
    ["http://example.com#.localhost/", false],
    ["http://localhost@example.com/", false],
    ["http://localhost.example.com/", false],
    ["https://", false],
    ["ext::sh -c id", false],
    ["file:///etc/passwd", false],
  ])("%s: %s", (url, taken) => {
    expect(isAddress(url)).toBe(taken);
  });
});

describe("findRegistry", () => {
  /** A registry at `origin` whose one world is in `repository`. */
  function registryAt(origin, repository, worlds = "/worlds") {
    const world = {
      id: "1",
      name: "Harbor",
      page: `${origin}/harbor`,
      repository,
      version: 1,
      commit: "a".repeat(40),
    };
    vi.stubGlobal("fetch", async (url) =>
      Response.json(
        new URL(url).pathname.startsWith("/.well-known/")
          ? { name: "Harbor Registry", "worlds.v1": worlds }
          : { data: [world] },
      ),
    );
    return findRegistry(origin);
  }

  it("won't be sent to this machine by one elsewhere", async () => {
    const elsewhere = "https://example.com";
    const local = "http://localhost:18789";
    const good = await registryAt(elsewhere, "https://example.org/harbor.git");
    await expect(good.list()).resolves.toHaveLength(1);
    const bad = await registryAt(elsewhere, `${local}/harbor.git`);
    await expect(bad.list()).rejects.toThrow("doesn't know");
    const worlds = await registryAt(elsewhere, elsewhere, `${local}/worlds`);
    await expect(worlds.list()).resolves.toEqual([]);
    const building = await registryAt(local, `${local}/harbor.git`);
    await expect(building.list()).resolves.toHaveLength(1);
  });
});
