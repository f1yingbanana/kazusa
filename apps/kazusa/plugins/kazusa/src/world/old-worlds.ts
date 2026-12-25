import { cp, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { pipeGit, type GitBinary } from "./git.ts";
import { openedWorld, PLAY } from "./repo.ts";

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

/**
 * Whether the world in `dir` is as it was downloaded, or as its file had it, so
 * deleting it loses nothing: no save, stash, branch or commit was ever made in
 * it, and no file added or changed, ignored ones too. Files that are gone don't
 * count. False when git can't say.
 */
async function isUntouched(
  bin: GitBinary,
  dir: string,
  isLeft: (part: string) => boolean,
): Promise<boolean> {
  const ask = async (args: string[], index?: string) => {
    const env = index ? { ...bin.env, GIT_INDEX_FILE: index } : bin.env;
    const { stdout, done } = pipeGit({ ...bin, env }, dir, args);
    const [said] = await Promise.all([text(stdout), done]);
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
    // An opened file's game lies over the version it was played on.
    if (file) await ask(["read-tree", file], index);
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
      file ? index : undefined,
    );
    return status
      .split("\0")
      .filter(Boolean)
      .every((entry) => {
        const [staged, changed] = entry;
        const name = entry.slice(3);
        return (
          isLeft(name.split("/")[0]) ||
          isFinders(name) ||
          ((file || staged === " ") && [" ", "D"].includes(changed))
        );
      });
  } catch {
    return false;
  } finally {
    await rm(index, { force: true }).catch(() => {});
  }
}

/**
 * Moves `parts` of the world in `dir` to a folder of their own in
 * `old-worlds/`, and `dir` with them once it's empty. Returns that folder. Cut
 * short, what is left goes to another the next time.
 */
export async function setAside(
  appDir: string,
  dir: string,
  parts: readonly string[],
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
  const copying = path.join(all, ".copying");
  try {
    for (const part of gitLast(parts)) {
      const from = path.join(dir, part);
      const to = path.join(into, part);
      try {
        await move(from, to);
      } catch (error) {
        // A container's `world/` is a disk of its own. Copied beside it and
        // renamed in, so a part that's there is whole.
        if (codeOf(error) !== "EXDEV") throw error;
        await rm(copying, { recursive: true, force: true });
        await cp(from, copying, { recursive: true, verbatimSymlinks: true });
        await rename(copying, to);
        await rm(from, { recursive: true, force: true });
      }
    }
  } catch (error) {
    await rm(copying, { recursive: true, force: true }).catch(() => {});
    await rmdir(into).catch(() => {});
    throw error;
  }
  await rmdir(dir).catch(() => {});
  return into;
}

/**
 * Takes the world in `dir` away, all but what `isLeft`: deleted when it's
 * untouched, by way of `trash` on the same disk so that a part-deleted one is
 * never taken for somebody's, and set aside otherwise. Returns where it was set
 * aside, if it was.
 */
export async function clearAway(
  bin: GitBinary | undefined,
  dir: string,
  {
    appDir,
    trash,
    isLeft = () => false,
  }: {
    readonly appDir: string;
    readonly trash: string;
    readonly isLeft?: (part: string) => boolean;
  },
): Promise<string | undefined> {
  const parts = (await readdir(dir)).filter((part) => !isLeft(part));
  const isEmpty = parts.every(isFinders);
  if (!isEmpty && !(bin && (await isUntouched(bin, dir, isLeft))))
    return setAside(appDir, dir, parts);
  await rm(trash, { recursive: true, force: true });
  await mkdir(trash, { recursive: true });
  for (const part of gitLast(parts))
    await move(path.join(dir, part), path.join(trash, part));
  await rm(trash, { recursive: true, force: true });
  await rmdir(dir).catch(() => {});
  return undefined;
}
