import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  findGit,
  repoGit,
  streamGit,
  text,
  withConfig,
  type Git,
  type GitBinary,
  type GitProgress,
} from "./git.ts";
import { checkReleased } from "./release-files.ts";

/**
 * The live world is a plain git clone of its creator's repository (the kazusa
 * skill's `references/worlds.md` §4.5): `play` points at the creator's commit
 * the world stands on, and the game is the uncommitted changes on top. A
 * release is a version tag. Nothing of Kazusa's sits beside git's own pieces
 * but the saves an update makes (`refs/saves/*`).
 */
export const PLAY = "play";
/** Where the starter says it's from: nobody releases a world of theirs there. */
export const STARTER_ORIGIN =
  "https://github.com/f1yingbanana/kazusa-new-world.git";
/** A release is a tag named for its version: `v0.4.0` or `0.4.0`. */
export const RELEASE_TAG = /^v?\d+(\.\d+)*$/;

/** Dotted numbers, by number; a suffix such as `-beta` is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) =>
    version
      .replace(/^v/, "")
      .split(/[-+]/)[0]
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

// ------------------------------------------------------------- the clone

/** Every world repository's own settings (worlds.md §4.5). */
const CONFIG: readonly (readonly [string, string])[] = [
  ["core.autocrlf", "false"],
  ["core.longpaths", "true"],
  ["core.quotePath", "false"],
  ["fetch.fsckObjects", "true"],
  // Git's own clean-up copies every save into a new pack, on a disk that may
  // not have the room, and packs replaced autosaves so they can't be freed
  // (`freeReplacedSaves`).
  ["maintenance.auto", "false"],
  ["commit.gpgSign", "false"],
  ["tag.gpgSign", "false"],
  ["user.name", "Kazusa"],
  ["user.email", "kazusa@localhost"],
];
/**
 * What the clone tracks: the creator's files. `openclaw.json` (this machine's
 * config) and `.state/` (databases) are local; a save adds them explicitly.
 */
const EXCLUDE = `# Written when the world was cloned.
/*
!/package.json
!/shared/
!/workspaces/
# The system agent's copy of the app's own skills, rewritten at every start.
/workspaces/*/.agents
.DS_Store
*.tmp
`;
/** What a world is made of: the creator's files, and the game's on top. */
export const WORLD_FILES = ["package.json", "shared", "workspaces"] as const;
/** For whatever git asks another machine: one that stalls ends it. */
const UNLESS_STALLED = [
  "-c",
  "http.lowSpeedLimit=1000",
  "-c",
  "http.lowSpeedTime=60",
] as const;
// No delta between SQLite versions exists to find (worlds.md §4.6).
const ATTRIBUTES = "*.sqlite binary -delta\n";

/** Kazusa's root, from the live world's folder (`apps/kazusa/world`). */
const kazusaRoot = (world: string) => path.resolve(world, "..", "..", "..");

/**
 * Whether `world` is a clone of its creator's repository, as setup makes every
 * world. An older Kazusa's world isn't, and doesn't run (worlds.md §3). Reads
 * the config file, so it needs no git.
 */
export function isClone(world: string): boolean {
  try {
    return /^\[remote "origin"\]/m.test(
      readFileSync(path.join(world, ".git/config"), "utf8"),
    );
  } catch {
    return false;
  }
}

/** Git holds one for moments, so an older one is from a crash or a power cut. */
const STALE_LOCK_MS = 10 * 60_000;

/**
 * Deletes the locks a stopped git left in the world's repository, each of which
 * would refuse whatever it names for good.
 */
export function clearStaleLocks(world: string): void {
  const root = path.join(world, ".git");
  const walk = (dir: string) => {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // A git at work deletes folders it empties.
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full !== path.join(root, "objects")) walk(full);
      } else if (entry.name.endsWith(".lock"))
        try {
          if (Date.now() - statSync(full).mtimeMs > STALE_LOCK_MS) rmSync(full);
        } catch {
          // Gone by now, or in use.
        }
    }
  };
  walk(root);
}

/**
 * Git pinned to the live world's repository, without locks nobody holds;
 * undefined without git or a repository.
 */
export function worldGit(world: string): Git | undefined {
  if (!existsSync(path.join(world, ".git"))) return undefined;
  const bin = findGit(kazusaRoot(world));
  if (!bin) return undefined;
  const git = repoGit(bin, world);
  try {
    git(["rev-parse", "--git-dir"]);
    clearStaleLocks(world);
    return git;
  } catch {
    return undefined;
  }
}

/** Every world repository's own settings, and what it tracks. */
function configure(git: Git, dir: string): void {
  for (const [key, value] of CONFIG) git(["config", key, value]);
  mkdirSync(path.join(dir, ".git/info"), { recursive: true });
  writeFileSync(path.join(dir, ".git/info/exclude"), EXCLUDE);
  writeFileSync(path.join(dir, ".git/info/attributes"), ATTRIBUTES);
}

/** A repository in the folder `dir`, from `url`, with nothing committed. */
export function initWorld(bin: GitBinary, dir: string, url: string): Git {
  execFileSync(bin.binary, ["init", "--quiet"], { cwd: dir, env: bin.env });
  const git = repoGit(bin, dir);
  git(["symbolic-ref", "HEAD", `refs/heads/${PLAY}`]);
  configure(git, dir);
  git(["remote", "add", "origin", url]);
  return git;
}

/**
 * Setup's download: `url` cloned at `tag` (its newest release) into `into`,
 * `play` at that commit, with every world repository's settings. Nothing else
 * comes down: later releases arrive only through `fetchInto`.
 */
export async function cloneRelease(
  bin: GitBinary,
  url: string,
  tag: string | undefined,
  into: string,
  onProgress?: (progress: GitProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  await streamGit(
    bin,
    [
      ...UNLESS_STALLED,
      "clone",
      "--progress",
      // The release and its history only: no branch, no other tag, nothing
      // the creator hasn't released.
      "--single-branch",
      "--no-tags",
      ...CONFIG.flatMap(([key, value]) => ["-c", `${key}=${value}`]),
      ...(tag ? ["--branch", tag] : []),
      url,
      path.basename(into),
    ],
    { cwd: path.dirname(into), onProgress, signal },
  );
  const git = repoGit(bin, into);
  git(["checkout", "--quiet", "-B", PLAY]);
  configure(git, into);
}

/**
 * Turns a bundled world folder into a git clone of `url` on `play`, with zero
 * network access, so dev/saves/updates work identically to remote clones.
 */
export function initBundledClone(
  bin: GitBinary,
  sourceDir: string,
  url: string,
  into: string,
): void {
  cpSync(sourceDir, into, { recursive: true });
  const git = initWorld(bin, into, url);
  git(["add", "-A"]);
  git(["commit", "--quiet", "-m", "Initial world"]);
}

/**
 * Downloads one tag or commit of `url` into the world as the ref `to`, and
 * nothing else, with a minimum speed so a stalled download fails. Nothing in
 * the world changes.
 */
export function fetchInto(
  bin: GitBinary,
  world: string,
  source: { readonly url: string; readonly from: string; readonly to: string },
  onProgress?: (progress: GitProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamGit(
    bin,
    [
      ...UNLESS_STALLED,
      "fetch",
      "--progress",
      // For worlds made before `CONFIG` said so.
      "--no-auto-maintenance",
      "--no-tags",
      source.url,
      `+${source.from}:${source.to}`,
    ],
    { cwd: world, repo: world, onProgress, signal },
  );
}

/** Where a registry's version waits until its files are checked. */
const INCOMING = "refs/kazusa/incoming";

/**
 * Downloads the exact commit a registry says is version `tag` of its world. The
 * commit's ID is made from its files, so nobody who can write to `url` can put
 * others in their place, and it gets its tag once `checkReleased` takes all of
 * them.
 */
export async function fetchReleased(
  bin: GitBinary,
  world: string,
  release: {
    readonly url: string;
    readonly commit: string;
    readonly tag: string;
  },
  onProgress?: (progress: GitProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const git = repoGit(bin, world);
  await fetchInto(
    // So it can't lead to what runs on this machine or beside it.
    withConfig(bin, { [`http.${release.url}.followRedirects`]: "false" }),
    world,
    { url: release.url, from: release.commit, to: INCOMING },
    onProgress,
    signal,
  );
  try {
    checkReleased(git, release.commit);
    git(["update-ref", `refs/tags/${release.tag}`, release.commit]);
  } finally {
    git(["update-ref", "-d", INCOMING]);
  }
}

// -------------------------------------------------------------- releases

/** The commit `ref` names, or undefined when there's none. */
export function commitOf(git: Git, ref: string): string | undefined {
  try {
    return text(git, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    return undefined;
  }
}

/** Whether `ancestor` is in `of`'s history (or is it). */
export function contains(git: Git, of: string, ancestor: string): boolean {
  try {
    git(["merge-base", "--is-ancestor", ancestor, of]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where the world comes from: its `origin` as setup wrote it, whatever git on
 * this machine is told to use in its place.
 */
export function originOf(git: Git): string | undefined {
  try {
    return text(git, ["config", "remote.origin.url"]) || undefined;
  } catch {
    return undefined;
  }
}

/** A world at a registry, as git's config here keeps it. */
export interface RegistryEntry {
  /** The registry's address (`https://example.com`). */
  readonly registry: string;
  /** The world's ID there, which never changes. */
  readonly world: string;
  /** The address of its page there, once it has been installed or published. */
  readonly page?: string;
}

/**
 * What the world was `installed` from, or is `published` as, at a registry;
 * undefined when at none.
 */
export function registryEntry(
  git: Git,
  as: "installed" | "published",
): RegistryEntry | undefined {
  const read = (key: string) => {
    try {
      return text(git, ["config", `kazusa.${as}.${key}`]);
    } catch {
      return undefined;
    }
  };
  const registry = read("registry");
  if (!registry) return undefined;
  const world = read("world");
  // Going on without it would skip what a registry's world is checked for.
  if (!world) throw new Error("This world's record of its registry is broken.");
  return { registry, world, page: read("page") || undefined };
}

/** Which of a registry's worlds this is: the one it goes to, or came from. */
export const registeredAs = (git: Git): RegistryEntry | undefined =>
  registryEntry(git, "published") ?? registryEntry(git, "installed");

export function setRegistryEntry(
  git: Git,
  as: "installed" | "published",
  entry: RegistryEntry,
): void {
  git(["config", `kazusa.${as}.page`, entry.page ?? ""]);
  git(["config", `kazusa.${as}.world`, entry.world]);
  // Last, since without it there's no entry.
  git(["config", `kazusa.${as}.registry`, entry.registry]);
}

/** A file opened here whose game isn't in place yet. */
export const OPENED = "refs/kazusa/opened";
/** Beside it: what setup says of it, and that `world/` came from one. */
export const OPENED_NOTE = "kazusa-opened.json";
/** Beside them from before its game is put in place: which try is doing so. */
export const PLACING = "kazusa-placing";

export interface OpenedWorld {
  /** The file's own commit, so no other is taken for it. */
  readonly commit: string;
  /** When its game was saved. */
  readonly savedAt?: string;
}

/** The file `world/` came from, until its game is in place. */
export function openedWorld(world: string): OpenedWorld | undefined {
  try {
    return JSON.parse(
      readFileSync(path.join(world, ".git", OPENED_NOTE), "utf8"),
    ) as OpenedWorld;
  } catch {
    return undefined;
  }
}

/** Its world is set up, so the file it came in can go. */
export function forgetOpened(git: Git, world: string): void {
  // First: from here on the game is its owner's.
  rmSync(path.join(world, ".git", PLACING), { force: true });
  if (commitOf(git, OPENED)) git(["update-ref", "-d", OPENED]);
  rmSync(path.join(world, ".git", OPENED_NOTE), { force: true });
}

/**
 * Whether the world came in a file its owner didn't vouch for: whom the console
 * wears is then theirs to say, never an update's. Kept in git's config here,
 * which no file, save or update brings.
 */
export function isUntrusted(git: Git): boolean {
  try {
    return text(git, ["config", "kazusa.untrusted"]) === "true";
  } catch {
    return false;
  }
}

export const setUntrusted = (git: Git, untrusted: boolean): void =>
  void git(["config", "kazusa.untrusted", String(untrusted)]);

/** `owner/name` of a repository on GitHub. */
export const githubRepo = (url: string): string | undefined =>
  /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)?.[1];

/** A release's page on GitHub, for its notes in full; null off GitHub. */
export function releasePage(url: string, tag: string): string | null {
  const repo = githubRepo(url);
  return repo
    ? `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`
    : null;
}

/** A version tag and the commit it names. */
export interface Release {
  readonly tag: string;
  readonly version: string;
  readonly commit: string;
}

/** A release downloaded into the world: with its notes (the tag's message). */
export interface DownloadedRelease extends Release {
  readonly notes: string | null;
  readonly date: string | null;
  /** Its page on GitHub; null off GitHub. */
  readonly url: string | null;
}

const newest = <T extends { readonly tag: string }>(
  releases: Iterable<T>,
): T | undefined =>
  [...releases].sort((a, b) => compareVersions(b.tag, a.tag))[0];

/** The newest release on a remote, by `ls-remote`: nothing downloaded. */
export async function newestRemoteRelease(
  bin: GitBinary,
  url: string,
  signal?: AbortSignal,
): Promise<Release | undefined> {
  const { stdout } = await promisify(execFile)(
    bin.binary,
    [...UNLESS_STALLED, "ls-remote", "--tags", url],
    // In no repository.
    { cwd: tmpdir(), env: bin.env, maxBuffer: 64 * 1024 * 1024, signal },
  );
  const tags = new Map<string, { tag: string; commit: string }>();
  for (const line of stdout.trim().split("\n")) {
    const [sha, ref] = line.split("\t");
    const match = /^refs\/tags\/(.+?)(\^\{\})?$/.exec(ref ?? "");
    if (!sha || !match || !RELEASE_TAG.test(match[1])) continue;
    const entry = tags.get(match[1]) ?? { tag: match[1], commit: sha };
    // An annotated tag's own id first, then the commit it names.
    if (match[2]) entry.commit = sha;
    tags.set(match[1], entry);
  }
  const release = newest(tags.values());
  return release && { ...release, version: release.tag.replace(/^v/, "") };
}

/**
 * Whether `release` is downloaded: its tag is here and names its commit. The
 * one test of it, for the check and for `world_update`.
 */
export const isDownloaded = (git: Git, release: Release): boolean =>
  commitOf(git, `refs/tags/${release.tag}`) === release.commit;

/** A downloaded release's notes and date, from its tag. */
function described(git: Git, release: Release): DownloadedRelease {
  let notes: string | null = null;
  let date: string | null = null;
  try {
    const [message, created] = text(git, [
      "tag",
      "--list",
      release.tag,
      "--format=%(contents)%00%(creatordate:iso-strict)",
    ]).split("\0");
    notes = message?.trim() || null;
    date = created?.trim() || null;
  } catch {
    // A tag without a message: no notes.
  }
  // A registry's world has its versions there, not on GitHub's pages.
  const origin = registeredAs(git) ? undefined : originOf(git);
  return {
    ...release,
    notes,
    date,
    url: origin ? releasePage(origin, release.tag) : null,
  };
}

/** The release `release` as downloaded here, with its notes. */
export function downloaded(
  git: Git,
  release: Release,
): DownloadedRelease | undefined {
  return isDownloaded(git, release) ? described(git, release) : undefined;
}

/**
 * The newest release downloaded (Settings → Updates → World) that the world
 * hasn't taken: the highest local version tag, unless `play` already has it.
 */
export function downloadedRelease(git: Git): DownloadedRelease | undefined {
  let listed: string;
  try {
    // An annotated tag's commit is `*objectname`; a lightweight one's, its own.
    listed = text(git, [
      "for-each-ref",
      "--format=%(refname:short)%00%(objectname)%00%(*objectname)",
      "refs/tags/",
    ]);
  } catch {
    return undefined;
  }
  const releases = listed
    .split("\n")
    .map((line) => line.split("\0"))
    .filter(([tag]) => tag && RELEASE_TAG.test(tag))
    .map(([tag, own, named]) => ({
      tag: tag,
      version: tag.replace(/^v/, ""),
      commit: named || own,
    }));
  const release = newest(releases);
  const head = commitOf(git, PLAY);
  if (!release || (head && contains(git, head, release.commit)))
    return undefined;
  return described(git, release);
}

/** The world's version: the release tag `play` is on, if it's on one. */
export function versionOf(git: Git): string | undefined {
  try {
    const tag = text(git, ["describe", "--tags", "--exact-match", PLAY]);
    return RELEASE_TAG.test(tag) ? tag.replace(/^v/, "") : undefined;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ play

/**
 * Moves `play` to `commit` with the index there, the files untouched: what
 * differs from it is the game again.
 */
export function standOn(git: Git, commit: string): void {
  git(["update-ref", `refs/heads/${PLAY}`, commit]);
  git(["read-tree", commit]);
  leaveSent(git);
}

/** Here while the world's files are still those being published. */
export const PUBLISHING = "refs/kazusa/publishing";
/**
 * The version last sent, until the registry's answer has come: the world's
 * files go on from it, whether or not it was taken.
 */
export const SENT = "refs/kazusa/sent";
/** The newest version `SENT` is on top of without what it changed. */
export const OVER = "refs/kazusa/over";

/**
 * For whatever puts other files in the world's place. They may lack what went
 * out, so nothing being published goes on, and the world goes on from no more
 * than `play` does.
 */
export function leaveSent(git: Git): void {
  for (const ref of [PUBLISHING, SENT, OVER]) git(["update-ref", "-d", ref]);
}
