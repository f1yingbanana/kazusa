/**
 * Until 0.11.1 setup fetched worlds ahead of the pick into
 * `apps/kazusa/library/`, 2.7 GB each, and put the world it replaced there too.
 * Nothing reads it any more, but one of those may have been played, so each is
 * looked at before it goes (`clearAway`).
 */
import { readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { findGit } from "../apps/kazusa/plugins/kazusa/src/world/git.ts";
import {
  clearAway,
  dropCopies,
} from "../apps/kazusa/plugins/kazusa/src/world/old-worlds.ts";

/** Only worlds found untouched get in, so what is left of one can go. */
const TRASH = ".deleting";

/**
 * Empties the library and removes it, a world at a time. Never throws: what
 * can't be moved stays for the next start. Returns where worlds were kept.
 */
export async function clearLibrary(root) {
  const appDir = path.join(root, "apps/kazusa");
  const library = path.join(appDir, "library");
  const trash = path.join(library, TRASH);
  const kept = [];
  const attempt = async (step) => {
    try {
      await step();
    } catch {
      // The next start tries again.
    }
  };
  await attempt(() => dropCopies(appDir));
  // The installer's choice about fetching ahead.
  await attempt(() => rm(path.join(appDir, "install.json"), { force: true }));
  await attempt(async () => {
    const entries = await readdir(library, { withFileTypes: true });
    await rm(trash, { recursive: true, force: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === TRASH) continue;
      await attempt(async () => {
        const dir = path.join(library, entry.name);
        const aside = await clearAway(findGit(root), dir, { appDir, trash });
        if (aside) kept.push(aside);
      });
    }
    await rm(path.join(library, ".DS_Store"), { force: true });
    await rmdir(library);
  });
  return kept;
}
