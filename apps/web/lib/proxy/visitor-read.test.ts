import { cacheLife } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readShared } from "./visitor-read";

vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));

beforeEach(() => vi.stubEnv("OPENCLAW_GATEWAY_TOKEN", "test"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.mocked(cacheLife).mockClear();
});

/** How many seconds a visitor's read is kept, when the Gateway answers so. */
async function keptFor(path: string, status: number): Promise<number> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status })),
  );
  expect((await readShared(path, 7)).status).toBe(status);
  const life = vi.mocked(cacheLife).mock.lastCall?.[0];
  return (life as { revalidate: number }).revalidate;
}

describe("what visitors share", () => {
  it("is kept for a second, and the wiki's problems for five minutes", async () => {
    expect(await keptFor("stats", 200)).toBe(1);
    expect(await keptFor("wiki/lint", 200)).toBe(300);
  });

  it("never keeps a refusal", async () => {
    expect(await keptFor("wiki/lint", 503)).toBe(1);
  });
});
