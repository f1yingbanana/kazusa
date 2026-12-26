import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { text, type Git } from "./git.ts";

/**
 * What may be in a world published to a registry: its wiki, scenes, and each
 * character's looks, voice and what they know from the start. Never code, a
 * skill, a diary, a chat or a setting that could hold a key. Publishing takes
 * only these, and a world from a registry is refused with anything else in it.
 * A registry goes by the same list or a stricter one
 * (`references/registry.md`).
 */

const MAX_RELEASE_BYTES = 1024 ** 3;
const MAX_RELEASE_FILES = 20_000;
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

/**
 * A world's `package.json`: who and what it is. Setup merges `config` into the
 * plugin's own, where some settings could send a player's key or chats
 * elsewhere, so only these may be there. `user` is whoever plays it next.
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
    config: z.object({
      welcome: z.array(z.string()).optional(),
      user: z
        .object({ id: z.literal("user:player"), name: z.literal("Player") })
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
    .record(
      z.string(),
      z.object({
        look: z.string().optional(),
        hidden: z.boolean().optional(),
      }),
    )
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
        sticker: z.tuple([z.number(), z.number(), z.number()]).optional(),
      }),
    )
    .optional(),
  patches: z
    .record(
      z.string(),
      z.object({
        on: z.string(),
        at: z.tuple([z.number(), z.number()]).optional(),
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

type Kind = "page" | "memory" | "picture" | "voice" | "settings";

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
    path: /^(?:shared\/(?:cover|avatar)|shared\/backdrops\/[^/]+\/[^/]+|workspaces\/[^/]+\/(?:avatar|(?:stickers|portraits(?:\/(?:bodies|patches))?)\/[^/]+))\.(?:webp|png|jpe?g)$/,
    kind: "picture",
    maxBytes: MAX_PICTURE_BYTES,
  },
  {
    path: /^workspaces\/[^/]+\/voice\/reference\.wav$/,
    kind: "voice",
    maxBytes: MAX_VOICE_BYTES,
  },
];

/** The rule `file` may be in a release by; undefined when it may not. */
export function releaseRule(file: string, bytes: number): Rule | undefined {
  if (BAD_NAME.test(file)) return undefined;
  const rule = RULES.find((candidate) => candidate.path.test(file));
  return rule && bytes <= rule.maxBytes ? rule : undefined;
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
  const bytes = { memory: 0, page: 0, picture: 0, settings: 0, voice: 0 };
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
