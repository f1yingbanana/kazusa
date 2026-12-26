import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { text, type Git } from "./git.ts";

/**
 * What may be in a world published to a registry: anything in its own folders
 * but diaries, stats, databases and this machine's config. What Kazusa reads
 * settings from has to be what it knows, and a world that brings code or skills
 * may, but says so (`includesOf`), so people are warned before they start it. A
 * registry goes by the same rules or stricter ones (`references/registry.md`).
 */

const MAX_RELEASE_BYTES = 1024 ** 3;
const MAX_RELEASE_FILES = 50_000;
/** GitHub takes no larger file. */
const MAX_FILE_BYTES = 100 * 1024 ** 2;
const MAX_VOICES_BYTES = 200 * 1024 ** 2;
/** A registry can show the whole World Wiki, so it has limits of its own. */
const MAX_PAGES = 5_000;
const MAX_PAGES_BYTES = 25 * 1024 ** 2;
const MAX_PAGE_BYTES = 50 * 1024;
const MAX_FRONT_LENGTH = 4 * 1024;
/** And what its characters know, since it can show that too. */
const MAX_MEMORY_BYTES = 25 * 1024 ** 2;
const MAX_SETTINGS_BYTES = 200 * 1024;
const MAX_ALL_SETTINGS_BYTES = 5 * 1024 ** 2;
const MAX_PICTURE_BYTES = 5 * 1024 ** 2;
const MAX_VOICE_BYTES = 3 * 1024 ** 2;

/** Hidden files, and names Windows can't have or reads as something else. */
const BAD_NAME =
  /(?:^|\/)(?:\.|(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[\d¹²³]) *(?:\.|\/|$))|[\\:*?"<>|\p{Cc}]|[. ](?:\/|$)/iu;

/** Whether `id` can be a page's: its file's name, which leads to no folder. */
export const isPageId = (id: string): boolean =>
  !id.includes("/") && !BAD_NAME.test(`${id}.md`);

/** A plugin's folder: a path from the world that stays in `shared/`. */
export const isPluginFolder = (folder: string): boolean =>
  /^\.\/shared\/[^/]/.test(folder) &&
  !BAD_NAME.test(folder.replace(/^\.\/|\/$/g, ""));

/** Whether OpenClaw takes a plugin's ID for Kazusa's, however it's spelled. */
export const isKazusa = (id: string): boolean =>
  id.trim().toLowerCase() === "kazusa";

export const PLAYER_ID = /^user:[\w-]+$/;

/**
 * A world's `package.json`: who and what it is. Setup merges `config` into the
 * plugin's own, where some settings could send a player's key or chats
 * elsewhere, so only these may be there. `user` is whoever plays it next.
 * `plugins` are the world's own, which people are warned of.
 */
export const RELEASE_MANIFEST = z.object({
  name: z.string(),
  displayName: z.string(),
  version: z.string(),
  description: z.string().optional(),
  repository: z.object({ type: z.literal("git"), url: z.string() }),
  private: z.literal(true),
  kazusa: z.object({
    title: z.string().optional(),
    cover: z.string().optional(),
    avatar: z.string().optional(),
    systemAgent: z.string().optional(),
    language: z.string().optional(),
    defaultGroup: z.string().optional(),
    defaultGroups: z.array(z.string()).optional(),
    defaultCharacters: z.array(z.string()).optional(),
    defaultUserCharacter: z.string().optional(),
    renames: z
      .record(z.string().refine(isPageId), z.string().refine(isPageId))
      .optional(),
    plugins: z
      .object({
        allow: z.array(z.string()).optional(),
        load: z
          .object({ paths: z.array(z.string().refine(isPluginFolder)) })
          .optional(),
        entries: z
          .record(
            // Kazusa's own settings are `config`, which is held to a list.
            z.string().refine((id) => !isKazusa(id)),
            z.looseObject({}),
          )
          .optional(),
      })
      .optional(),
    config: z.object({
      welcome: z.array(z.string()).optional(),
      user: z
        .object({
          id: z.string().regex(PLAYER_ID),
          name: z.string().min(1),
        })
        .optional(),
      world: z
        .object({
          title: z.string().optional(),
          summary: z.string().optional(),
          accent: z.string().optional(),
        })
        .optional(),
    }),
  }),
});

const STICKERS = z.object({
  outfits: z.record(z.string(), z.string()).optional(),
  stickers: z
    .record(z.string(), z.object({ look: z.string().optional() }))
    .optional(),
});

const PORTRAITS = z.object({
  size: z.tuple([z.number(), z.number()]).optional(),
  eyeline: z.number().optional(),
  placement: z
    .record(
      z.string(),
      z.object({
        centre: z.number().optional(),
        floor: z.number().optional(),
        eyes: z.number().optional(),
        scale: z.number().optional(),
        offset: z.tuple([z.number(), z.number()]).optional(),
      }),
    )
    .optional(),
});

const BACKDROPS = z.object({
  states: z.record(z.string(), z.string()).optional(),
});

const PRESET = z.object({
  id: z.string(),
  name: z.string().optional(),
  source: z.literal("preset"),
  description: z.string().optional(),
});
const VOICE = z.object({
  style: z.string().optional(),
  recording: z
    .object({
      source: z.enum(["recording", "description"]),
      description: z.string().optional(),
    })
    .optional(),
  // The others are in their maker's own account with a voice service.
  voices: z.preprocess(
    (voices) =>
      Object.fromEntries(
        Object.entries(voices ?? {}).filter(
          ([, voice]) => PRESET.safeParse(voice).success,
        ),
      ),
    z.record(z.string(), PRESET),
  ),
});

type Kind =
  "page" | "memory" | "picture" | "voice" | "settings" | "skill" | "other";

/** One kind of file a release may have. */
interface Rule {
  readonly path: RegExp;
  readonly kind: Kind;
  readonly maxBytes: number;
  /** What's in it, for a file Kazusa reads settings from. */
  readonly schema?: z.ZodType;
}

const settings = (path: RegExp, schema: z.ZodType): Rule => ({
  path,
  kind: "settings",
  maxBytes: MAX_SETTINGS_BYTES,
  schema,
});

const RULES: readonly Rule[] = [
  settings(/^package\.json$/, RELEASE_MANIFEST),
  settings(/^workspaces\/[^/]+\/stickers\/stickers\.json$/, STICKERS),
  settings(/^workspaces\/[^/]+\/portraits\/portraits\.json$/, PORTRAITS),
  settings(/^workspaces\/[^/]+\/voice\/voice\.json$/, VOICE),
  settings(/^shared\/backdrops\/[^/]+\/backdrops\.json$/, BACKDROPS),
  { path: /^shared\/wiki\/.+\.md$/, kind: "page", maxBytes: MAX_PAGE_BYTES },
  {
    path: /^workspaces\/[^/]+\/(?:MEMORY|wiki\/(?:characters|concepts|entities)\/.+)\.md$/,
    kind: "memory",
    maxBytes: MAX_PAGE_BYTES,
  },
  {
    path: /^(?:shared\/(?:cover|avatar)|shared\/backdrops\/[^/]+\/[^/]+|workspaces\/[^/]+\/(?:avatar|(?:stickers|portraits)\/[^/]+))\.(?:webp|png|jpe?g)$/,
    kind: "picture",
    maxBytes: MAX_PICTURE_BYTES,
  },
  {
    path: /^workspaces\/[^/]+\/voice\/reference\.wav$/,
    kind: "voice",
    maxBytes: MAX_VOICE_BYTES,
  },
  {
    path: /^(?:shared|workspaces\/[^/]+)\/skills\/./,
    kind: "skill",
    maxBytes: MAX_FILE_BYTES,
  },
];

/** The rest of a world's own folders. */
const OTHER: Rule = {
  path: /^(?:shared|workspaces\/[^/]+)\/./,
  kind: "other",
  maxBytes: MAX_FILE_BYTES,
};

/** What Kazusa embedded the world's pages as, so nobody has to again. */
const VECTORS = "shared/memory-vectors.sqlite";

/** Diaries, stats, databases and this machine's config, which never go. */
const PRIVATE =
  /^workspaces\/[^/]+\/wiki\/days\/|^shared\/stats\.json$|(?:^|\/)openclaw\.json[^/]*$|\.(?:sqlite|db)(?:-\w+)?$/iu;

/** `RULES` as a disk that takes capitals for small letters reads them. */
const ANY_CASE = RULES.map(({ path }) => new RegExp(path.source, "iu"));

/** The rule `file` may be in a release by; undefined when it may not. */
export function releaseRule(file: string, bytes: number): Rule | undefined {
  if (BAD_NAME.test(file)) return undefined;
  let rule = RULES.find((candidate) => candidate.path.test(file));
  // Under another spelling, it would pass for a file nothing is held to.
  if (!rule && ANY_CASE.some((path) => path.test(file))) return undefined;
  if (!rule && OTHER.path.test(file))
    rule = file !== VECTORS && PRIVATE.test(file) ? undefined : OTHER;
  return rule && bytes <= rule.maxBytes ? rule : undefined;
}

/** Files that only hold something: any other could be run. */
const DATA =
  /\.(?:md|txt|json|jsonl|csv|tsv|ya?ml|toml|sqlite|webp|png|jpe?g|gif|avif|wav|mp3|ogg|opus|flac|m4a|mp4|webm)$/i;

/** Whether `file` is code, as far as its name tells. */
export const isCode = (file: string): boolean => !DATA.test(file);

/** What a world brings that acts on its own, which people are warned of. */
export type Included = "code" | "skills";

/**
 * Where a skill is read from, whatever the capitals: a repository's world is
 * held to no rules, and some disks take capitals for small letters.
 */
const SKILLS = /^(?:shared|workspaces\/[^/]+)\/(?:\.agents\/)?skills\/./iu;

/** What OpenClaw has a character's AI go by, besides who they are. */
const INSTRUCTIONS =
  /^workspaces\/[^/]+\/(?!(?:IDENTITY|MEMORY|SOUL)\.md$)[^/]+\.md$/iu;

/** What of that is in a world with these files and this `package.json`. */
export function includesOf(
  files: Iterable<string>,
  manifest: unknown,
): Included[] {
  const { kazusa } = (manifest ?? {}) as { kazusa?: { plugins?: unknown } };
  let code = Boolean(kazusa?.plugins);
  let skills = false;
  for (const file of files) {
    const isSkill = SKILLS.test(file);
    if (isSkill || INSTRUCTIONS.test(file)) skills = true;
    if ((isSkill || releaseRule(file, 0)?.kind === "other") && isCode(file))
      code = true;
  }
  return [
    ...(code ? ["code" as const] : []),
    ...(skills ? ["skills" as const] : []),
  ];
}

/** Whether a page's front matter is longer than a registry reads. */
export const hasLongFront = (raw: string): boolean =>
  (/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)?.[1].length ?? 0) >
  MAX_FRONT_LENGTH;

/** Which limit on a whole release `files` are over, if any. */
export function overLimit(
  files: readonly Pick<CommittedFile, "path" | "bytes">[],
): string | undefined {
  if (files.length > MAX_RELEASE_FILES) return "it has too many files";
  const bytes: Record<Kind, number> = {
    memory: 0,
    other: 0,
    page: 0,
    picture: 0,
    settings: 0,
    skill: 0,
    voice: 0,
  };
  let all = 0;
  let pages = 0;
  for (const file of files) {
    all += file.bytes;
    const kind = releaseRule(file.path, file.bytes)?.kind;
    if (kind === "page") pages++;
    if (kind) bytes[kind] += file.bytes;
  }
  if (all > MAX_RELEASE_BYTES) return "it's over 1 GB";
  if (bytes.voice > MAX_VOICES_BYTES) return "its voices are over 200 MB";
  if (pages > MAX_PAGES) return "its wiki has over 5,000 pages";
  if (bytes.page > MAX_PAGES_BYTES) return "its wiki is over 25 MB";
  if (bytes.memory > MAX_MEMORY_BYTES)
    return "what its characters know is over 25 MB";
  if (bytes.settings > MAX_ALL_SETTINGS_BYTES)
    return "its settings are over 5 MB";
  return undefined;
}

/** `value` with only what its schema knows; undefined when it doesn't fit. */
function known(schema: z.ZodType, raw: string): unknown {
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** A settings file as it may go out; undefined when it can't be read. */
export function releasedSettings(rule: Rule, raw: string): string | undefined {
  const value = rule.schema && known(rule.schema, raw);
  return value === undefined
    ? undefined
    : `${JSON.stringify(value, null, 2)}\n`;
}

export interface CommittedFile {
  readonly path: string;
  readonly mode: string;
  readonly blob: string;
  readonly bytes: number;
}

/** Every file of `commit`, or of the folders and files of it named. */
export const filesOf = (
  git: Git,
  commit: string,
  within: readonly string[] = [],
): CommittedFile[] =>
  text(git, ["ls-tree", "-r", "-l", "-z", commit, "--", ...within])
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      // A name can have tabs of its own.
      const tab = entry.indexOf("\t");
      const [mode, , blob, size] = entry.slice(0, tab).split(/ +/);
      return { path: entry.slice(tab + 1), mode, blob, bytes: Number(size) };
    });

/** What of a world that acts on its own changes between two of its commits. */
export function includesChanged(
  git: Git,
  from: string,
  to: string,
): Included[] {
  const pluginsOf = (commit: string) => {
    try {
      const { kazusa } = JSON.parse(
        text(git, ["show", `${commit}:package.json`]),
      ) as {
        kazusa?: { plugins?: { load?: { paths?: readonly string[] } } };
      };
      return kazusa?.plugins;
    } catch {
      // A repository's release can hold anything.
      return undefined;
    }
  };
  const plugins = [pluginsOf(from), pluginsOf(to)] as const;
  const changed = text(git, [
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    from,
    to,
    "--",
    "shared",
    "workspaces",
  ]);
  const files = changed.split("\0").filter(Boolean);
  const folders = plugins
    .flatMap((one) => one?.load?.paths ?? [])
    .map((folder) => path.posix.normalize(`${folder}/`));
  return includesOf(files, {
    kazusa: {
      plugins:
        !isDeepStrictEqual(...plugins) ||
        // Its code may do whatever a file beside it says.
        files.some((file) => folders.some((folder) => file.startsWith(folder))),
    },
  });
}

/**
 * Throws unless all of `commit` may be in a published world. For one a registry
 * offers, before any of it is used: whoever runs the registry could be anyone.
 */
export function checkReleased(git: Git, commit: string): void {
  const files = filesOf(git, commit);
  const refuse = (what: string) =>
    new Error(`This world can't be used: ${what}.`);
  const over = overLimit(files);
  if (over) throw refuse(over);
  for (const file of files) {
    // An ordinary file: not a link, another repository or something to run.
    const rule =
      file.mode === "100644" ? releaseRule(file.path, file.bytes) : undefined;
    if (!rule) throw refuse(`${file.path} isn't something a world may have`);
    if (!rule.schema) continue;
    const raw = text(git, ["cat-file", "blob", file.blob]);
    const value = known(rule.schema, raw);
    if (value === undefined || !isDeepStrictEqual(value, JSON.parse(raw)))
      throw refuse(`${file.path} has settings a world may not have`);
  }
  if (!files.some(({ path }) => path === "package.json"))
    throw refuse("it has no package.json");
}
