#!/usr/bin/env node
/**
 * Saves a model key given to a container before anyone sets the world up, so
 * the setup guide skips its key step (see `Dockerfile`). The key comes from the
 * environment, never the command line: `KAZUSA_PROVIDER_KEY`, for
 * `KAZUSA_PROVIDER` (default `openrp`). Without one, or once a world is set up
 * or a key saved, it does nothing, so every start can run it. A key that can't
 * be saved (a provider nobody offers) is said and left: the guide asks for one,
 * where failing here would keep the container from ever starting.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const value = process.env.KAZUSA_PROVIDER_KEY?.trim();
if (!value) process.exit(0);
const provider = process.env.KAZUSA_PROVIDER?.trim() || "openrp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The setup module finds `scripts/` from the frontend's folder, as it runs.
process.chdir(path.join(ROOT, "apps/web"));
const { createSetup } = await import("../apps/web/lib/setup/setup.ts");

try {
  await createSetup(path.join(ROOT, "apps/kazusa")).presetKey({
    provider,
    value,
  });
} catch (error) {
  console.warn(
    `KAZUSA_PROVIDER_KEY wasn't saved, so setup will ask for a key: ${error.message}`,
  );
}
