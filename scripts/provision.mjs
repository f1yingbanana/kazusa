#!/usr/bin/env node
/**
 * Sets a world up with nobody at the setup guide: what the guide's last step
 * does (`apps/web/lib/setup/setup.ts`), for a hosted world's first start (see
 * `Dockerfile`). Once a world is set up it does nothing, so every start can run
 * it.
 *
 * `node scripts/provision.mjs [world id]`, `blue-archive` when none is given.
 * The cast is the world's default cast, the player plays its default character,
 * and the clock starts paused, as the guide leaves it: nothing is spent until
 * the owner presses play. The key comes from the environment, never the command
 * line: `KAZUSA_PROVIDER_KEY`, for `KAZUSA_PROVIDER` (default `openrp`).
 *
 * `KAZUSA_CAST` (comma-separated agent ids) replaces the default cast; then
 * nobody is played unless `KAZUSA_PLAY` names one of them. `KAZUSA_START_AT`
 * (`YYYY-MM-DDTHH:MM`, world time) is where the clock starts.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The setup module finds `scripts/` from the frontend's folder, as it runs.
process.chdir(path.join(ROOT, "apps/web"));
const { createSetup } = await import("../apps/web/lib/setup/setup.ts");

const setup = createSetup(path.join(ROOT, "apps/kazusa"));
if (setup.configured()) {
  console.log("The world is set up already.");
  process.exit(0);
}

const world = process.argv[2] ?? "blue-archive";
const value = process.env.KAZUSA_PROVIDER_KEY?.trim();
const provider = process.env.KAZUSA_PROVIDER?.trim() || "openrp";

const chosen = process.env.KAZUSA_CAST?.split(",")
  .map((id) => id.trim())
  .filter(Boolean);

console.log(`Downloading ${world}.`);
const option = await setup.prepare(world);
const cast = chosen?.length ? chosen : [...option.defaultCast];
const play = chosen?.length
  ? process.env.KAZUSA_PLAY?.trim() || undefined
  : option.defaultUserCharacter;
await setup.apply({
  world,
  cast,
  ...(play ? { play } : {}),
  ...(process.env.KAZUSA_START_AT?.trim()
    ? { startAt: process.env.KAZUSA_START_AT.trim() }
    : {}),
  ...(value ? { key: { provider, value } } : {}),
});
console.log(
  `Set up ${option.title}: ${cast.length} characters, clock paused${value ? "" : ", no model key yet"}.`,
);
