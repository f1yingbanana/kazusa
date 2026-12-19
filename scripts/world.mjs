#!/usr/bin/env node
/**
 * The frontend's world commands, each run as its own process (`runScript`):
 *
 * - `list`: the worlds `apps/kazusa/world-sources.json` offers, each peeked at
 *   for its `package.json` without downloading it.
 * - `clone <id>`: setup's download of the picked world, its newest release cloned
 *   into `apps/kazusa/world/`. An `https://` git URL in place of an id clones a
 *   world nobody listed.
 * - `prefetch <id>`: the same into `apps/kazusa/library/<id>/` ahead of the pick,
 *   while setup's intro plays. `clone` moves it in from there.
 * - `check`: whether the creator released something newer than the world stands
 *   on, nothing fetched.
 * - `download`: that release's tag fetched, once the player says so. The system
 *   agent's `world_update` merges it.
 * - `saves`: the game's saves, and the save or load under way, if any.
 * - `save [name]`, `save-before-update`, `load <ref>`: asks `scripts/dev.mjs`,
 *   which owns the Gateway, to stop it, save or load, and start it again
 *   (`src/world/saves.ts`). The save before an update goes in its own slot.
 * - `delete-save <ref>`: deletes a save, freeing what only it held.
 *
 * `clone`, `prefetch` and `download` print git's progress as JSON lines
 * (`{"progress":{stage,percent}}`); every command ends with one JSON object, `{
 * error }` when it fails. The git work itself is the plugin's
 * (`src/world/repo.ts`), which this imports as it is: Node runs TypeScript.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kazusaVersion } from "./update.mjs";
import { WorldPackageSchema } from "../packages/client/src/index.ts";
import {
  findGit,
  repoGit,
  streamGit,
  text,
} from "../apps/kazusa/plugins/kazusa/src/world/git.ts";
import {
  cloneRelease,
  commitOf,
  compareVersions,
  contains,
  downloaded,
  fetchRelease,
  githubRepo,
  initBundledClone,
  isClone,
  newestRemoteRelease,
  originOf,
  PLAY,
  releasePage,
  versionOf,
} from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import {
  deleteSave,
  listSaves,
  readRequest,
  stageRequest,
} from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";

/** Which worlds there are and where each lives; later, providers such as OpenRP. */
const appDir = (root) =>
  process.env.KAZUSA_APP_DIR
    ? path.resolve(process.env.KAZUSA_APP_DIR)
    : path.join(root, "apps/kazusa");
export const SOURCES = "apps/kazusa/world-sources.json";
export const WORLD = "apps/kazusa/world";
const STARTER_ID = "starter";
const STARTER_ORIGIN = "https://github.com/f1yingbanana/kazusa-new-world.git";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Bundled "Start from scratch" world directory when present in the app. */
function bundledStarter(root) {
  for (const candidate of [
    path.join(appDir(root), STARTER_ID),
    path.join(root, "apps/kazusa/starter"),
  ]) {
    if (existsSync(path.join(candidate, "package.json"))) return candidate;
  }
  return undefined;
}

/** `[{ id, provider, url }]`: the worlds this copy offers. */
export function readSources(root) {
  const file = path.join(appDir(root), "world-sources.json");
  return existsSync(file) ? (readJson(file).worlds ?? []) : [];
}

function gitOrFail(root) {
  const bin = findGit(root);
  if (!bin) throw new Error("git isn't installed.");
  return bin;
}

/** The URL the live world was cloned from; undefined when it isn't a clone. */
function clonedFrom(bin, world) {
  return isClone(world) ? originOf(repoGit(bin, world)) : undefined;
}

/**
 * What a world says about itself, without downloading it: a shallow clone with
 * no file contents, from which only `package.json` (and the cover it names) is
 * read. About a second.
 */
async function peek(bin, url) {
  const scratch = mkdtempSync(path.join(tmpdir(), "kazusa-peek-"));
  try {
    const dir = path.join(scratch, "world");
    await streamGit(
      bin,
      [
        "clone",
        "--quiet",
        "--depth=1",
        "--filter=blob:none",
        "--no-checkout",
        url,
        dir,
      ],
      { cwd: scratch },
    );
    const git = repoGit(bin, dir);
    const pkg = JSON.parse(text(git, ["show", "HEAD:package.json"]));
    return {
      package: pkg,
      ...coverOf(pkg, (file) => git(["show", `HEAD:${file}`])),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * A world on disk: its `package.json`, and the cover that names, read only
 * where it resolves inside the world (a link can point anywhere).
 */
function readWorld(dir) {
  const pkg = readJson(path.join(dir, "package.json"));
  const root = realpathSync(dir);
  return {
    package: pkg,
    ...coverOf(pkg, (file) => {
      const real = realpathSync(path.join(dir, file));
      const inside = path.relative(root, real);
      if (inside.startsWith("..") || path.isAbsolute(inside))
        throw new Error(`${file} is outside the world.`);
      return readFileSync(real);
    }),
  };
}

/** An entry of the list, or why it can't be read. */
function listed(id, url, read) {
  try {
    return { id, url, ...read() };
  } catch (error) {
    return { id, url, error: error.message.trim() };
  }
}

/** Two URLs of one repository: `.git` and a trailing slash are optional. */
const sameRepo = (a, b) =>
  a.replace(/\/+$/, "").replace(/\.git$/, "") ===
  b.replace(/\/+$/, "").replace(/\.git$/, "");

const PICTURES = {
  ".avif": "image/avif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/**
 * `{ cover }`: the picture a world's `kazusa.cover` names in its repository, as
 * a data URL, so a world shows itself before it's downloaded. Left out when it
 * isn't a picture inside the repository, can't be read, or passes 1 MB.
 */
function coverOf(pkg, read) {
  const file = pkg?.kazusa?.cover;
  if (typeof file !== "string") return {};
  const type = PICTURES[path.extname(file).toLowerCase()];
  const inside = path.posix.normalize(file);
  if (
    !type ||
    file.includes("\\") ||
    inside.startsWith("../") ||
    path.isAbsolute(inside)
  )
    return {};
  try {
    const bytes = read(inside);
    return bytes.length > 1 << 20
      ? {}
      : { cover: `data:${type};base64,${bytes.toString("base64")}` };
  } catch {
    return {};
  }
}

/**
 * Every listed world with its `package.json`: the one cloned into `world/`
 * already reads its own, the rest are peeked at, all at once. One that can't be
 * reached says why instead.
 */
export async function listWorlds(root) {
  const bin = gitOrFail(root);
  const world = path.join(appDir(root), "world");
  const here = clonedFrom(bin, world);
  const sources = readSources(root);
  const remote = await Promise.all(
    sources.map(async ({ id, url }) => {
      try {
        return here === url
          ? { id, url, downloaded: true, ...readWorld(world) }
          : { id, url, downloaded: false, ...(await peek(bin, url)) };
      } catch (error) {
        return { id, url, error: error.message.trim() };
      }
    }),
  );
  // A world cloned from a repository nobody listed goes by its URL.
  if (here && here !== STARTER_ORIGIN && !sources.some((s) => s.url === here))
    remote.push(
      listed(here, here, () => ({ downloaded: true, ...readWorld(world) })),
    );
  const starter = bundledStarter(root);
  if (starter && !sources.some((entry) => entry.id === STARTER_ID)) {
    remote.push(
      listed(STARTER_ID, STARTER_ORIGIN, () => ({
        downloaded: true,
        bundled: true,
        ...readWorld(
          here === STARTER_ORIGIN &&
            existsSync(path.join(world, "package.json"))
            ? world
            : starter,
        ),
      })),
    );
  }
  return remote;
}

/**
 * A world's parts with `.git` last: its origin is what marks a folder as that
 * world (`clonedFrom`), so one moved part by part counts only once whole.
 */
const gitLast = (parts) =>
  parts.toSorted((a, b) => Number(a === ".git") - Number(b === ".git"));

/**
 * Renames, waiting out a file another program holds for a moment: on Windows,
 * antivirus and the search indexer open what a clone just wrote. Across disks
 * (in a container, `world/` is a volume of its own) it copies into `staging`, a
 * folder on the target's disk that is no world's part, then renames, so what is
 * at the target is always whole, and only then removes the source.
 */
function move(from, to, staging) {
  for (let wait = 100; ; wait *= 2) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (error.code === "EXDEV") {
        rmSync(staging, { recursive: true, force: true });
        mkdirSync(staging, { recursive: true });
        const copying = path.join(staging, path.basename(to));
        cpSync(from, copying, { recursive: true, verbatimSymlinks: true });
        renameSync(copying, to);
        rmSync(staging, { recursive: true, force: true });
        rmSync(from, { recursive: true, force: true });
        return;
      }
      if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || wait > 6400)
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

/** What in `world/` is this machine's own, which no world brings or takes. */
const machines = (part) =>
  part === ".state" || part.startsWith("openclaw.json");

/** Where setup keeps a whole listed world it fetched ahead or set back. */
const libraryOf = (root, id) => path.join(appDir(root), "library", id);

/** Where a copy across disks into `library/` is staged (`move`). */
const libraryStaging = (root) =>
  path.join(appDir(root), "library", ".world.copying");

/**
 * Refuses a clone at `dir` that isn't a Kazusa world, or that would bring this
 * machine's own config or state with it.
 */
function checkWorld(dir, url) {
  let pkg;
  try {
    pkg = readJson(path.join(dir, "package.json"));
  } catch {
    // None, or not JSON: said below.
  }
  if (!WorldPackageSchema.safeParse(pkg).success)
    throw new Error(
      `${url} isn't a Kazusa world: its package.json doesn't describe one.`,
    );
  const local = readdirSync(dir).find(machines);
  if (local)
    throw new Error(
      `${url} can't be installed: it carries ${local}, which is this machine's own.`,
    );
}

/**
 * Setup's head start: listed world `id` cloned at its newest release into
 * `library/<id>` while the player is still reading, so picking it is a move.
 * One already there stays. Picked or not, it is a finished world the system
 * agent can read while building another.
 */
export async function fetchWorld(root, id, report, signal) {
  const bin = gitOrFail(root);
  const source = readSources(root).find((entry) => entry.id === id);
  if (!source) throw new Error(`No world ${id} is listed.`);
  const into = libraryOf(root, id);
  if (clonedFrom(bin, into) === source.url) return;
  const partial = `${into}.cloning`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(path.dirname(into), { recursive: true });
  try {
    const release = newestRemoteRelease(bin, source.url);
    await cloneRelease(bin, source.url, release?.tag, partial, report, signal);
    checkWorld(partial, source.url);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  rmSync(into, { recursive: true, force: true });
  move(partial, into, libraryStaging(root));
}

/**
 * Setup's download: the picked world cloned at its newest release into
 * `world/`, branch `play` at that commit. Cloned in `library/` and moved in
 * whole, so a failed clone leaves nothing (`library/` and `world/` are all a
 * container on a read-only image can write to; see `Dockerfile`). It replaces
 * all that is in `world/` but what this machine keeps there (`.state/`, the
 * Gateway's token), so an install cut short is finished by the next. A world
 * already set up is never replaced; another pick that wasn't is. An `https://`
 * URL clones a world nobody listed, or the listed one it names. One fetched
 * ahead (`fetchWorld`) moves in from `library/`, and a listed one it replaces
 * goes back there. Returns the id the world is listed by.
 */
export async function cloneWorld(root, picked, report, signal) {
  const bin = gitOrFail(root);
  const world = path.join(appDir(root), "world");
  const sources = readSources(root);
  const id =
    sources.find((entry) => entry.id === picked || sameRepo(entry.url, picked))
      ?.id ?? (sameRepo(picked, STARTER_ORIGIN) ? STARTER_ID : picked);
  const starter = id === STARTER_ID ? bundledStarter(root) : undefined;
  const source =
    sources.find((entry) => entry.id === id) ??
    (/^https:\/\/\S+$/.test(id) ? { id, url: id } : undefined);
  if (!starter && !source) throw new Error(`No world ${id} is listed.`);
  if (source && clonedFrom(bin, world) === source.url) return id;
  if (starter && clonedFrom(bin, world) === STARTER_ORIGIN) return id;
  if (existsSync(path.join(world, "openclaw.json")))
    throw new Error("A world is set up already.");
  const partial = path.join(appDir(root), "library", ".world.cloning");
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(path.dirname(partial), { recursive: true });
  try {
    if (starter) {
      initBundledClone(bin, starter, STARTER_ORIGIN, partial);
    } else if (clonedFrom(bin, libraryOf(root, id)) === source.url) {
      move(libraryOf(root, id), partial, libraryStaging(root));
    } else {
      const release = newestRemoteRelease(bin, source.url);
      await cloneRelease(
        bin,
        source.url,
        release?.tag,
        partial,
        report,
        signal,
      );
      checkWorld(partial, source.url);
    }
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  // Another page may have set a world up while this one downloaded.
  if (existsSync(path.join(world, "openclaw.json"))) {
    rmSync(partial, { recursive: true, force: true });
    throw new Error("A world is set up already.");
  }
  mkdirSync(world, { recursive: true });
  const parts = readdirSync(world).filter((part) => !machines(part));
  // A listed world picked before, never set up, goes back to the library
  // whole; only this machine's config and state stay. A shelf without its
  // `.git` is one a stop cut short: the rest joins it. A part already there
  // is whole (`move`), so what is left of it here is only what a stop kept
  // from being removed, and never replaces it.
  const before = clonedFrom(bin, world);
  const shelf = sources.find((entry) => entry.url === before);
  if (shelf && clonedFrom(bin, libraryOf(root, shelf.id)) !== shelf.url) {
    const into = libraryOf(root, shelf.id);
    mkdirSync(into, { recursive: true });
    for (const part of gitLast(parts))
      if (!existsSync(path.join(into, part)))
        move(
          path.join(world, part),
          path.join(into, part),
          libraryStaging(root),
        );
  }
  for (const part of parts)
    rmSync(path.join(world, part), { recursive: true, force: true });
  // `.state/` is no world's part (`checkWorld`), and on `world/`'s disk.
  const staging = path.join(world, ".state", "copying");
  for (const part of gitLast(readdirSync(partial)))
    move(path.join(partial, part), path.join(world, part), staging);
  rmSync(partial, { recursive: true, force: true });
  return id;
}

/** Every file of a commit, `path → { sha, size }`, from GitHub's API. */
async function githubTree(repo, commit) {
  const response = await fetch(
    `https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`,
    {
      headers: { "User-Agent": "kazusa-world-check" },
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok)
    throw new Error(`GitHub answered ${response.status} for ${commit}.`);
  const tree = await response.json();
  if (tree.truncated) throw new Error(`${commit} has too many files to list.`);
  return new Map(
    tree.tree
      .filter((entry) => entry.type === "blob")
      .map((entry) => [entry.path, { sha: entry.sha, size: entry.size ?? 0 }]),
  );
}

/**
 * Roughly what downloading `to` costs from `from`: every file `to` has that
 * `from` lacks, by content. Commits between the two can add a little more.
 */
export function downloadSize(from, to) {
  const had = new Set([...from.values()].map(({ sha }) => sha));
  let size = 0;
  for (const { sha, size: bytes } of to.values())
    if (!had.has(sha)) {
      had.add(sha);
      size += bytes;
    }
  return size;
}

/**
 * Whether the creator released something newer than the commit the world stands
 * on, nothing fetched: the newest release by `ls-remote`, new unless it's
 * `play`'s commit or in its history. Downloaded (its tag is here, as
 * `world_update` reads it): with its notes. Not downloaded: its size from
 * GitHub's file lists, display only, absent when GitHub can't say.
 */
export async function checkLiveWorld(root) {
  const world = path.join(root, WORLD);
  const bin = findGit(root);
  const url = bin && clonedFrom(bin, world);
  if (!url) return { checked: false };
  const git = repoGit(bin, world);
  const head = commitOf(git, PLAY);
  if (!head) return { checked: false };
  const current = { commit: head, version: versionOf(git) ?? null };
  const release = newestRemoteRelease(bin, url);
  if (!release) return { checked: true, current, latest: null, newer: false };
  // Newer by version when the world stands on one: a release tag moved to
  // another commit (a re-release, a local dry run) is not a new version, and
  // couldn't be fetched over the tag here anyway.
  const newer =
    release.commit !== head &&
    !(commitOf(git, release.commit) && contains(git, head, release.commit)) &&
    (!current.version || compareVersions(release.version, current.version) > 0);
  const latest = {
    commit: release.commit,
    version: release.version,
    url: releasePage(url, release.tag),
  };
  if (!newer) return { checked: true, current, latest, newer: false };
  const here = downloaded(git, release);
  if (here)
    return {
      checked: true,
      current,
      latest: { ...latest, notes: here.notes, date: here.date },
      newer: true,
      downloaded: true,
    };
  let size;
  const github = githubRepo(url);
  if (github)
    try {
      const [from, to] = await Promise.all([
        githubTree(github, head).catch(() => new Map()),
        githubTree(github, release.commit),
      ]);
      size = downloadSize(from, to);
    } catch {
      // Shown without its size.
    }
  return {
    checked: true,
    current,
    latest,
    newer: true,
    downloaded: false,
    ...(size === undefined ? {} : { size }),
  };
}

/** Downloads the newest release, once the player says so. */
export async function downloadLiveWorld(root, report) {
  const world = path.join(root, WORLD);
  const bin = gitOrFail(root);
  const url = clonedFrom(bin, world);
  if (!url) throw new Error("This world isn't a clone, so it can't download.");
  const release = newestRemoteRelease(bin, url);
  if (!release) throw new Error("The creator hasn't released anything yet.");
  try {
    await fetchRelease(bin, world, url, release.tag, report);
  } catch (error) {
    throw new Error(`Couldn't download it: ${error.message}`);
  }
}

/** Git on the live world, which saves need. */
function liveGit(root) {
  const world = path.join(root, WORLD);
  if (!isClone(world))
    throw new Error("This world isn't set up yet, so it has no saves.");
  return { world, git: repoGit(gitOrFail(root), world) };
}

/**
 * The game's saves, the save or load under way or last finished, and the
 * versions now running, which a save made with others may not suit.
 */
export function liveSaves(root) {
  const { world, git } = liveGit(root);
  return {
    saves: listSaves(git),
    request: readRequest(world) ?? null,
    current: {
      kazusaVersion: kazusaVersion(root),
      version: versionOf(git) ?? null,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const [command, id] = process.argv.slice(2);
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  const progress = (value) =>
    process.stdout.write(`${JSON.stringify({ progress: value })}\n`);
  const commands = {
    list: async () => ({ worlds: await listWorlds(root) }),
    clone: async () => ({
      id: await cloneWorld(root, id, progress, controller.signal),
    }),
    prefetch: async () => (
      await fetchWorld(root, id, progress, controller.signal),
      {}
    ),
    check: () => checkLiveWorld(root),
    download: async () => (await downloadLiveWorld(root, progress), {}),
    saves: () => liveSaves(root),
    save: () => {
      const { world, git } = liveGit(root);
      return {
        request: stageRequest(git, world, { op: "save", name: id }),
      };
    },
    "save-before-update": () => {
      const { world, git } = liveGit(root);
      return {
        request: stageRequest(git, world, { op: "save", beforeUpdate: true }),
      };
    },
    load: () => {
      const { world, git } = liveGit(root);
      return {
        request: stageRequest(git, world, { op: "load", ref: id ?? "" }),
      };
    },
    "delete-save": () => {
      const { world, git } = liveGit(root);
      deleteSave(git, world, id ?? "");
      return {};
    },
  };
  if (command in commands)
    try {
      process.stdout.write(`${JSON.stringify(await commands[command]())}\n`);
    } catch (error) {
      process.exitCode = 1;
      process.stdout.write(
        `${JSON.stringify({ error: error.message.trim() })}\n`,
      );
    }
  else {
    console.error(`Unknown command: ${command ?? "(none)"}`);
    process.exitCode = 2;
  }
}
