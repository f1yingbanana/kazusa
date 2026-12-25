import { afterEach, describe, expect, it, vi } from "vitest";
import { findRegistry, isAddress } from "./registry.mjs";

afterEach(() => vi.unstubAllGlobals());

describe("isAddress", () => {
  it.each([
    ["https://example.com/a", true],
    ["http://localhost:3000/a", true],
    ["http://lab.localhost/a", true],
    ["http://127.0.0.1", true],
    ["http://[::1]:3000", true],
    ["http://example.com/a", false],
    ["http://example.com#.localhost/", false],
    ["http://localhost@example.com/", false],
    ["http://localhost.example.com/", false],
    ["http://127.0.0.1.example.com/", false],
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
    for (const host of [
      "localhost",
      "127.0.0.1",
      "[::1]",
      "[::ffff:127.0.0.1]",
      "192.168.0.5",
    ]) {
      const secure = await registryAt(elsewhere, `https://${host}/harbor.git`);
      await expect(secure.list()).rejects.toThrow("doesn't know");
    }
    for (const [from, to] of [
      [local, local],
      ["https://192.168.0.5", "https://192.168.0.5"],
    ]) {
      const building = await registryAt(from, `${to}/harbor.git`);
      await expect(building.list()).resolves.toHaveLength(1);
    }
    // One whose own address is only taken for private, too.
    const mapped = await registryAt(
      "https://[::ffff:203.0.113.7]",
      "https://192.168.0.5/harbor.git",
    );
    await expect(mapped.list()).rejects.toThrow("doesn't know");
  });

  it("follows a site that moved, but not to this machine", async () => {
    const asked = [];
    const moved = (to) => {
      asked.length = 0;
      vi.stubGlobal("fetch", async (url) => {
        asked.push(new URL(url).origin);
        return url.startsWith("https://example.com")
          ? new Response(null, { status: 308, headers: { location: to } })
          : Response.json({ name: "Harbor Registry" });
      });
      return findRegistry("https://example.com");
    };
    await expect(moved("https://www.example.com/r")).resolves.toMatchObject({
      origin: "https://example.com",
    });
    await expect(moved("http://127.0.0.1:18789/r")).resolves.toBeUndefined();
    expect(asked).toEqual(["https://example.com"]);
    // One that leads round is no registry either.
    await expect(moved("https://example.com/r")).resolves.toBeUndefined();
  });
});
