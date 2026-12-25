import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { WorldPackageSchema } from "@kazusa/client";
import { readBlobs } from "../world-update/tree.ts";
import { isPrivate } from "./address.ts";
import { SENT_PICTURES } from "../sent-pictures/place.ts";
import { needRoom, WorldFileError } from "./file-problem.ts";
import {
  copyAgent,
  copyMessages,
  readStores,
  REMOVED,
  removeStores,
  replaceIn,
  secretsIn,
  secretsOf,
  withoutConsole,
  writtenAs,
  type GameStores,
} from "./game-data.ts";
import {
  pipeGit,
  repoGit,
  text,
  withConfig,
  type Git,
  type GitBinary,
  type GitProgress,
} from "./git.ts";
import { plainArt } from "./plain-picture.ts";
import { ANONYMOUS, SECRET } from "./publish.ts";
import { BAD_NAME, filesOf, RELEASE_MANIFEST } from "./release-files.ts";
import {
  commitOf,
  compareVersions,
  initWorld,
  OPENED,
  OPENED_NOTE,
  originOf,
  PLACING,
  registeredAs,
  RELEASE_TAG,
  setRegistryEntry,
  setUntrusted,
  standOn,
  STARTER_ORIGIN,
  type OpenedWorld,
} from "./repo.ts";
import { findSave, SHARED_DB, trailersOf } from "./saves.ts";

/**
 * A whole world as one file, to carry on with elsewhere (the kazusa skill's
 * `references/worlds.md` §4.8). It is a git bundle of one commit, made from a
 * save: what the game changed on top of the creator's commit, with that one's
 * history. Unlike a save it holds no more than is listed here and in
 * `game-data.ts`, so nothing of this machine's leaves with it, and opening one
 * takes no more, since anybody could have made it.
 *
 * Node's own modules only at run time, and the wire contract's schemas.
 */

/** The one ref a file has; its last part is the Kazusa that made it. */
export const PACKED = "refs/kazusa/file/";
const GAME = ".state/kazusa/game.json";
const MESSAGES = ".state/kazusa/messages.sqlite";
const AGENT =
  /^\.state\/agents\/(?!(?:console|main)\/)([a-z0-9][a-z0-9_-]*)\/agent\/openclaw-agent\.sqlite$/;
const agentDb = (id: string) =>
  `.state/agents/${id}/agent/openclaw-agent.sqlite`;

/** Stands for the world's folder, whose own path is nobody else's business. */
const HERE = "{kazusa-world}";

const MAX_FILES = 200_000;

/**
 * The game's part of `openclaw.json`: who is there, who is played and what the
 * world is called.
 */
const SETTINGS = z.object({
  stage: z
    .object({
      defaultOnstage: z.boolean().optional(),
      cast: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  user: z
    .object({
      id: z.string().regex(/^user:[a-z0-9][a-z0-9_-]*$/),
      // The console is told it, so it is a name and nothing more.
      name: z
        .string()
        .transform((name) =>
          name
            .replace(/[\p{C}\s]+/gu, " ")
            .trim()
            .slice(0, 80),
        )
        .pipe(z.string().min(1)),
      defaultCharacter: z.string().min(1).optional(),
    })
    .optional(),
  world: RELEASE_MANIFEST.shape.kazusa.shape.config.shape.world,
});
export type GameSettings = z.infer<typeof SETTINGS>;

/** What `game.json` holds. */
const GAME_FILE = z.object({
  settings: SETTINGS,
  stores: z.record(z.string(), z.array(z.tuple([z.string(), z.unknown()]))),
});
interface Game {
  readonly settings: GameSettings;
  readonly stores: GameStores;
}

/** A database's opener, from OpenClaw's SDK: a new one, with its schema. */
export type NewAgentDatabase = (agentId: string, file: string) => DatabaseSync;

/** This machine's own, in whatever case: some disks read them all alike. */
const MACHINES = /^(?:\.state(?:\/|$)|openclaw\.json)/iu;

/** Whether a file may be in one: an ordinary file with an ordinary name. */
const isOrdinary = (file: { readonly mode: string; readonly path: string }) =>
  (file.mode === "100644" || file.mode === "100755") &&
  !BAD_NAME.test(file.path) &&
  !MACHINES.test(file.path);

/** Part of the game that isn't a file of the world's: a database, a picture. */
const isState = ({ path: file, mode }: { path: string; mode: string }) => {
  if (mode !== "100644") return false;
  const picture = file.startsWith(`${SENT_PICTURES}/`)
    ? file.slice(SENT_PICTURES.length + 1)
    : undefined;
  return (
    file === GAME ||
    file === MESSAGES ||
    AGENT.test(file) ||
    (picture !== undefined && !picture.includes("/") && !BAD_NAME.test(picture))
  );
};

// ----------------------------------------------------------------- out

/** Git holds a file up to this big whole, and reads a bigger one in passing. */
const IN_PASSING = { "core.bigFileThreshold": "16m" };

/** Writes the blob `id` to `file`, without holding it. */
function extract(bin: GitBinary, git: Git, id: string, file: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const dir = text(git, ["rev-parse", "--absolute-git-dir"]);
  const out = openSync(file, "w", 0o600);
  try {
    execFileSync(bin.binary, ["cat-file", "blob", id], {
      env: { ...withConfig(bin, IN_PASSING).env, GIT_DIR: dir },
      stdio: ["ignore", out, "pipe"],
    });
  } finally {
    closeSync(out);
  }
}

/** A commit of `entries` on `parent`, touching no file and no index. */
function commitFiles(
  git: Git,
  scratch: string,
  entries: readonly { mode: string; blob: string; path: string }[],
  parent: string,
  message: string,
): string {
  const index = path.join(scratch, "index");
  git(["update-index", "-z", "--index-info"], {
    index,
    input: entries
      .map(({ mode, blob, path: file }) => `${mode} ${blob}\t${file}\0`)
      .join(""),
  });
  const tree = text(git, ["write-tree"], { index });
  return text(git, ["commit-tree", tree, "-p", parent, "-m", message], {
    env: ANONYMOUS,
  });
}

/**
 * An address without what signs in to it; undefined unless it's `https` and
 * somewhere on the internet.
 */
function publicAddress(address: string | undefined): string | undefined {
  const url = address ? URL.parse(address) : null;
  if (url?.protocol !== "https:" || isPrivate(url.href)) return undefined;
  url.username = "";
  url.password = "";
  return url.href;
}

/**
 * Makes the save `ref` into what its file holds, ready to be read out with
 * `readPacked`. The save itself, the world and its Gateway are left alone.
 * Returns it, and what to call it.
 */
export async function packSave(
  bin: GitBinary,
  world: string,
  ref: string,
  {
    kazusaVersion,
    newAgentDatabase,
    report = () => {},
  }: {
    readonly kazusaVersion: string | null;
    readonly newAgentDatabase: NewAgentDatabase;
    readonly report?: (progress: GitProgress) => void;
  },
): Promise<{ readonly name: string; readonly commit: string }> {
  const git = repoGit(bin, world);
  const save = findSave(git, ref);
  if (!save) throw new Error("That save is gone.");
  forgetPacked(git);
  const files = filesOf(git, save.commit);
  const blobs = new Map(files.map((file) => [file.path, file]));
  const databases = files.filter(({ path: file }) => file.endsWith(".sqlite"));
  const pictures = files.filter(
    (file) => file.path.startsWith(`${SENT_PICTURES}/`) && isState(file),
  );
  // Each database is taken out in turn, copied, and stored again, packed. A
  // picture is too, but no smaller, and a few of them at a time.
  const sizes = (some: readonly GameFile[]): number =>
    some.reduce((sum, { bytes }) => sum + bytes, 0);
  needRoom(
    world,
    sizes(databases) / 2 +
      2 * Math.max(0, ...databases.map(({ bytes }) => bytes)) +
      sizes(pictures) +
      Math.max(0, ...[...inBatches(pictures)].map(sizes)),
  );
  const scratch = path.join(world, ".git", "kazusa-file");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch);
  try {
    const store = (file: string) =>
      text(git, ["hash-object", "-w", "--no-filters", file]);
    const take = (file: string): string | undefined => {
      const blob = blobs.get(file)?.blob;
      if (!blob) return undefined;
      const to = path.join(scratch, "old.sqlite");
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(`${to}${suffix}`, { force: true });
      extract(bin, git, blob, to);
      return to;
    };
    const readBlob = (file: string) =>
      text(git, ["cat-file", "blob", blobs.get(file)!.blob]);

    const entries = files.filter(isOrdinary);
    const pkg = WorldPackageSchema.parse(JSON.parse(readBlob("package.json")));
    // As opening one asks it: a file nobody can open is no backup.
    const cast = castOf(entries);
    if (!cast.size)
      throw new WorldFileError("There is nobody in that save.", {
        problem: "empty",
      });

    const sharedFile = take(SHARED_DB);
    if (!sharedFile) throw new Error("That save has no game in it yet.");
    const shared = new DatabaseSync(sharedFile, { readOnly: true });
    const config = JSON.parse(readBlob("openclaw.json")) as {
      plugins: { entries: { kazusa: { config: Record<string, unknown> } } };
    };
    let stores: GameStores;
    let replacements: ReadonlyMap<string, string>;
    try {
      const secrets = [
        ...secretsIn(shared),
        ...secretsOf(config),
        ...secretsHere(world),
      ].flatMap(writtenAs);
      refuseSecrets(bin, git, scratch, entries, secrets);
      refuseSecrets(
        bin,
        git,
        scratch,
        pastFiles(git, save.base),
        secrets,
        save.base,
      );
      replacements = new Map([
        ...secrets.map((secret) => [secret, REMOVED] as const),
        ...[world, realpathSync(world)]
          .flatMap(writtenAs)
          .map((dir) => [dir, HERE] as const),
      ]);
      stores = readStores(shared);
    } finally {
      shared.close();
    }

    const add = (name: string, file: string) =>
      entries.push({
        path: name,
        mode: "100644",
        blob: store(file),
        bytes: 0,
      });
    const game: Game = {
      settings: SETTINGS.parse(config.plugins.entries.kazusa.config),
      stores,
    };
    const gameFile = path.join(scratch, "game.json");
    writeFileSync(gameFile, replaceIn(JSON.stringify(game), replacements));
    add(GAME, gameFile);

    const messages = take(MESSAGES);
    if (messages) {
      const to = path.join(scratch, "messages.sqlite");
      copyMessages(messages, to, stores, replacements);
      add(MESSAGES, to);
      rmSync(to);
    }
    let done = 0;
    for (const id of cast) {
      const from = take(agentDb(id));
      report({
        stage: "packing",
        percent: Math.round((100 * done++) / cast.size),
      });
      if (!from) continue;
      const to = path.join(scratch, "agents", id, "openclaw-agent.sqlite");
      const db = newAgentDatabase(id, to);
      copyAgent(db, id, from, replacements);
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      add(agentDb(id), to);
      db.close();
      rmSync(path.dirname(to), { recursive: true, force: true });
    }
    entries.push(...plainSent(git, scratch, pictures));

    // Where this world is published, its creator goes on with that one.
    const at = registeredAs(git);
    const registry = publicAddress(at?.registry);
    const trailers = Object.entries({
      "Saved-At": save.savedAt,
      "Sim-Time": save.simTime,
      "World-Version": save.version,
      "Kazusa-Version": kazusaVersion,
      Origin: publicAddress(originOf(git)),
      Registry: registry,
      "Registry-World": registry && at?.world,
      "Registry-Page": registry && publicAddress(at?.page),
    }).flatMap(([key, value]) =>
      value === null || value === undefined ? [] : [`${key}: ${value}`],
    );
    const commit = commitFiles(
      git,
      scratch,
      entries,
      save.base,
      `World file\n\n${trailers.join("\n")}\n`,
    );
    git(["update-ref", `${PACKED}${kazusaVersion ?? "0"}`, commit]);
    const title = pkg.kazusa.title ?? pkg.displayName ?? pkg.name;
    const [date, time] = save.savedAt.split("T");
    // As every system and browser takes it.
    const name = `${title.replace(/[\p{Cc}<>:"/\\|?*]+/gu, " ").trim()} ${date} ${time.slice(0, 5).replace(":", ".")}.kazusa`;
    return { name, commit };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * What this machine keeps beside the world: the Gateway's own token, and the
 * codes that let people in (`apps/web/lib/auth/world-access.ts`).
 */
function secretsHere(world: string): string[] {
  const read = (file: string, secrets: (content: string) => string[]) => {
    try {
      return secrets(readFileSync(path.join(world, ".state", file), "utf8"));
    } catch {
      return [];
    }
  };
  return [
    ...read(".env", (content) =>
      content
        .split("\n")
        .map((line) => line.slice(line.indexOf("=") + 1).trim())
        .map((value) => value.replace(/^(["'])(.*)\1$/, "$2"))
        .filter((value) => value.length >= 16),
    ),
    ...read("kazusa/access.json", (content) =>
      (JSON.parse(content) as { members: { code: string }[] }).members.map(
        ({ code }) => code,
      ),
    ),
  ];
}

interface GameFile {
  readonly path: string;
  readonly mode: string;
  readonly blob: string;
  readonly bytes: number;
}

/**
 * The pictures people sent, without what a photo says of where and when it was
 * taken. One that can't be read stays here, since nobody could say what is in
 * it. A GIF or AVIF goes as it is: `plainArt` doesn't know them.
 */
function plainSent(
  git: Git,
  scratch: string,
  pictures: readonly GameFile[],
): GameFile[] {
  const kept: GameFile[] = [];
  for (const batch of inBatches(pictures)) {
    const contents = readBlobs(
      git,
      batch.map(({ blob }) => blob),
    );
    const changed: { file: GameFile; at: string }[] = [];
    for (const file of batch) {
      const raw = contents.get(file.blob)!;
      if (/\.(?:gif|avif)$/.test(file.path)) {
        kept.push(file);
        continue;
      }
      let plain: Buffer;
      try {
        plain = plainArt(file.path, raw);
      } catch {
        continue;
      }
      if (plain.equals(raw)) {
        kept.push(file);
        continue;
      }
      const at = path.join(scratch, `picture-${changed.length}`);
      writeFileSync(at, plain);
      changed.push({ file, at });
    }
    if (!changed.length) continue;
    const blobs = text(
      git,
      ["hash-object", "-w", "--no-filters", "--stdin-paths"],
      { input: `${changed.map(({ at }) => at).join("\n")}\n` },
    ).split("\n");
    for (const [n, { file }] of changed.entries())
      kept.push({ ...file, blob: blobs[n] });
  }
  return kept;
}

/** `files` a few at a time, no more than is read at once but for a big one. */
function* inBatches<T extends { readonly bytes: number }>(
  files: readonly T[],
): Generator<T[]> {
  let batch: T[] = [];
  let bytes = 0;
  for (const file of files) {
    if (batch.length && bytes + file.bytes > READ_AT_ONCE) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(file);
    bytes += file.bytes;
  }
  if (batch.length) yield batch;
}

/** Pictures, recordings, films and typefaces, where nobody writes a key. */
const MEDIA =
  /\.(?:webp|png|jpe?g|gif|avif|ico|mp3|ogg|opus|wav|flac|m4a|aac|mp4|webm|mov|woff2?|ttf|otf)$/i;
/** How much of the world's own files is read at once. */
const READ_AT_ONCE = 8 * 1024 ** 2;

/**
 * The tags of releases, which others have already. Only a world with a git
 * address of its own has any: a registry's versions were refused with a key in
 * them, and a tag beside those, or in a world made here, is no release.
 */
const releaseTags = (git: Git): string[] =>
  registeredAs(git) || originOf(git) === STARTER_ORIGIN
    ? []
    : text(git, ["tag", "--list"])
        .split("\n")
        .filter((tag) => RELEASE_TAG.test(tag))
        .map((tag) => `refs/tags/${tag}`);

/**
 * What the world's files once were, since the history of `base` goes along. Not
 * what is in a release.
 */
function pastFiles(git: Git, base: string): GameFile[] {
  const listed = text(git, [
    "rev-list",
    "--objects",
    base,
    "--not",
    ...releaseTags(git),
  ])
    .split("\n")
    // A commit has no name after it.
    .flatMap((line) => {
      const [, blob, file] = /^(\w+) (.+)$/.exec(line) ?? [];
      return blob ? [{ blob, path: file, mode: "" }] : [];
    });
  if (!listed.length) return [];
  const kinds = text(
    git,
    ["cat-file", "--batch-check=%(objecttype) %(objectsize)"],
    {
      input: `${listed.map(({ blob }) => blob).join("\n")}\n`,
    },
  ).split("\n");
  return listed.flatMap((file, n) => {
    const [kind, bytes] = kinds[n].split(" ");
    return kind === "blob" ? [{ ...file, bytes: Number(bytes) }] : [];
  });
}

/** Refuses a world whose own files hold a key: only its owner can say which. */
function refuseSecrets(
  bin: GitBinary,
  git: Git,
  scratch: string,
  files: readonly { path: string; blob: string; bytes: number }[],
  secrets: readonly string[],
  /** Where to look for the commit of each, for files of the past. */
  past?: string,
): void {
  const refuse = (
    { path: name, blob }: (typeof files)[number],
    content: string,
  ) => {
    if (
      !SECRET.test(content) &&
      !secrets.some((secret) => content.includes(secret))
    )
      return;
    const commit =
      past &&
      text(git, ["log", "--format=%h", `--find-object=${blob}`, past])
        .split("\n")
        .at(-1);
    const file = commit ? `${name} (commit ${commit})` : name;
    throw new WorldFileError(
      `${file} holds what looks like a key. Take it out, save, and download that.`,
      { problem: "key", file },
    );
  };
  const written = files.filter((file) => !MEDIA.test(file.path));
  const small = written.filter(({ bytes }) => bytes <= READ_AT_ONCE);
  for (const batch of inBatches(small)) {
    const contents = readBlobs(
      git,
      batch.map(({ blob }) => blob),
    );
    for (const file of batch)
      refuse(file, contents.get(file.blob)!.toString("utf8"));
  }
  for (const file of written) {
    if (file.bytes <= READ_AT_ONCE) continue;
    const whole = path.join(scratch, "whole");
    extract(bin, git, file.blob, whole);
    const input = openSync(whole, "r");
    try {
      const part = Buffer.alloc(READ_AT_ONCE);
      // Each starts a little before the last one's end, for a key across it.
      for (let at = 0; at < file.bytes; at += READ_AT_ONCE - 4096) {
        const read = readSync(input, part, 0, READ_AT_ONCE, at);
        refuse(file, part.toString("latin1", 0, read));
      }
    } finally {
      closeSync(input);
      rmSync(whole);
    }
  }
}

/** The ref of the one made, unless it isn't `commit` any more. */
function packedRef(git: Git, commit?: string): string | undefined {
  const [ref, at] = text(git, [
    "for-each-ref",
    "--format=%(refname) %(objectname)",
    PACKED,
  ]).split(/\s/);
  return commit === undefined || at === commit ? ref || undefined : undefined;
}

/** Forgets the one made; its space comes back with the old saves'. */
export function forgetPacked(git: Git, commit?: string): void {
  const ref = packedRef(git, commit);
  if (ref) git(["update-ref", "-d", ref]);
}

/** The file of `commit` itself, as it is made. */
export function readPacked(
  bin: GitBinary,
  world: string,
  commit: string,
  signal?: AbortSignal,
): { readonly stdout: Readable; readonly done: Promise<unknown> } {
  const ref = packedRef(repoGit(bin, world), commit);
  if (!ref) throw new Error("There's no file to download.");
  return pipeGit(
    // Looking for likenesses between files takes far longer than it saves.
    withConfig(bin, { "pack.window": "0", ...IN_PASSING }),
    world,
    ["bundle", "create", "--quiet", "--version=2", "-", ref],
    { signal },
  );
}

// ------------------------------------------------------------------ in

/** A bundle's first lines: its signature, its one ref, and an empty line. */
const HEADER = new RegExp(
  `^# v2 git bundle\\n([0-9a-f]{40}) ${PACKED}([\\w.+-]+)\\n\\n`,
);
export const MAX_HEADER = 1024;

/** The Kazusa a file is from, by its first bytes; undefined for no such file. */
export const packedWith = (start: string): string | undefined =>
  HEADER.exec(start)?.[2];

/** Whether a file from Kazusa `version` is too new for this one. */
export const isNewer = (version: string, here: string | null): boolean =>
  // A development copy with no release behind it is named for its commit.
  [version, here].every((one) => one && /^v?\d+\./.test(one)) &&
  compareVersions(version, here!) > 0;

/** A file's first lines off `input`, leaving the rest there. */
async function readHeader(
  input: Readable,
): Promise<{ readonly commit: string; readonly version: string }> {
  let start = Buffer.alloc(0);
  for (;;) {
    const chunk = input.read() as Buffer | null;
    if (chunk) start = Buffer.concat([start, chunk]);
    const end = start.indexOf("\n\n");
    if (
      end >= 0 ||
      start.length > MAX_HEADER ||
      (!chunk && input.readableEnded)
    ) {
      const header = HEADER.exec(start.subarray(0, end + 2).toString("latin1"));
      if (!header)
        throw new WorldFileError("That isn't a Kazusa world file.", {
          problem: "other",
        });
      input.unshift(start.subarray(end + 2));
      return { commit: header[1], version: header[2] };
    }
    if (!chunk)
      await new Promise<void>((resolve, reject) => {
        const settle = (error?: Error) => {
          for (const event of ["readable", "end"]) input.off(event, go);
          input.off("error", settle);
          if (error) reject(error);
          else resolve();
        };
        const go = () => settle();
        input.once("readable", go).once("end", go).once("error", settle);
      });
  }
}

/** `commit`'s files, given up on once there are too many to be a world's. */
async function listFiles(
  bin: GitBinary,
  dir: string,
  commit: string,
): Promise<{ mode: string; blob: string; bytes: number; path: string }[]> {
  const controller = new AbortController();
  const { stdout, done } = pipeGit(
    bin,
    dir,
    ["ls-tree", "-r", "-l", "-z", "--full-tree", commit],
    { signal: controller.signal },
  );
  const files = [];
  let rest = "";
  const ended = done.catch((error: unknown) => error);
  for await (const chunk of stdout.setEncoding("utf8")) {
    const entries = (rest + chunk).split("\0");
    rest = entries.pop() ?? "";
    for (const entry of entries) {
      const tab = entry.indexOf("\t");
      const [mode, , blob, size] = entry.slice(0, tab).split(/ +/);
      files.push({
        mode,
        blob,
        bytes: Number(size) || 0,
        path: entry.slice(tab + 1),
      });
    }
    if (files.length > MAX_FILES || rest.length > 64 * 1024) {
      controller.abort();
      await ended;
      throw new Error("That file can't be used: it has too many files.");
    }
  }
  const error = await ended;
  if (error instanceof Error) throw error;
  return files;
}

/**
 * What Kazusa runs, or does as told by, rather than shows; in whatever case, as
 * above.
 */
const RUNS = /^(?:shared\/(?:skills|plugins)|workspaces\/[^/]+\/skills)\//iu;
/** The world's own files that are safe from anybody. */
const isSafe = (file: string): boolean =>
  /^(?:package\.json$|shared\/|workspaces\/)/.test(file) && !RUNS.test(file);

/** A package's settings that are safe from anybody. */
const SAFE_SETTINGS = RELEASE_MANIFEST.shape.kazusa.shape.config.pick({
  welcome: true,
  world: true,
});

/**
 * What of a package's own part is used without its owner's trust. The console
 * wears nobody from it: it runs commands, and would be told their page and what
 * they remember as its own.
 */
function safePackage({
  plugins: _plugins,
  systemAgent: _systemAgent,
  config,
  ...rest
}: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...rest, config: SAFE_SETTINGS.safeParse(config).data ?? {} };
}

const PACKAGE = "package.json";

/** The package of the file `commit`, as it is used without that trust. */
function safePackageOf(git: Git, commit: string): string {
  const pkg = JSON.parse(
    text(git, ["cat-file", "blob", `${commit}:${PACKAGE}`]),
  ) as { kazusa: Record<string, unknown> };
  return `${JSON.stringify({ ...pkg, kazusa: safePackage(pkg.kazusa) }, null, 2)}\n`;
}

/**
 * Reads a world's file from `input` into the new folder `into`, `bytes` long: a
 * world as setup clones one, with the game's own changes on top, less what
 * would run here. The rest of the game waits in git for `placeGame`.
 */
export async function openWorldFile(
  bin: GitBinary,
  into: string,
  input: Readable,
  {
    bytes,
    kazusaVersion,
    report = () => {},
    signal,
  }: {
    readonly bytes: number;
    readonly kazusaVersion: string | null;
    readonly report?: (progress: GitProgress) => void;
    readonly signal?: AbortSignal;
  },
): Promise<void> {
  mkdirSync(into, { recursive: true });
  needRoom(into, bytes);
  const { commit, version } = await readHeader(input);
  if (isNewer(version, kazusaVersion))
    throw new WorldFileError(
      `That file is from Kazusa ${version}, and this is ${kazusaVersion}. Update Kazusa, then open it.`,
      { problem: "newer", version, here: kazusaVersion! },
    );
  // Names that another system would read as something else are refused here
  // too, whatever this one is.
  const strict = withConfig(bin, {
    "core.protectNTFS": "true",
    "core.protectHFS": "true",
    ...IN_PASSING,
  });
  // From nowhere, until `placeGame` knows whether to take the file's word.
  const git = initWorld(strict, into, "");
  let received = 0;
  let percent = -1;
  input.on("data", (chunk: Buffer) => {
    received += chunk.length;
    const now = Math.min(85, Math.floor((85 * received) / bytes));
    if (now > percent) report({ stage: "receiving", percent: (percent = now) });
  });
  const { stdout, done } = pipeGit(
    strict,
    into,
    ["index-pack", "--stdin", "--strict", `--max-input-size=${bytes}`],
    { input, signal },
  );
  stdout.resume();
  try {
    await done;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new WorldFileError(
      "That file is damaged. Download it again.",
      { problem: "damaged" },
      error,
    );
  }
  report({ stage: "checking", percent: 90 });
  const refuse = (what: string, cause?: unknown) =>
    new Error(`That file can't be used: ${what}.`, { cause });
  const [, base, ...others] = text(git, [
    "rev-list",
    "--parents",
    "--max-count=1",
    commit,
  ]).split(" ");
  if (!base || others.length) throw refuse("it isn't one world");
  const about = trailersOf(text(git, ["cat-file", "commit", commit]));

  // A save made here holds the rest of the creator's own files too, and
  // loading one writes them out.
  const own = (await listFiles(strict, into, base)).find(({ path: file }) =>
    MACHINES.test(file),
  );
  if (own) throw refuse(`it carries ${own.path}, which is this machine's own`);
  const files = await listFiles(strict, into, commit);
  const odd = files.find((file) => !isOrdinary(file) && !isState(file));
  if (odd) throw refuse(`${odd.path} isn't something a world may have`);
  needRoom(into, 2 * files.reduce((sum, file) => sum + file.bytes, 0));

  const kept = files.filter((file) => isSafe(file.path) && !isState(file));
  if (!castOf(files).size) throw refuse("there is nobody in it");
  writeOut(git, into, kept);
  try {
    WorldPackageSchema.parse(
      JSON.parse(readFileSync(path.join(into, "package.json"), "utf8")),
    );
  } catch (error) {
    throw refuse("its package.json doesn't describe a world", error);
  }

  const worldVersion = about.get("World-Version");
  if (worldVersion && RELEASE_TAG.test(worldVersion))
    git(["update-ref", `refs/tags/v${worldVersion.replace(/^v/, "")}`, base]);
  git(["update-ref", OPENED, commit]);
  try {
    gameOf(git, into);
  } catch (error) {
    throw refuse("its game can't be read", error);
  }
  standOn(git, base);
  const savedAt = Date.parse(about.get("Saved-At") ?? "");
  const note: OpenedWorld = {
    commit,
    ...(Number.isNaN(savedAt)
      ? {}
      : { savedAt: new Date(savedAt).toISOString() }),
  };
  writeFileSync(path.join(into, ".git", OPENED_NOTE), JSON.stringify(note));
}

/**
 * Sets where an opened file's world updates from, by its own word. That address
 * is called again and again, and what it answers with goes into the world, so
 * without its owner's trust it has to be one that Kazusa offers itself.
 */
function placeAddresses(
  git: Git,
  commit: string,
  isUsable: (address: string) => boolean,
): void {
  const about = trailersOf(text(git, ["cat-file", "commit", commit]));
  const usable = (name: string): string | undefined => {
    const address = publicAddress(about.get(name));
    return address && isUsable(address) ? address : undefined;
  };
  const origin = usable("Origin");
  const registry = URL.parse(usable("Registry") ?? "")?.origin;
  const id = about.get("Registry-World");
  const page = usable("Registry-Page");
  // Empty is none: an earlier try may have been trusted.
  setRegistryEntry(
    git,
    "installed",
    registry && id && /^[\w-]{1,100}$/.test(id)
      ? {
          registry,
          world: id,
          page: page && new URL(page).origin === registry ? page : undefined,
        }
      : { registry: "", world: "" },
  );
  // A registry says itself where its worlds are.
  git(["config", "remote.origin.url", origin ?? registry ?? ""]);
}

/** Writes files of a commit out into the world, and touches no index. */
function writeOut(
  git: Git,
  world: string,
  files: readonly { mode: string; blob: string; path: string }[],
): void {
  if (!files.length) return;
  const index = path.join(world, ".git", "kazusa-file-index");
  for (const leftover of [index, `${index}.lock`])
    rmSync(leftover, { force: true });
  try {
    git(["update-index", "-z", "--index-info"], {
      index,
      input: files
        .map(({ mode, blob, path: file }) => `${mode} ${blob}\t${file}\0`)
        .join(""),
    });
    git(["checkout-index", "--all", "--force", "--quiet"], { index });
  } finally {
    rmSync(index, { force: true });
  }
}

/**
 * What of an opened file's game goes in `.state/`, where this machine keeps its
 * own. Throws when it isn't one, so it is asked before anything is put there.
 */
function gameOf(git: Git, world: string) {
  const commit = commitOf(git, OPENED);
  if (!commit) throw new Error("Open the file again.");
  const files = filesOf(git, commit);
  const { settings, stores } = GAME_FILE.parse(
    JSON.parse(
      text(git, ["cat-file", "blob", `${commit}:${GAME}`]).replaceAll(
        HERE,
        JSON.stringify(world).slice(1, -1),
      ),
    ),
  );
  return {
    commit,
    files,
    settings,
    stores: withoutConsole(stores),
    pictures: files.filter(({ path: file }) =>
      file.startsWith(`${SENT_PICTURES}/`),
    ),
  };
}

/** Who has a folder among `files`, from anybody. */
const castOf = (files: readonly { readonly path: string }[]) =>
  new Set(
    files.flatMap(({ path: file }) => {
      const [folder, id, inside] = file.split("/");
      return folder === "workspaces" && inside && isSafe(file) ? [id] : [];
    }),
  );

/**
 * The databases among `files` that somebody in them has. By the file alone,
 * never by what is in `world/`, so that clearing names what placing did.
 */
function databasesOf(files: ReturnType<typeof filesOf>) {
  const cast = castOf(files);
  return files.flatMap(({ path: file, blob }) => {
    const id = AGENT.exec(file)?.[1];
    return file === MESSAGES || (id && cast.has(id))
      ? [{ file, blob, id }]
      : [];
  });
}

/** Removes a file of the world's, and the folders it leaves empty. */
function removeFile(world: string, file: string): void {
  rmSync(path.join(world, file), { force: true });
  for (let dir = path.dirname(file); dir !== "."; dir = path.dirname(dir))
    try {
      rmdirSync(path.join(world, dir));
    } catch {
      return;
    }
}

const removeDatabase = (world: string, file: string): void => {
  for (const suffix of ["-wal", "-shm", "-journal", ""])
    removeFile(world, `${file}${suffix}`);
};

/**
 * Takes out of `.state/` what `placeGame` put there of a file's game whose
 * world was never set up, before another takes its place: `.state/` stays for
 * that one, with the keys in it, and nobody has played this game. Only what the
 * file holds goes, by name, and nothing if none of it was put there. Can run
 * again.
 */
export function clearPlaced(git: Git, world: string): void {
  const placing = path.join(world, ".git", PLACING);
  if (!existsSync(placing)) return;
  const { commit, files, pictures, stores } = gameOf(git, world);
  // As the file has it again, unless somebody changed it since.
  const pkg = path.join(world, PACKAGE);
  if (
    existsSync(pkg) &&
    readFileSync(pkg, "utf8") === safePackageOf(git, commit)
  )
    writeOut(
      git,
      world,
      files.filter(({ path: file }) => file === PACKAGE),
    );
  for (const { file } of databasesOf(files)) removeDatabase(world, file);
  // OpenClaw's own list of bad databases, made as those were.
  removeDatabase(world, ".state/state/openclaw-quarantine.sqlite");
  for (const { path: file } of pictures) removeFile(world, file);
  if (existsSync(path.join(world, SHARED_DB))) {
    const shared = new DatabaseSync(path.join(world, SHARED_DB));
    try {
      shared.exec("PRAGMA busy_timeout = 5000");
      removeStores(shared, stores);
    } finally {
      shared.close();
    }
  }
  rmSync(placing);
}

/**
 * Puts the game of the opened file `expected` in place, once its world is the
 * one picked and before its first start: chats, what everyone thought and did,
 * and where the clock stood, paused. `trusted` brings what it would run too,
 * who the console is, and where it updates from. Returns the game's own
 * settings, for `openclaw.json`. Can run again.
 */
export async function placeGame(
  bin: GitBinary,
  world: string,
  {
    expected,
    trusted,
    isOffered,
    newAgentDatabase,
    putStore,
  }: {
    readonly expected: string;
    readonly trusted: boolean;
    /** Whether Kazusa itself offers worlds from that address. */
    readonly isOffered: (address: string) => boolean;
    readonly newAgentDatabase: NewAgentDatabase;
    /** Keeps one entry in one of Kazusa's stores, through OpenClaw. */
    readonly putStore: (
      store: string,
      key: string,
      value: unknown,
    ) => Promise<void>;
  },
): Promise<GameSettings> {
  const git = repoGit(bin, world);
  const { commit, files, settings, stores, pictures } = gameOf(git, world);
  // Whoever asks late: the game there now is being played.
  if (existsSync(path.join(world, "openclaw.json")))
    throw new Error("A world is set up already.");
  const replaced = () =>
    new WorldFileError("Setup went on with another world.", {
      problem: "replaced",
    });
  if (commit !== expected) throw replaced();
  // What an earlier try left, which may have been trusted.
  clearPlaced(git, world);
  const placing = path.join(world, ".git", PLACING);
  const mine = randomUUID();
  writeFileSync(placing, mine);
  /** Asked before each part: this may take minutes, and another be picked. */
  const isMine = () => {
    if (!existsSync(placing) || readFileSync(placing, "utf8") !== mine)
      throw replaced();
  };
  placeAddresses(git, commit, trusted ? () => true : isOffered);
  setUntrusted(git, !trusted);
  if (trusted)
    writeOut(
      git,
      world,
      files.filter(
        (file) =>
          (file.path === "package.json" || !isSafe(file.path)) &&
          !isState(file),
      ),
    );
  else {
    // An earlier try may have been trusted.
    for (const file of files)
      if (!isSafe(file.path) && !isState(file)) removeFile(world, file.path);
    writeFileSync(path.join(world, PACKAGE), safePackageOf(git, commit));
  }
  const scratch = path.join(world, ".git", "kazusa-file");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch);
  const here = new Map([[HERE, JSON.stringify(world).slice(1, -1)] as const]);
  try {
    writeOut(git, world, pictures);
    for (const { file, blob, id } of databasesOf(files)) {
      isMine();
      const from = path.join(scratch, "old.sqlite");
      extract(bin, git, blob, from);
      const to = path.join(world, file);
      removeDatabase(world, file);
      mkdirSync(path.dirname(to), { recursive: true });
      if (id) copyAgent(newAgentDatabase(id, to), id, from, here);
      else copyMessages(from, to, stores, here);
      rmSync(from);
    }
    for (const [store, entries] of Object.entries(stores))
      for (const [key, value] of entries) {
        isMine();
        await putStore(
          store,
          key,
          store === "clock" ? { ...(value as object), speed: 0 } : value,
        );
      }
    isMine();
    return settings;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
