#!/usr/bin/env node
/**
 * The frontend's world commands, each run as its own process (`runScript`):
 *
 * - `list`: the worlds `apps/kazusa/world-sources.json` offers, each peeked at
 *   for its `package.json` without downloading it, and the newest ones of the
 *   registries it names (`registry.mjs`).
 * - `clone <id>`: setup's download of the picked world, its newest release cloned
 *   into `apps/kazusa/world/`. In place of an id, the address of a world's page
 *   at any registry, or an `https://` git URL, for a world nobody listed.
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
 * - `pack <ref>`: makes a save into a file of the whole world
 *   (`src/world/world-file.ts`), which `read-file` then writes to stdout, as it
 *   is, and `forget-file` lets go of.
 * - `open <bytes>`: such a file, that long, from stdin into `world/`, in place of
 *   setup's download. `place-game [trusted]` puts its game in place once setup
 *   is finishing, and `opened` says that's done. `is-newer <version>`: whether
 *   that Kazusa's files are too new for this one.
 * - `publish-registry`: the name of the registry this copy publishes worlds to,
 *   if there is one.
 * - `publish-check`: what publishing the world would send, nothing sent.
 * - `publish`: publishes it, once its creator confirms on the registry's page
 *   that it names in its progress, and the code shown there comes in, a line on
 *   stdin.
 *
 * `clone`, `prefetch`, `download`, `pack`, `open` and `publish` print git's
 * progress as JSON lines (`{"progress":{stage,percent}}`); every command but
 * `read-file` ends with one JSON object, `{ error }` when it fails, with what a
 * file's trouble is `about` (`FileProblem`) where there's something to do. The
 * git work itself is the plugin's (`src/world/repo.ts`), which this imports as
 * it is: Node runs TypeScript.
 */
import { createHash } from "node:crypto";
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
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { findRegistry, isAddress } from "./registry.mjs";
import { kazusaVersion } from "./update.mjs";
import { WorldPackageSchema } from "../packages/client/src/index.ts";
import {
  findGit,
  repoGit,
  streamGit,
  text,
} from "../apps/kazusa/plugins/kazusa/src/world/git.ts";
import {
  plainPicture,
  plainRecording,
} from "../apps/kazusa/plugins/kazusa/src/world/plain-picture.ts";
import {
  commitRelease,
  contentsOf,
  PUBLISHED,
  pushRelease,
  readRelease,
  releaseManifest,
  releaseTitle,
  signedIn,
  storeRelease,
  withEarlier,
} from "../apps/kazusa/plugins/kazusa/src/world/publish.ts";
import {
  checkReleased,
  overLimit,
} from "../apps/kazusa/plugins/kazusa/src/world/release-files.ts";
import {
  cloneRelease,
  commitOf,
  compareVersions,
  contains,
  downloaded,
  fetchInto,
  fetchReleased,
  forgetOpened,
  githubRepo,
  initBundledClone,
  initWorld,
  isClone,
  newestRemoteRelease,
  openedWorld,
  originOf,
  PLAY,
  registryEntry,
  releasePage,
  setRegistryEntry,
  versionOf,
} from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import {
  deleteSave,
  listSaves,
  readRequest,
  stageRequest,
} from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";
import {
  clearPlaced,
  forgetPacked,
  isNewer,
  openWorldFile,
  packSave,
  placeGame,
  readPacked,
} from "../apps/kazusa/plugins/kazusa/src/world/world-file.ts";

const appDir = (root) =>
  process.env.KAZUSA_APP_DIR
    ? path.resolve(process.env.KAZUSA_APP_DIR)
    : path.join(root, "apps/kazusa");
/** Which worlds there are and where each lives, and the registries to ask. */
export const SOURCES = "apps/kazusa/world-sources.json";
export const WORLD = "apps/kazusa/world";
const STARTER_ID = "starter";
/** What setup calls the world somebody opened from a file. */
const FILE_ID = "file";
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

const readSourcesFile = (root) => {
  const file = path.join(appDir(root), "world-sources.json");
  return existsSync(file) ? readJson(file) : {};
};

/** `[{ id, provider, url }]`: the worlds this copy offers. */
export const readSources = (root) => readSourcesFile(root).worlds ?? [];

const registryOrigins = (root) =>
  process.env.KAZUSA_REGISTRIES?.split(",").filter(Boolean) ??
  readSourcesFile(root).registries ??
  [];

/** The registries this copy asks that answer, in the order it names them. */
async function readRegistries(root, signal) {
  const found = await Promise.all(
    registryOrigins(root).map((origin) => findRegistry(origin, signal)),
  );
  return found.filter(Boolean);
}

/** The most registry worlds setup shows; the rest open by their address. */
const REGISTRY_CARDS = 4;

/** A registry's numbered version, as the release tag and version it is here. */
const releaseOf = ({ version, commit }) => ({
  tag: `v${version}.0.0`,
  version: `${version}.0.0`,
  commit,
});

function gitOrFail(root) {
  const bin = findGit(root);
  if (!bin) throw new Error("git isn't installed.");
  return bin;
}

/**
 * The URL the live world was cloned from; undefined when it isn't a clone, or
 * is somebody's game from a file, which is none of the worlds on offer.
 */
function clonedFrom(bin, world) {
  return isClone(world) && !openedWorld(world)
    ? originOf(repoGit(bin, world))
    : undefined;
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

/** The newest worlds of the registries, as `listWorlds` gives them. */
async function listRegistryWorlds(root) {
  const listed = await Promise.all(
    (await readRegistries(root)).map(async (registry) => {
      try {
        // One is picked by its page, so that must be where this registry
        // answers, and not where a repository could be (`findRegistryWorld`).
        const { origin } = new URL(registry.origin);
        return (await registry.list())
          .filter(
            ({ page }) =>
              new URL(page).origin === origin && !page.endsWith(".git"),
          )
          .slice(0, REGISTRY_CARDS);
      } catch {
        // Setup still has the rest, and says what it can't reach if picked.
        return [];
      }
    }),
  );
  return listed.flat().map((world) => ({
    id: world.page,
    url: world.repository,
    downloaded: false,
    ...(world.cover ? { cover: world.cover } : {}),
    package: {
      name: world.id,
      displayName: world.name,
      description: world.description,
      kazusa: {},
    },
  }));
}

/**
 * Every listed world with its `package.json`: the one cloned into `world/`
 * already reads its own, the rest are peeked at, all at once. One that can't be
 * reached says why instead. A registry's worlds come after, by what it says of
 * them, each going by its page's address.
 */
export async function listWorlds(root) {
  const bin = gitOrFail(root);
  const world = path.join(appDir(root), "world");
  const here = clonedFrom(bin, world);
  const sources = readSources(root);
  const [remote, registered] = await Promise.all([
    Promise.all(
      sources.map(async ({ id, url }) => {
        try {
          return here === url
            ? { id, url, downloaded: true, ...readWorld(world) }
            : { id, url, downloaded: false, ...(await peek(bin, url)) };
        } catch (error) {
          return { id, url, error: error.message.trim() };
        }
      }),
    ),
    listRegistryWorlds(root),
  ]);
  // The world here, unless it's a listed one, goes by its page at the registry
  // it came from, or by its repository's URL.
  const own =
    here && here !== STARTER_ORIGIN && !sources.some((s) => s.url === here)
      ? (registryEntry(repoGit(bin, world), "installed")?.page ?? here)
      : undefined;
  remote.push(...registered.filter(({ id }) => id !== own));
  if (own)
    remote.push(
      listed(own, here, () => ({ downloaded: true, ...readWorld(world) })),
    );
  if (openedWorld(world))
    remote.push(
      listed(FILE_ID, undefined, () => ({
        downloaded: true,
        ...readWorld(world),
      })),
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
 * The world whose page is at `address`, when a registry is there: any site can
 * be one. Undefined for a site that isn't, whose address is a repository's.
 */
async function findRegistryWorld(root, address, signal) {
  const { origin } = new URL(address);
  const registry = await findRegistry(origin, signal);
  if (!registry) {
    // Taken for a repository, its files wouldn't be checked.
    if (registryOrigins(root).some((one) => URL.parse(one)?.origin === origin))
      throw new Error(`Couldn't reach ${origin}. Try again later.`);
    return undefined;
  }
  const world = await registry.at(address);
  // Its host may hold repositories too.
  if (!world && address.endsWith(".git")) return undefined;
  if (!world)
    throw new Error(`${registry.name} has no world at ${address} to start.`);
  return { ...world, registry: registry.origin };
}

/**
 * A registry's world in `into`: exactly the commit it names, its files checked
 * before any of them is written out.
 */
async function cloneRegistryWorld(bin, world, into, report, signal) {
  mkdirSync(into);
  const git = initWorld(bin, into, world.repository);
  const release = releaseOf(world);
  await fetchReleased(
    bin,
    into,
    { url: world.repository, ...release },
    report,
    signal,
  );
  git(["checkout", "--quiet", "-B", PLAY, release.commit]);
  setRegistryEntry(git, "installed", {
    registry: world.registry,
    world: world.id,
    page: world.page,
  });
}

/**
 * Setup's download: the picked world cloned at its newest release into
 * `world/`, branch `play` at that commit. Cloned in `library/` and moved in
 * whole, so a failed clone leaves nothing (`library/` and `world/` are all a
 * container on a read-only image can write to; see `Dockerfile`). It replaces
 * all that is in `world/` but what this machine keeps there (`.state/`, the
 * Gateway's token), so an install cut short is finished by the next. A world
 * already set up is never replaced; another pick that wasn't is. An address
 * clones a world nobody listed, by its page at a registry or its git URL, or
 * the listed one it names. One fetched ahead (`fetchWorld`) moves in from
 * `library/`, and a listed one it replaces goes back there. Returns the id the
 * world is listed by.
 */
export async function cloneWorld(root, picked, report, signal) {
  const bin = gitOrFail(root);
  const world = path.join(appDir(root), "world");
  if (picked === FILE_ID) {
    if (openedWorld(world)) return FILE_ID;
    throw new Error("Choose the file again.");
  }
  // As big as a file whose opening was cut short, and no use to this one.
  rmSync(opening(world), { recursive: true, force: true });
  const sources = readSources(root);
  const id =
    sources.find((entry) => entry.id === picked || sameRepo(entry.url, picked))
      ?.id ?? (sameRepo(picked, STARTER_ORIGIN) ? STARTER_ID : picked);
  const starter = id === STARTER_ID ? bundledStarter(root) : undefined;
  const listing = sources.find((entry) => entry.id === id);
  if (!starter && !listing && !isAddress(id))
    throw new Error(`No world ${id} is listed.`);
  /** What the world here is listed by, when `id` is only its repository. */
  const here = () =>
    listing
      ? id
      : (registryEntry(repoGit(bin, world), "installed")?.page ?? id);
  if (!starter && clonedFrom(bin, world) === (listing?.url ?? id))
    return here();
  const registered =
    starter || listing ? undefined : await findRegistryWorld(root, id, signal);
  const source = registered
    ? { id: registered.page, url: registered.repository }
    : (listing ?? { id, url: id });
  if (!starter && clonedFrom(bin, world) === source.url) {
    const entry = registered && registryEntry(repoGit(bin, world), "installed");
    // A repository may hold other worlds, or have been cloned unchecked.
    if (
      !registered ||
      (entry?.registry === registered.registry && entry.world === registered.id)
    )
      return here();
  }
  if (starter && clonedFrom(bin, world) === STARTER_ORIGIN) return id;
  if (existsSync(path.join(world, "openclaw.json")))
    throw new Error("A world is set up already.");
  const partial = path.join(appDir(root), "library", ".world.cloning");
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(path.dirname(partial), { recursive: true });
  try {
    if (starter) {
      initBundledClone(bin, starter, STARTER_ORIGIN, partial);
    } else if (registered) {
      await cloneRegistryWorld(bin, registered, partial, report, signal);
      checkWorld(partial, registered.page);
    } else if (listing && clonedFrom(bin, libraryOf(root, id)) === source.url) {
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
  moveIn(root, bin, partial);
  return source.id;
}

/**
 * Puts the whole world at `partial` in `world/`, in place of all but what is
 * this machine's.
 */
function moveIn(root, bin, partial) {
  const world = path.join(appDir(root), "world");
  // Another page may have set a world up while this one downloaded.
  if (existsSync(path.join(world, "openclaw.json"))) {
    rmSync(partial, { recursive: true, force: true });
    throw new Error("A world is set up already.");
  }
  mkdirSync(world, { recursive: true });
  // Before anything of it goes: what says which of `.state/` is a file's.
  if (isClone(world)) clearPlaced(repoGit(bin, world), world);
  const parts = readdirSync(world).filter((part) => !machines(part));
  // A listed world picked before, never set up, goes back to the library
  // whole; only this machine's config and state stay. A shelf without its
  // `.git` is one a stop cut short: the rest joins it. A part already there
  // is whole (`move`), so what is left of it here is only what a stop kept
  // from being removed, and never replaces it.
  const before = clonedFrom(bin, world);
  const shelf = readSources(root).find((entry) => entry.url === before);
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
}

/** Where a file is opened: on `world/`'s own disk, which it may nearly fill. */
const opening = (world) => path.join(world, ".state", "opening");

/**
 * Setup's way in for a file of a whole world, `bytes` long, moved in whole as a
 * clone is.
 */
export async function openFile(root, input, bytes, report, signal) {
  const bin = gitOrFail(root);
  const world = path.join(appDir(root), "world");
  if (existsSync(path.join(world, "openclaw.json")))
    throw new Error("A world is set up already.");
  const partial = opening(world);
  rmSync(partial, { recursive: true, force: true });
  try {
    await openWorldFile(bin, partial, input, {
      bytes,
      kazusaVersion: kazusaVersion(root),
      report,
      signal,
    });
    moveIn(root, bin, partial);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return { id: FILE_ID, cover: readWorld(world).cover };
}

/** Makes an agent's database as OpenClaw does, with its state at `stateDir`. */
async function agentDatabases(stateDir) {
  // Before it loads: it reads where its state is as it does.
  process.env.OPENCLAW_STATE_DIR = stateDir;
  const { openOpenClawAgentDatabase } =
    await import("openclaw/plugin-sdk/sqlite-runtime");
  return (agentId, file) =>
    openOpenClawAgentDatabase({ agentId, path: file, env: process.env }).db;
}

/** A picture without what it says besides the picture, still the right way up. */
const uprightPicture = async (raw) =>
  plainPicture(raw, (await sharp(raw).metadata()).orientation);

/** Makes the save `ref` into a file for `read-file`, and names it. */
export async function packFile(root, ref, report) {
  const { world } = liveGit(root);
  const state = mkdtempSync(path.join(tmpdir(), "kazusa-pack-"));
  try {
    return await packSave(gitOrFail(root), world, ref, {
      kazusaVersion: kazusaVersion(root),
      newAgentDatabase: await agentDatabases(state),
      plainPicture: uprightPicture,
      report,
    });
  } finally {
    // Only now, to come after OpenClaw's own, which still writes there.
    process.once("exit", () => rmSync(state, { recursive: true, force: true }));
  }
}

/** Whether this Kazusa offers worlds from `address` itself. */
export function isOffered(root, address) {
  return (
    [STARTER_ORIGIN, ...readSources(root).map(({ url }) => url)].some((url) =>
      sameRepo(url, address),
    ) ||
    registryOrigins(root).some(
      (one) => URL.parse(one)?.origin === new URL(address).origin,
    )
  );
}

/** Puts an opened file's game in place; its settings for `openclaw.json`. */
export async function placeOpened(root, trusted) {
  const world = path.join(appDir(root), "world");
  const newAgentDatabase = await agentDatabases(path.join(world, ".state"));
  const { createPluginStateKeyedStore } =
    await import("openclaw/plugin-sdk/plugin-state-store-runtime");
  return placeGame(gitOrFail(root), world, {
    trusted,
    isOffered: (address) => isOffered(root, address),
    newAgentDatabase,
    putStore: (namespace, key, value) =>
      createPluginStateKeyedStore("kazusa", {
        namespace,
        retention: "retained",
      }).register(key, value),
  });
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

/** The newest release of the live world: its registry's word, or its tags. */
async function newestRelease(bin, git, url) {
  const entry = registryEntry(git, "installed");
  if (!entry) return newestRemoteRelease(bin, url);
  const registry = await findRegistry(entry.registry);
  if (!registry) throw new Error(`Couldn't reach ${entry.registry}.`);
  const world = await registry.world(entry.world);
  // Taken down there, it stays as it is here.
  return (
    world && { url: world.repository, registered: true, ...releaseOf(world) }
  );
}

/**
 * Whether the creator released something newer than the commit the world stands
 * on, nothing fetched: the newest release (`newestRelease`), new unless it's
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
  const release = await newestRelease(bin, git, url);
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
    // A registry's world has its versions there, not on GitHub's pages.
    url: release.registered ? null : releasePage(url, release.tag),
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
  const release = await newestRelease(bin, repoGit(bin, world), url);
  if (!release) throw new Error("The creator hasn't released anything yet.");
  const tag = `refs/tags/${release.tag}`;
  try {
    if (release.registered) await fetchReleased(bin, world, release, report);
    else await fetchInto(bin, world, { url, from: tag, to: tag }, report);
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

/** What a world started from scratch is called until its creator names it. */
function starterName(root) {
  const starter = bundledStarter(root);
  return starter && readJson(path.join(starter, "package.json")).displayName;
}

/** What publishing the live world would send, and why it can't, if it can't. */
function readPublish(root) {
  const { world, git } = liveGit(root);
  const title = releaseTitle(world);
  const published = registryEntry(git, "published");
  const own = readRelease(world);
  const earlier = commitOf(git, PUBLISHED) ?? PLAY;
  const release = withEarlier(git, own, earlier);
  const contents = contentsOf(release.files);
  const problem =
    !published && originOf(git) !== STARTER_ORIGIN
      ? "not-yours"
      : title.name === starterName(root)
        ? "unnamed"
        : overLimit([...release.files, { path: "package.json", bytes: 0 }])
          ? "too-big"
          : null;
  return {
    world,
    git,
    title,
    published,
    own,
    earlier,
    release,
    contents,
    problem,
  };
}

/** The registry this copy publishes worlds to: the first that takes them. */
async function publishingRegistry(root, signal) {
  return (await readRegistries(root, signal)).find(
    ({ publishes }) => publishes,
  );
}

/** Which version was last published from here: 2 for a release's "2.0.0". */
function publishedVersion(git) {
  const commit = commitOf(git, PUBLISHED);
  return commit
    ? parseInt(
        JSON.parse(text(git, ["show", `${commit}:package.json`])).version,
      )
    : null;
}

/** What `publish` would send, for its creator to look over. */
export function checkPublish(root) {
  const { git, title, published, release, contents, problem } =
    readPublish(root);
  return {
    problem,
    ...title,
    page: published?.page ?? null,
    version: published?.page ? publishedVersion(git) : null,
    characters: release.characters.length,
    ...contents,
    skipped: release.skipped,
  };
}

/** What git calls a file that holds `content`. */
const blobId = (content) =>
  createHash("sha1")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");

/** How many are in memory at once, since a world's can be 1 GB. */
const ART_AT_ONCE = 50;

/** `release` with its pictures and recordings stored, without what they hide. */
async function storeArt(git, world, release) {
  const files = new Map(release.files.map((file) => [file.path, file]));
  const waiting = release.files.filter(
    (file) => file.blob === undefined && file.content === undefined,
  );
  const clean = async (file) => {
    try {
      const raw = readFileSync(path.join(world, file.path));
      const content = file.path.endsWith(".wav")
        ? plainRecording(raw)
        : await uprightPicture(raw);
      // One with nothing to hide goes from where it is, if it's still that.
      return content.equals(raw)
        ? { ...file, seen: blobId(raw) }
        : { ...file, content, bytes: content.length };
    } catch (error) {
      throw new Error(`${file.path} can't be read.`, { cause: error });
    }
  };
  for (let at = 0; at < waiting.length; at += ART_AT_ONCE) {
    const cleaned = await Promise.all(
      waiting.slice(at, at + ART_AT_ONCE).map(clean),
    );
    for (const { path, bytes, blob } of storeRelease(git, world, {
      files: cleaned,
    }))
      files.set(path, { path, bytes, blob });
  }
  return { ...release, files: [...files.values()] };
}

/** How often an upload that fails starts again, with a new key. */
const UPLOADS = 3;

/**
 * Publishes the live world: the registry is told what's coming, its creator
 * confirms there and gives Kazusa the code it shows them (`codes`), and Kazusa
 * uploads it to where the registry says. The world, its game and its saves stay
 * as they are.
 */
export async function publishWorld(root, { codes }, report, signal) {
  const {
    world,
    git,
    title,
    published,
    own,
    earlier,
    release,
    contents,
    problem,
  } = readPublish(root);
  if (problem) throw new Error(`This world can't be published: ${problem}.`);
  const registry = await publishingRegistry(root, signal);
  if (!registry)
    throw new Error("Couldn't reach anywhere to publish it. Try again later.");
  const bin = gitOrFail(root);
  const stored = {
    ...own,
    files: storeRelease(git, world, await storeArt(git, world, own)),
  };
  const start = (id) =>
    registry.publish({
      ...title,
      world: id,
      contents: { characters: release.characters.length, ...contents },
    });
  // Another registry has none of the last one's IDs.
  const known =
    published?.registry === registry.origin ? published.world : null;
  const publish = await start(known).catch((error) => {
    // Gone there, so it's a new world.
    if (known && error.status === 404) return start(null);
    throw error;
  });
  report({ stage: "confirming", percent: 0, url: publish.page });
  let right;
  let upload;
  for await (const code of codes) {
    try {
      upload = await publish.upload(code);
      right = code;
      break;
    } catch (error) {
      if (error.code !== "kazusa_publish_code_wrong") throw error;
      report({
        stage: "confirming",
        percent: 0,
        url: publish.page,
        wrong: true,
      });
    }
  }
  if (!upload) throw new Error("Cancelled.");
  // Before anything is sent, so trying again goes to the same place.
  const entry = { registry: registry.origin, world: upload.world };
  setRegistryEntry(git, "published", {
    ...entry,
    page: upload.world === known ? published.page : undefined,
  });
  report({ stage: "sending", percent: 0 });
  // Published from another machine, or the last answer never came.
  if (upload.parent && !commitOf(git, upload.parent))
    await fetchInto(
      signedIn(bin, upload),
      world,
      { url: upload.repository, from: upload.parent, to: PUBLISHED },
      undefined,
      signal,
    );
  // What the registry has now, whatever this copy knew of it.
  const files = storeRelease(
    git,
    world,
    withEarlier(git, stored, upload.parent ?? earlier),
  );
  const version = `${upload.version}.0.0`;
  const commit = commitRelease(
    git,
    world,
    files,
    releaseManifest(
      world,
      {
        package: upload.package,
        version,
        repository: upload.repository,
        files,
      },
      bundledStarter(root),
    ),
    version,
    upload.parent ?? undefined,
  );
  // As the registry will, before anything is sent.
  checkReleased(git, commit);
  for (let tries = 1; ; tries++)
    try {
      await pushRelease(
        bin,
        world,
        upload,
        commit,
        // Git first counts and packs what it sends, in no time to speak of.
        (sent) => sent.stage === "sending" && report(sent),
        signal,
      );
      break;
    } catch (error) {
      if (signal?.aborted || tries === UPLOADS) throw error;
      const next = await publish.upload(right);
      // The commit is made for these, and would replace someone else's.
      if (
        ["world", "package", "version", "parent"].some(
          (key) => next[key] !== upload[key],
        )
      )
        throw new Error(
          "It was published from elsewhere meanwhile. Try again.",
        );
      upload = next;
    }
  report({ stage: "checking", percent: 100 });
  const { status, page } = await publish.finish(commit);
  git(["update-ref", PUBLISHED, commit]);
  setRegistryEntry(git, "published", { ...entry, page });
  return { version: upload.version, listed: status === "released", page };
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
    pack: async () => ({ name: await packFile(root, id ?? "", progress) }),
    "forget-file": () => (forgetPacked(liveGit(root).git), {}),
    open: () =>
      openFile(
        root,
        process.stdin,
        Number(id),
        progress,
        controller.signal,
        // Left open, one that was stopped halfway would keep this running.
      ).finally(() => process.stdin.destroy()),
    "is-newer": () => {
      const here = kazusaVersion(root);
      return { newer: isNewer(id ?? "", here), here };
    },
    "place-game": async () => ({
      settings: await placeOpened(root, id === "trusted"),
    }),
    opened: () => {
      const { world, git } = liveGit(root);
      forgetOpened(git, world);
      return {};
    },
    "publish-registry": async () => ({
      name: (await publishingRegistry(root))?.name ?? null,
    }),
    "publish-check": () => checkPublish(root),
    publish: () =>
      publishWorld(
        root,
        {
          codes: createInterface({
            input: process.stdin,
            signal: controller.signal,
          }),
        },
        progress,
        controller.signal,
        // Left open, it would keep this running after the last code.
      ).finally(() => process.stdin.destroy()),
  };
  if (command === "read-file") {
    const { world } = liveGit(root);
    const { stdout, done } = readPacked(
      gitOrFail(root),
      world,
      controller.signal,
    );
    await Promise.all([pipeline(stdout, process.stdout), done]);
  } else if (command in commands)
    try {
      process.stdout.write(`${JSON.stringify(await commands[command]())}\n`);
    } catch (error) {
      process.exitCode = 1;
      process.stdout.write(
        `${JSON.stringify({ error: error.message.trim(), about: error.about })}\n`,
      );
    }
  else {
    console.error(`Unknown command: ${command ?? "(none)"}`);
    process.exitCode = 2;
  }
}
