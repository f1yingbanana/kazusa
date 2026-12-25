import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  streamGit,
  text,
  withConfig,
  type Git,
  type GitBinary,
  type GitProgress,
} from "./git.ts";
import {
  filesOf,
  RELEASE_MANIFEST,
  hasLongFront,
  releasedSettings,
  releaseRule,
} from "./release-files.ts";
import {
  commitOf,
  contains,
  isUntrusted,
  OVER,
  PLAY,
  PUBLISHING,
  RELEASE_TAG,
  SENT,
  setRegistryEntry,
  type RegistryEntry,
} from "./repo.ts";
import { isUpdating } from "./saves.ts";

/**
 * What of a world its creator publishes (the kazusa skill's
 * `references/worlds.md` §4.3), and the commit that carries it. Files get in by
 * being on a list (`release-files.ts`), never by not being on one, and the
 * commit is built from them alone: its history holds earlier releases and
 * nothing else, so no chat, diary or save can travel with it.
 */

/**
 * What a world leaves behind when it goes on from a published version: its
 * creator's own commits and version tags, which git would clear away.
 */
const OWN = "refs/kazusa/own/";

/** Why a world can't be published, named for the interface to say. */
export type PublishProblem =
  | "not-yours"
  | "updating"
  | "behind"
  | "unnamed"
  | "too-big"
  /** Other files are in the world's place by now. */
  | "changed";

export class PublishError extends Error {
  readonly about: {
    readonly problem: PublishProblem;
    /** The version it's `behind`. */
    readonly version?: number;
  };
  constructor(message: string, about: PublishError["about"]) {
    super(message);
    this.about = about;
  }
}

/** Folders of a character's workspace that are the creator's work. */
const LOOKS = ["stickers", "portraits", "voice"] as const;

/** Folders of a character's own wiki that hold what they know. */
const KNOWS = ["characters", "concepts", "entities"] as const;

/**
 * For a commit that leaves this machine: anyone can read who made it, and their
 * time zone. These come before any name in the owner's own git settings.
 */
export const ANONYMOUS = {
  TZ: "UTC",
  GIT_AUTHOR_NAME: "Kazusa",
  GIT_AUTHOR_EMAIL: "kazusa@localhost",
  GIT_COMMITTER_NAME: "Kazusa",
  GIT_COMMITTER_EMAIL: "kazusa@localhost",
};

/**
 * What a provider key or token looks like, wherever it was pasted. In JSON a
 * line break before one is `\n`, whose `n` isn't part of it.
 */
export const SECRET = new RegExp(
  `(?:\\b|(?<=\\\\(?:[bfnrt]|u[0-9a-fA-F]{4})))(?:${[
    // OpenAI, Anthropic, OpenRouter and those after them.
    "sk-[A-Za-z0-9_-]{20,}",
    "gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\\w{30,}|glpat-[\\w-]{20,}",
    "AIza[\\w-]{30,}|ya29\\.[\\w-]{20,}|GOCSPX-[\\w-]{20,}",
    "(?:AKIA|ASIA)[A-Z0-9]{16}\\b",
    "x(?:ox[abeprs]|app)-[\\w-]{20,}",
    "[rs]k_live_[A-Za-z0-9]{20,}",
    // Hugging Face, Groq, npm, Replicate, xAI, Perplexity, NVIDIA.
    "(?:hf|gsk|npm|r8)_[A-Za-z0-9]{30,}|(?:xai|pplx)-[A-Za-z0-9]{40,}|nvapi-[\\w-]{40,}",
    // A Discord bot's, and a signed token (JWT).
    "[MNO][\\w-]{22,27}\\.[\\w-]{6}\\.[\\w-]{27,}",
    "eyJ[\\w-]{10,}\\.eyJ[\\w-]{10,}\\.[\\w-]{10,}",
  ].join("|")})` +
    // Whole, with its lines as they are or as they are inside JSON.
    "|-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----(?:(?:[\\w+/=\\s:,-]|\\\\+[nr])*?-----END [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----|(?:[\\w+/=\\s:,-]|\\\\+[nr])*)",
);

/**
 * One file of a release: its `content` as it goes out, or as the last release
 * had it (`blob`, git's id), or, with neither, a picture or voice as it is on
 * disk. `storeRelease` makes blobs of them all.
 */
export interface ReleaseFile {
  readonly path: string;
  readonly bytes: number;
  readonly content?: string | Buffer;
  readonly blob?: string;
  /** Git's id of what was looked at, for one that goes as it is on disk. */
  readonly seen?: string;
}

/** A file of a release that is in the world's repository (`storeRelease`). */
export type StoredFile = ReleaseFile & { readonly blob: string };

/** What a release holds, for its creator to look over before it goes out. */
export interface Release {
  readonly files: readonly ReleaseFile[];
  readonly characters: readonly string[];
  /**
   * Characters who have slept in this world. A night rewrites what they think
   * of people and places, so nothing in their own pages is sure to be the
   * creator's writing: they're `withheld`.
   */
  readonly lived: readonly string[];
  /**
   * Files and folders play has written in. They go out as an earlier version
   * had them (`withEarlier`), or not at all.
   */
  readonly withheld: readonly string[];
  /** Files that would belong to the world but can't be published. */
  readonly skipped: readonly string[];
}

function walk(root: string, relative: string, found: string[]): void {
  let entries;
  try {
    entries = readdirSync(path.join(root, relative), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name.endsWith(".tmp")) continue;
    const child = `${relative}/${entry.name}`;
    // A link could point anywhere on this machine.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(root, child, found);
    else if (entry.isFile()) found.push(child);
  }
}

/** The names of the files right in `dir`. */
function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name }) => name);
  } catch {
    return [];
  }
}

const NOTE =
  /^- \d{4}-\d{2}-\d{2} \((.+?), (?:sure|think so|suspect|doubt it)\): /;

/**
 * A character's own page as its creator wrote it: without the notes, contact
 * dates and plans that living adds by day. Undefined for a page that playing
 * made. Only for a character who hasn't slept (`Release.lived`).
 */
export function authoredPage(raw: string): string | undefined {
  const learned = /^learned:\s*(.+?)\s*$/m.exec(
    /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? "",
  )?.[1];
  if (learned && learned.replace(/["']/g, "") !== "always known")
    return undefined;
  const kept: string[] = [];
  let section = "";
  let dropping = false;
  let inFront = false;
  for (const [at, line] of raw.split(/\r?\n/).entries()) {
    if (line === "---" && (at === 0 || inFront)) inFront = at === 0;
    if (inFront && /^seen:/.test(line)) continue;
    const heading = /^## (.+?)\s*$/.exec(line)?.[1];
    if (heading !== undefined) {
      section = heading;
      dropping = heading.startsWith("Plans recorded for ");
    } else if (section === "Notes" && line.trim() && !/^\s/.test(line)) {
      // A note's wrapped lines go or stay with it.
      const source = NOTE.exec(line)?.[1];
      dropping = source !== "always known";
    }
    if (!dropping) kept.push(line);
  }
  return `${kept
    .join("\n")
    .replace(/^## Notes\s*(?=^## |(?![\s\S]))/m, "")
    .trimEnd()}\n`;
}

function refuseSecrets(file: string, content: string): void {
  if (SECRET.test(content))
    throw new Error(
      `${file} holds what looks like a key or password. Take it out, then publish.`,
    );
}

/**
 * The page the starter had for whoever is at the keyboard, who has none now. It
 * stays behind in a world where nobody wrote on it.
 */
const STARTERS_PLAYER = `---
name: Player
home: console_room
---

# Player

The person this world is being built for.
`;

/** The files a release of `world` holds. */
export function readRelease(world: string): Release {
  const files: ReleaseFile[] = [];
  const skipped: string[] = [];
  const inside = realpathSync(world);

  const add = (file: string, change?: (raw: string) => string | undefined) => {
    const full = path.join(world, file);
    // Some folder on the way is a link, and could lead anywhere.
    if (realpathSync(full) !== path.join(inside, file)) return;
    const { size } = statSync(full);
    const rule = releaseRule(file, size);
    if (rule?.kind === "picture" || rule?.kind === "voice") {
      files.push({ path: file, bytes: size });
      return;
    }
    const raw = rule && readFileSync(full, "utf8");
    if (raw === STARTERS_PLAYER) return;
    const content =
      raw === undefined || hasLongFront(raw)
        ? undefined
        : rule?.schema
          ? releasedSettings(rule, raw)
          : raw;
    if (content === undefined) {
      skipped.push(file);
      return;
    }
    const written = change ? change(content) : content;
    if (written === undefined) return;
    refuseSecrets(file, written);
    files.push({
      path: file,
      content: written,
      bytes: Buffer.byteLength(written),
    });
  };
  const addAll = (folder: string) => {
    const found: string[] = [];
    walk(world, folder, found);
    for (const file of found) add(file);
  };

  // The cover and display picture Settings saves sit right under `shared/`.
  for (const name of filesIn(path.join(world, "shared")))
    if (/^(cover|avatar)\./.test(name)) add(`shared/${name}`);
  addAll("shared/wiki");
  addAll("shared/backdrops");

  const characters: string[] = [];
  const lived: string[] = [];
  const withheld: string[] = [];
  const workspaces = path.join(world, "workspaces");
  const ids = existsSync(workspaces)
    ? readdirSync(workspaces, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map(({ name }) => name)
        .sort()
    : [];
  for (const id of ids) {
    const home = `workspaces/${id}`;
    // Without a page in the World Wiki, a workspace is what's left of someone
    // taken out of the cast. One whose page can't go stays here with it.
    const page = `shared/wiki/characters/${id}.md`;
    if (!files.some((file) => file.path === page)) continue;
    characters.push(id);
    const own = filesIn(path.join(world, home));
    for (const name of own)
      if (name.startsWith("avatar.")) add(`${home}/${name}`);
    for (const folder of LOOKS) addAll(`${home}/${folder}`);
    // Made by their first night, before it writes anything (`createSleep`).
    const slept = () => existsSync(path.join(world, home, "wiki/days"));
    const before = files.length;
    if (!slept()) {
      const pages: string[] = [];
      for (const folder of KNOWS) walk(world, `${home}/wiki/${folder}`, pages);
      if (own.includes("MEMORY.md")) pages.push(`${home}/MEMORY.md`);
      for (const file of pages) add(file, authoredPage);
    }
    // Looked for again, since that night may begin while they are read.
    if (slept()) {
      files.length = before;
      lived.push(id);
      withheld.push(`${home}/wiki`, `${home}/MEMORY.md`);
    }
  }

  return {
    files: files.sort((a, b) => (a.path < b.path ? -1 : 1)),
    characters,
    lived,
    withheld,
    skipped,
  };
}

/** How much of what `files` hold. */
export function contentsOf(files: Release["files"]) {
  const contents = { pages: 0, pictures: 0, voices: 0, bytes: 0 };
  for (const file of files) {
    contents.bytes += file.bytes;
    const kind = releaseRule(file.path, file.bytes)?.kind;
    if (kind === "page") contents.pages++;
    if (kind === "picture") contents.pictures++;
    if (kind === "voice") contents.voices++;
  }
  return contents;
}

interface Manifest {
  readonly name?: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly kazusa?: {
    readonly cover?: string;
    readonly avatar?: string;
    readonly systemAgent?: string;
    readonly config?: {
      readonly welcome?: readonly string[];
      readonly world?: object;
    };
  };
}

const readManifest = (world: string) =>
  JSON.parse(
    readFileSync(path.join(world, "package.json"), "utf8"),
  ) as Manifest;

/** What people know a world by, as it's published. */
export function releaseTitle(world: string) {
  const { displayName, name, description } = readManifest(world);
  return {
    name: (displayName ?? name ?? "").trim(),
    description: (description ?? "").trim(),
  };
}

/**
 * Whom the console wears in the version `commit`, for a world that came in a
 * file nobody vouched for: it isn't told here, and its players still are.
 */
export const publishedConsole = (
  git: Git,
  commit: string,
): string | undefined =>
  isUntrusted(git)
    ? (JSON.parse(text(git, ["show", `${commit}:package.json`])) as Manifest)
        .kazusa?.systemAgent
    : undefined;

/**
 * The manifest a release carries. Only what's listed goes, as with files: the
 * rest could be code, a setting of this install, or its creator's address. What
 * `starter` says of an empty world, its greeting for one, stays behind too, and
 * so does who its creator plays as: the next player starts as themselves.
 */
export function releaseManifest(
  world: string,
  release: {
    readonly package: string;
    readonly version: string;
    readonly repository: string;
    readonly files: readonly Pick<ReleaseFile, "path">[];
    /** Whom the console wears when the world doesn't say (`publishedConsole`). */
    readonly systemAgent?: string;
  },
  starter?: string,
): string {
  const { kazusa = {} } = readManifest(world);
  const { name, description } = releaseTitle(world);
  const { config = {} } = kazusa;
  const empty = starter ? readManifest(starter).kazusa?.config : undefined;
  const unlessEmpty = <T>(value: T, starters: unknown) =>
    isDeepStrictEqual(value, starters) ? undefined : value;
  const picture = (file: string | undefined) =>
    release.files.some((one) => one.path === file?.replace(/^\.\//, ""))
      ? file
      : undefined;
  const manifest = `${JSON.stringify(
    RELEASE_MANIFEST.parse({
      name: release.package,
      displayName: name,
      version: release.version,
      description,
      repository: { type: "git", url: release.repository },
      private: true,
      kazusa: {
        ...kazusa,
        systemAgent: kazusa.systemAgent ?? release.systemAgent,
        cover: picture(kazusa.cover),
        avatar: picture(kazusa.avatar),
        config: {
          welcome: unlessEmpty(config.welcome, empty?.welcome),
          user: { id: "user:player", name: "Player" },
          world: unlessEmpty(config.world, empty?.world),
        },
      },
    }),
    null,
    2,
  )}\n`;
  refuseSecrets("package.json", manifest);
  return manifest;
}

/**
 * Every file of `release` as a blob in the world's repository, so what goes out
 * is what its creator was told of, whatever play writes while they confirm it.
 */
export function storeRelease(
  git: Git,
  world: string,
  release: Pick<Release, "files">,
): StoredFile[] {
  // Git takes them all at once, as files.
  const written = path.join(world, ".git", "kazusa-publish");
  rmSync(written, { recursive: true, force: true });
  mkdirSync(written);
  try {
    const waiting = release.files.filter(({ blob }) => blob === undefined);
    const sources = waiting.map((file, at) => {
      if (file.content === undefined) return file.path;
      const name = `.git/kazusa-publish/${at}`;
      writeFileSync(path.join(world, name), file.content);
      return name;
    });
    const ids = sources.length
      ? text(git, ["hash-object", "-w", "--no-filters", "--stdin-paths"], {
          input: `${sources.join("\n")}\n`,
        }).split("\n")
      : [];
    for (const [at, { path, seen }] of waiting.entries())
      if (seen && seen !== ids[at])
        throw new Error(`${path} changed meanwhile. Publish again.`);
    const stored = new Map(waiting.map(({ path }, at) => [path, ids[at]]));
    return release.files.map((file) => ({
      ...file,
      blob: file.blob ?? stored.get(file.path)!,
    }));
  } finally {
    rmSync(written, { recursive: true, force: true });
  }
}

/**
 * Commits a release on top of the last one published, or as the first commit of
 * a new history. The live files, the index and `play` aren't touched.
 */
export function commitRelease(
  git: Git,
  world: string,
  files: readonly StoredFile[],
  manifest: string,
  version: string,
  parent: string | undefined,
): string {
  const index = path.join(world, ".git", "kazusa-publish-index");
  for (const leftover of [index, `${index}.lock`])
    rmSync(leftover, { force: true });
  const entries = files.map((file) => [file.path, file.blob]);
  entries.push([
    "package.json",
    text(git, ["hash-object", "-w", "--stdin"], { input: manifest }),
  ]);
  try {
    git(["read-tree", "--empty"], { index });
    git(["update-index", "-z", "--index-info"], {
      index,
      input: entries.map(([file, id]) => `100644 ${id}\t${file}\0`).join(""),
    });
    const tree = text(git, ["write-tree"], { index });
    return text(
      git,
      [
        "commit-tree",
        tree,
        ...(parent ? ["-p", parent] : []),
        "-m",
        `Release ${version}`,
      ],
      { env: ANONYMOUS },
    );
  } finally {
    rmSync(index, { force: true });
  }
}

/**
 * `release` with what it withholds as `earlier` had it, the release before it
 * or the starter it was made from: living in a world doesn't take away what a
 * character was published knowing. One left with nothing starts over as
 * somebody new, since who has a folder is who is in the cast.
 */
export function withEarlier(
  git: Git,
  release: Release,
  earlier: string,
): Release {
  const files = [...release.files];
  const skipped = [...release.skipped];
  if (release.withheld.length)
    for (const file of filesOf(git, earlier, release.withheld)) {
      // The starter's may hold more than can be published.
      const kind = releaseRule(file.path, file.bytes)?.kind;
      if (!kind) continue;
      // Nobody can take a key out of an earlier version, so the file stays.
      if (
        (kind === "page" || kind === "memory") &&
        SECRET.test(text(git, ["cat-file", "blob", file.blob]))
      )
        skipped.push(file.path);
      else files.push(file);
    }
  for (const id of release.characters) {
    if (files.some((file) => file.path.startsWith(`workspaces/${id}/`)))
      continue;
    const page = files.find(
      (file) => file.path === `shared/wiki/characters/${id}.md`,
    );
    const name = /^name:\s*["']?(.+?)["']?\s*$/m.exec(
      String(page?.content),
    )?.[1];
    const content = `# ${name ?? id}\n`;
    files.push({
      path: `workspaces/${id}/MEMORY.md`,
      content,
      bytes: Buffer.byteLength(content),
    });
  }
  return { ...release, files, skipped };
}

/**
 * Uploads a release as the repository's `main`. The key goes in the
 * environment, never on a command line another program could read.
 */
export function pushRelease(
  bin: GitBinary,
  world: string,
  to: { readonly repository: string; readonly key: string },
  commit: string,
  onProgress?: (progress: GitProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamGit(
    signedIn(bin, to),
    [
      "push",
      "--progress",
      "--force",
      to.repository,
      `${commit}:refs/heads/main`,
    ],
    { cwd: world, repo: world, onProgress, signal },
  );
}

/**
 * Whether the world goes on from version `commit`: `play` has it, or it was
 * sent from here and the answer never came. Published without it, what it
 * changed would be undone, as what was sent on top of `OVER` does.
 */
export const goesOnFrom = (git: Git, commit: string): boolean =>
  contains(git, PLAY, commit) ||
  (contains(git, SENT, commit) && !contains(git, OVER, commit));

/** Changes refs all at once, or none when one isn't as `changes` has it. */
function changeRefs(git: Git, changes: readonly string[]): boolean {
  try {
    git(["update-ref", "--stdin"], { input: `${changes.join("\n")}\n` });
    return true;
  } catch {
    return false;
  }
}

/**
 * Before a version's files are read: whatever takes their place until it's sent
 * lets go of `PUBLISHING` (`leaveSent`). Returns the commit they stand on.
 */
export function startPublishing(git: Git): string {
  const from = commitOf(git, PLAY);
  if (!from) throw new Error("This world isn't standing on a release.");
  git(["update-ref", PUBLISHING, from]);
  return from;
}

/**
 * Before `commit` is sent, made of the files that stood on `from`. Refused when
 * they aren't the world's any more: a save was loaded, or an update taken.
 * `over` is the version it goes on top of without what that changed.
 */
export function startSending(
  git: Git,
  world: string,
  commit: string,
  from: string,
  over?: string,
): void {
  if (
    isUpdating(world) ||
    !changeRefs(git, [
      `verify refs/heads/${PLAY} ${from}`,
      `delete ${PUBLISHING} ${from}`,
      `update ${SENT} ${commit}`,
      ...(over ? [`update ${OVER} ${over}`] : []),
    ])
  )
    throw new PublishError("The world changed meanwhile.", {
      problem: "changed",
    });
}

/**
 * Before a world's first version is sent: the version tags here are its
 * creator's own, or of a world that's gone, and would be taken for later ones.
 */
export function setTagsAside(git: Git): void {
  for (const tag of text(git, ["tag", "--list"]).split("\n"))
    if (RELEASE_TAG.test(tag)) {
      // By what it names too: one of that name may be aside already.
      const id = text(git, ["rev-parse", `refs/tags/${tag}`]);
      git(["update-ref", `${OWN}tags/${tag}/${id}`, id]);
      git(["update-ref", "-d", `refs/tags/${tag}`]);
    }
}

/**
 * Stands the world on the version just published from it, as its copies do, so
 * what is published elsewhere next reaches it as an update. Unless it has other
 * files by now (`leaveSent`), which may lack what the version has.
 */
export function standOnPublished(
  git: Git,
  release: {
    readonly commit: string;
    readonly version: number;
    readonly repository: string;
    readonly entry: RegistryEntry;
  },
  from: string,
): void {
  const { commit, version, repository, entry } = release;
  git(["update-ref", `refs/tags/v${version}.0.0`, commit]);
  git(["config", "remote.origin.url", repository]);
  setRegistryEntry(git, "installed", entry);
  setRegistryEntry(git, "published", entry);
  if (!contains(git, commit, from)) git(["update-ref", `${OWN}${from}`, from]);
  if (
    changeRefs(git, [
      `update refs/heads/${PLAY} ${commit} ${from}`,
      `delete ${SENT} ${commit}`,
      `delete ${OVER}`,
    ])
  )
    git(["read-tree", commit]);
}

/** Git with a registry's key for one repository, and no other sign-in. */
export function signedIn(
  bin: GitBinary,
  to: { readonly repository: string; readonly key: string },
): GitBinary {
  const login = Buffer.from(`x-access-token:${to.key}`).toString("base64");
  return withConfig(bin, {
    [`http.${to.repository}.extraHeader`]: `Authorization: Basic ${login}`,
    // Never this machine's own.
    "credential.helper": "",
    // Many send all of GitHub over SSH, with a key of theirs.
    [`url.${to.repository}.insteadOf`]: to.repository,
    [`url.${to.repository}.pushInsteadOf`]: to.repository,
    [`http.${to.repository}.followRedirects`]: "false",
  });
}
