import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildPlugin, PLUGIN } from "./build-plugin.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Beside the real bundle, so `openclaw` resolves from it as it would.
const OUT = path.join(ROOT, PLUGIN, `.dist-test-${process.pid}`);

describe("the plugin bundle", () => {
  afterAll(() => {
    rmSync(OUT, { recursive: true, force: true });
  });

  it("loads as the plugin, and finds its files where the source does", async () => {
    const { outfile } = await buildPlugin(ROOT, OUT);
    const bundle = readFileSync(outfile, "utf8");
    // Every file that finds its own place does it through the bundle's place.
    const places = [
      ...bundle.matchAll(/new URL\("([^"]+)", import\.meta\.url\)\.href/g),
    ].map(([, relative]) => relative);
    expect(places).toContain("../src/shared-dir.ts");
    for (const relative of places)
      expect(
        existsSync(fileURLToPath(new URL(relative, pathToFileURL(outfile)))),
      ).toBe(true);
    // OpenClaw is the host's own, never a copy.
    expect(bundle).not.toMatch(/function definePluginEntry\b/);
    const { default: entry } = await import(pathToFileURL(outfile).href);
    expect(entry).toMatchObject({ id: "kazusa" });
    expect(typeof entry.register).toBe("function");
  });
});
