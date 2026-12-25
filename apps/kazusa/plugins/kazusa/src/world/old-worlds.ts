import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import { devNull } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { needRoom } from "./file-problem.ts";
import { pipeGit, withConfig, type GitBinary } from "./git.ts";
import { openedWorld, PLAY } from "./repo.ts";
import {
  clearGameRows,
  closeShared,
  gameState,
  hasGameRows,
  settleDatabases,
  SHARED_DB,
} from "./saves.ts";

/**
 * Taking a world out of the way, for another or for good. One that somebody may
 * have played or worked on is never deleted: it goes to `old-worlds/` (the
 * kazusa skill's `references/worlds.md` §3).
 */

/**
 * A world's parts with what makes it one last: until those have moved, it is
 * still there to be asked about, and what has moved isn't yet taken for one.
 */
export const gitLast = (parts: readonly string[]): string[] => {
  const last = (part: string) =>
    Number(part === ".git" || part === "openclaw.json");
  return parts.toSorted((a, b) => last(a) - last(b));
};

const codeOf = (error: unknown): string =>
  (error as NodeJS.ErrnoException).code ?? "";

/**
 * Renames, waiting out a file another program holds for a moment: on Windows,
 * antivirus and the search indexer open what a clone just wrote.
 */
export async function move(from: string, to: string): Promise<void> {
  for (let wait = 100; ; wait *= 2)
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(codeOf(error)) || wait > 6400)
        throw error;
      await sleep(wait);
    }
}

/** Finder makes these by itself. */
const isFinders = (file: string) => path.basename(file) === ".DS_Store";

/** What the check goes by, whatever a world's own git says: nothing runs. */
const ALONE = { "core.fsmonitor": "false", "core.hooksPath": devNull };

/**
 * Whether the world in `dir` is as it was downloaded, or as its file had it, so
 * deleting it loses nothing: no save, stash, branch or commit was ever made in
 * it, and no file added or changed, ignored ones too. Files that are gone don't
 * count. False when git can't say, or warns of anything.
 */
async function isUntouched(
  bin: GitBinary,
  dir: string,
  isLeft: (part: string) => boolean,
): Promise<boolean> {
  const alone = withConfig(bin, ALONE);
  const ask = async (args: string[], index?: string) => {
    const env = index ? { ...alone.env, GIT_INDEX_FILE: index } : alone.env;
    const { stdout, done } = pipeGit({ ...bin, env }, dir, args);
    const [said, warned] = await Promise.all([text(stdout), done]);
    if (warned) throw new Error(warned);
    return said;
  };
  const index = path.join(dir, ".git", "kazusa-untouched-index");
  try {
    const lines = async (args: string[]) =>
      (await ask(args)).trim().split("\n");
    const [play] = await lines(["rev-parse", "--verify", `refs/heads/${PLAY}`]);
    const file = openedWorld(dir)?.commit;
    const refs = await lines([
      "for-each-ref",
      "--format=%(refname) %(objectname) %(*objectname)",
    ]);
    for (const ref of refs) {
      const [name, own, named] = ref.split(" ");
      if (name.startsWith("refs/saves/")) return false;
      if (![play, file].includes(named || own)) return false;
    }
    // What a commit since undone or left would still be found by.
    for (const ref of ["HEAD", `refs/heads/${PLAY}`]) {
      const stood = await lines(["log", "--walk-reflogs", "--format=%H", ref]);
      if (stood.some((commit) => commit !== play)) return false;
    }
    // Added to git and then changed back.
    if (await ask(["diff-index", "--cached", "--diff-filter=d", play]))
      return false;
    // Through an index of its own: the world's may say not to look at a file.
    // An opened file's game lies over the version it was played on.
    await ask(["read-tree", file ?? play], index);
    const status = await ask(
      [
        "status",
        "--porcelain",
        "-z",
        "--untracked-files=all",
        "--ignored",
        "--no-renames",
        "--ignore-submodules=none",
      ],
      index,
    );
    return status
      .split("\0")
      .filter(Boolean)
      .every((entry) => {
        const name = entry.slice(3);
        return (
          isLeft(name.split("/")[0]) ||
          isFinders(name) ||
          // Of the file's index against `play`, nothing: that is the game.
          [" ", "D"].includes(entry[1])
        );
      });
  } catch {
    return false;
  } finally {
    await rm(index, { force: true }).catch(() => {});
  }
}

/** Where copies wait in a world's new folder until all of them are there. */
const COPYING = ".copying";

/** Removes copies cut short: what they were made of is still in its place. */
export async function dropCopies(appDir: string): Promise<void> {
  const all = path.join(appDir, "old-worlds");
  for (const entry of await readdir(all, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(all, entry.name);
    await rm(path.join(dir, COPYING), { recursive: true, force: true });
    await rmdir(dir).catch(() => {});
  }
}

/** Removes the folders in `dir` that hold nothing, and `dir` if it does too. */
async function removeEmpty(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true }))
    if (entry.isDirectory()) await removeEmpty(path.join(dir, entry.name));
  await rmdir(dir).catch(() => {});
}

async function sizeOf(file: string): Promise<number> {
  const stats = await lstat(file);
  if (!stats.isDirectory()) return stats.size;
  let bytes = 0;
  for (const name of await readdir(file))
    bytes += await sizeOf(path.join(file, name));
  return bytes;
}

/** Renames all of `parts`, or none: what had moved goes back. */
async function moveAll(
  from: string,
  to: string,
  parts: readonly string[],
): Promise<void> {
  const moved: string[] = [];
  try {
    for (const part of parts) {
      await mkdir(path.dirname(path.join(to, part)), { recursive: true });
      await move(path.join(from, part), path.join(to, part));
      moved.push(part);
    }
  } catch (error) {
    for (const part of moved.toReversed())
      await move(path.join(to, part), path.join(from, part));
    throw error;
  }
}

/**
 * Moves `parts` of the world in `dir` to a folder of their own in
 * `old-worlds/`, copies `copies` there, and removes `dir` once it's empty.
 * Returns that folder. When it fails the world is still whole in `dir`.
 */
export async function setAside(
  appDir: string,
  dir: string,
  parts: readonly string[],
  copies: readonly string[] = [],
): Promise<string> {
  const all = path.join(appDir, "old-worlds");
  await mkdir(all, { recursive: true });
  // Local time, as the player would name it: `world-2026-11-14-16-18`.
  const now = new Date();
  const name = [
    "world",
    now.getFullYear(),
    ...[
      now.getMonth() + 1,
      now.getDate(),
      now.getHours(),
      now.getMinutes(),
    ].map((part) => String(part).padStart(2, "0")),
  ].join("-");
  let into = path.join(all, name);
  for (let nth = 2; ; nth++)
    try {
      await mkdir(into);
      break;
    } catch (error) {
      if (codeOf(error) !== "EEXIST") throw error;
      into = path.join(all, `${name}-${nth}`);
    }
  const ordered = gitLast(parts);
  const copying = path.join(into, COPYING);
  try {
    // A container's `world/` is a disk of its own, which nothing is renamed
    // from.
    const isElsewhere = await moveAll(dir, into, ordered).then(
      () => false,
      (error: unknown) => {
        if (codeOf(error) === "EXDEV") return true;
        throw error;
      },
    );
    const copied = isElsewhere ? [...ordered, ...copies] : copies;
    try {
      let bytes = 0;
      for (const part of copied) bytes += await sizeOf(path.join(dir, part));
      if (bytes) needRoom(into, bytes);
      for (const part of copied)
        await cp(path.join(dir, part), path.join(copying, part), {
          recursive: true,
          verbatimSymlinks: true,
        });
    } catch (error) {
      if (!isElsewhere) await moveAll(into, dir, ordered);
      throw error;
    }
    await moveAll(copying, into, copied);
    await rm(copying, { recursive: true, force: true });
    if (isElsewhere)
      for (const part of ordered)
        await rm(path.join(dir, part), { recursive: true, force: true });
  } catch (error) {
    await rm(copying, { recursive: true, force: true }).catch(() => {});
    await removeEmpty(into);
    throw error;
  }
  await rmdir(dir).catch(() => {});
  return into;
}

/**
 * Takes the world in `dir` away: deleted when it's untouched, by way of `trash`
 * on the same disk so that a part-deleted one is never taken for somebody's,
 * and set aside otherwise. `isLive` for the one in `world/`: what this machine
 * keeps there stays, and the game goes with the world it was played in. Returns
 * where it was set aside, if it was. When it fails nothing has gone.
 */
export async function clearAway(
  bin: GitBinary | undefined,
  dir: string,
  {
    appDir,
    trash,
    isLive = false,
  }: {
    readonly appDir: string;
    readonly trash: string;
    readonly isLive?: boolean;
  },
): Promise<string | undefined> {
  const parts = (await readdir(dir)).filter(
    (part) => !(isLive && part === ".state"),
  );
  // Of a config that is gone: another world's by now, or this one's.
  const isLeft = (part: string) =>
    isLive && (part === ".state" || part.startsWith("openclaw.json"));
  const world = parts.filter((part) => !isLeft(part));
  if (isLive && (gameState(dir).length || hasGameRows(dir))) {
    closeShared(dir);
    try {
      // So that a kill can't leave a database here and its log there.
      settleDatabases(dir);
    } catch {
      // A damaged one goes as it is.
    }
    const into = await setAside(
      appDir,
      dir,
      [...gameState(dir), ...parts],
      existsSync(path.join(dir, SHARED_DB)) ? [SHARED_DB] : [],
    );
    clearGameRows(dir);
    return into;
  }
  if (
    !world.every(isFinders) &&
    !(bin && (await isUntouched(bin, dir, isLeft)))
  )
    return setAside(appDir, dir, parts);
  await rm(trash, { recursive: true, force: true });
  await mkdir(trash, { recursive: true });
  for (const part of gitLast(world))
    await move(path.join(dir, part), path.join(trash, part));
  await rm(trash, { recursive: true, force: true });
  await rmdir(dir).catch(() => {});
  return undefined;
}
