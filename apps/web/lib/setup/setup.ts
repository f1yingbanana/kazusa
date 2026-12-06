import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  PROVIDERS,
  WorldPackageSchema,
  type ProviderEntry,
  type WorldPackage,
} from "@kazusa/client";
import { z } from "zod";
import { mergeWorldPlugins } from "./world-plugins";
import { isClone } from "../../../kazusa/plugins/kazusa/src/world/repo.ts";
import {
  runScript,
  tracking,
  type ScriptProgress,
  type WorldDownload,
} from "../run-script";

/**
 * Where a world's config includes its system agent's tools from;
 * `scripts/system-agent.mjs` rewrites that file before every Gateway start.
 */
export const SYSTEM_AGENT_INCLUDE = "./.state/kazusa/system-agent.json";

/** A provider the setup guide offers a key for, from the shared catalog. */
export type SetupProvider = Pick<ProviderEntry, "id" | "label" | "keysUrl">;

const setupProvider = (id: string): SetupProvider | undefined => {
  const entry = PROVIDERS.find((candidate) => candidate.id === id);
  return (
    entry && {
      id: entry.id,
      label: entry.label,
      ...(entry.keysUrl ? { keysUrl: entry.keysUrl } : {}),
    }
  );
};

/**
 * Which providers the guide offers, in order: Kazusa's `models.providers`,
 * which also decides whose key runs the world's starting model (the plugin's
 * `models/config.ts`).
 */
const OfferedSchema = z.object({
  models: z.object({ providers: z.array(z.string()).default([]) }).prefault({}),
});

/**
 * Where the live world keeps provider keys: OpenClaw auth profiles, named
 * `<provider>:manual` as the plugin names them (`providers/keys.ts`).
 */
export interface KeyStore {
  /** Providers with a key saved by Kazusa. */
  readonly saved: () => Promise<readonly string[]>;
  readonly set: (provider: string, key: string) => Promise<void>;
}

const ProfileIdsSchema = z.array(z.string());

/**
 * Arguments that run `body` in a child Node process with OpenClaw's SDK at
 * `sdk` as `sdk`. It's imported by `file://` URL: Node reads a bare Windows
 * path's drive (`Z:`) as a URL scheme and refuses it, which stopped setup on
 * every Windows install.
 */
export function sdkScript(
  sdk: string,
  body: string,
  windows = process.platform === "win32",
): string[] {
  const url = pathToFileURL(sdk, { windows }).href;
  return [
    "--input-type=module",
    "-e",
    `const sdk = await import(${JSON.stringify(url)});\n${body}`,
  ];
}

/**
 * Through OpenClaw's plugin SDK in a child Node process, with the world's
 * state: setup runs before the Gateway exists. About a second a call.
 */
export function sdkKeyStore(appDir: string): KeyStore {
  const liveDir = path.join(appDir, "world");
  const sdk = path.join(
    appDir,
    "../../node_modules/openclaw/dist/plugin-sdk/provider-auth.js",
  );
  const options = {
    cwd: liveDir,
    env: {
      ...process.env,
      OPENCLAW_CONFIG_PATH: path.join(liveDir, "openclaw.json"),
      OPENCLAW_STATE_DIR: path.join(liveDir, ".state"),
    },
  };
  const script = (body: string) => sdkScript(sdk, body);
  return {
    saved: async () => {
      if (!existsSync(options.env.OPENCLAW_STATE_DIR)) return [];
      const { stdout } = await promisify(execFile)(
        process.execPath,
        script(
          "process.stdout.write(JSON.stringify(Object.keys(sdk.ensureAuthProfileStore().profiles)));",
        ),
        options,
      );
      return ProfileIdsSchema.parse(JSON.parse(stdout)).flatMap((id) =>
        id.endsWith(":manual") ? [id.slice(0, -":manual".length)] : [],
      );
    },
    set: async (provider, key) => {
      await mkdir(options.env.OPENCLAW_STATE_DIR, { recursive: true });
      await new Promise<void>((resolve, reject) => {
        const child = execFile(
          process.execPath,
          script(`let key = "";
for await (const chunk of process.stdin) key += chunk;
const saved = await sdk.upsertAuthProfileWithLock({
  profileId: ${JSON.stringify(`${provider}:manual`)},
  credential: { type: "api_key", provider: ${JSON.stringify(provider)}, key },
});
if (!saved) throw new Error("the key store is busy");`),
          options,
          (error) => {
            if (!error) resolve();
            // The message never holds the key: it arrives on stdin.
            else
              reject(
                new Error(
                  `Couldn't save the ${provider} key: ${error.message}`,
                ),
              );
          },
        );
        child.stdin?.end(key);
      });
    },
  };
}

const BaseSchema = z.object({
  systemAgent: z.record(z.string(), z.unknown()),
  config: z.looseObject({
    agents: z.looseObject({ defaults: z.record(z.string(), z.unknown()) }),
    plugins: z.looseObject({
      allow: z.array(z.string()).optional(),
      load: z.looseObject({ paths: z.array(z.string()).optional() }).optional(),
      entries: z
        .object({
          kazusa: z.looseObject({ config: z.record(z.string(), z.unknown()) }),
        })
        .catchall(
          z.looseObject({
            enabled: z.boolean().optional(),
            config: z.record(z.string(), z.unknown()).optional(),
          }),
        ),
    }),
  }),
});

export const SetupRequestSchema = z.object({
  world: z.string(),
  cast: z.array(z.string()).default([]),
  /** The character the person plays from the first start; absent, nobody. */
  play: z.string().min(1).optional(),
  /**
   * Wall clock (`YYYY-MM-DDTHH:mm`) as picked. Sim time is shown in UTC, so it
   * is kept as UTC.
   */
  startAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .optional(),
  key: z
    .object({
      provider: z.string().min(1),
      value: z.string().trim().min(1),
    })
    .optional(),
});
export type SetupRequest = z.infer<typeof SetupRequestSchema>;

export interface CharacterGroup {
  readonly name: string;
  readonly ids: readonly string[];
}

type RolePortrait = NonNullable<
  WorldPackage["kazusa"]["rolePortraits"]
>[string];

export interface WorldCharacter {
  readonly id: string;
  readonly name: string;
  readonly summary?: string;
  readonly aliases?: readonly string[];
  readonly avatarUrl?: string;
  readonly rolePortrait?: Omit<RolePortrait, "image"> & {
    readonly url: string;
  };
  readonly groups?: readonly string[];
}

export interface WorldOption {
  readonly id: string;
  /** Cloned into `world/`; until then only its `package.json` is known. */
  readonly downloaded: boolean;
  /** Included right inside the app, needing no download (`"starter"`). */
  readonly bundled?: boolean;
  readonly title: string;
  readonly description: string;
  readonly coverUrl?: string;
  readonly coverHoverUrl?: string;
  readonly coverTransitionUrl?: string;
  readonly coverAppearance?: WorldPackage["kazusa"]["coverAppearance"];
  readonly systemAgent: string;
  /** Everyone but the system agent; none means there's no cast to choose. */
  readonly characters: readonly WorldCharacter[];
  /** One list per anchor (Schools, Clubs), broadest first. */
  readonly groups: readonly {
    readonly field: string;
    readonly groups: readonly CharacterGroup[];
  }[];
  /** Group id -> display name from `shared/wiki/concepts/<id>.md`. */
  readonly groupNames?: Readonly<Record<string, string>>;
  readonly startingGroups?: readonly CharacterGroup[];
  readonly defaultCast: readonly string[];
  /** The template's `defaultUserCharacter`, when it is one of `characters`. */
  readonly defaultUserCharacter?: string;
}

/** The setup picker only needs the images, even while the world is uncloned. */
function worldArtwork(
  world: WorldPackage | undefined,
  source?: string,
  preview?: { id: string; world: WorldPackage },
) {
  const repository =
    typeof world?.repository === "string"
      ? world.repository
      : world?.repository?.url;
  const repo =
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      source ?? repository ?? "",
    )?.[1];

  function imageUrl(base: string | undefined, relativePath?: string) {
    if (!base || !relativePath) return undefined;
    const segments = relativePath.replace(/^\.\//, "").split("/");
    if (
      !segments.every(
        (segment) =>
          segment &&
          segment !== "." &&
          segment !== ".." &&
          !/[\\?#]/.test(segment),
      )
    )
      return undefined;
    if (!/\.(avif|gif|jpe?g|png|webp)$/i.test(segments.at(-1) ?? ""))
      return undefined;
    return base + segments.map(encodeURIComponent).join("/");
  }

  const remoteBase = repo && `https://raw.githubusercontent.com/${repo}/HEAD/`;
  const localBase =
    preview && `/onboarding/templates/${encodeURIComponent(preview.id)}/`;
  const manifest = world?.kazusa;
  const fallback = preview?.world.kazusa;
  const coverAppearance =
    manifest?.coverAppearance || fallback?.coverAppearance
      ? { ...fallback?.coverAppearance, ...manifest?.coverAppearance }
      : undefined;
  return {
    coverUrl:
      imageUrl(remoteBase, manifest?.coverImage) ??
      imageUrl(localBase, fallback?.coverImage),
    coverHoverUrl:
      imageUrl(remoteBase, manifest?.coverHoverImage) ??
      imageUrl(localBase, fallback?.coverHoverImage),
    coverTransitionUrl:
      imageUrl(remoteBase, manifest?.coverTransitionImage) ??
      imageUrl(localBase, fallback?.coverTransitionImage),
    coverAppearance,
    rolePortrait: (agent: string): WorldCharacter["rolePortrait"] => {
      const published = manifest?.rolePortraits?.[agent];
      const bundled =
        world?.name === preview?.world.name
          ? fallback?.rolePortraits?.[agent]
          : undefined;
      const portrait = published ?? bundled;
      if (!portrait) return undefined;
      const { image, ...placement } = portrait;
      const url = imageUrl(published ? remoteBase : localBase, image);
      return url ? { ...placement, url } : undefined;
    },
  };
}

/** A world on offer: `scripts/world.mjs list` gives one per source. */
export type ListedWorld = {
  readonly id: string;
  readonly url?: string;
  readonly previewPackage?: unknown;
} & (
  | {
      readonly downloaded: boolean;
      readonly bundled?: boolean;
      readonly package: unknown;
    }
  | { readonly error: string }
);

const DownloadedSourceSchema = z.object({
  url: z.string().optional(),
  previewPackage: z.unknown().optional(),
});
type DownloadedSource = z.infer<typeof DownloadedSourceSchema>;

/**
 * Which worlds there are and how to get one. `scripts/world.mjs` peeks at each
 * source's `package.json` and clones only the one picked, at its newest
 * release, straight into `world/` (`clone`), replacing another pick that wasn't
 * set up.
 */
export interface Catalog {
  readonly list: () => Promise<readonly ListedWorld[]>;
  readonly download: (
    id: string,
    onProgress?: (progress: ScriptProgress) => void,
    signal?: AbortSignal,
  ) => Promise<DownloadedSource | void>;
}

const ListedSchema = z.object({
  worlds: z.array(
    z.union([
      z.object({
        id: z.string(),
        downloaded: z.boolean(),
        bundled: z.boolean().optional(),
        package: z.unknown(),
        url: z.string().optional(),
        previewPackage: z.unknown().optional(),
      }),
      z.object({
        id: z.string(),
        error: z.string(),
        url: z.string().optional(),
        previewPackage: z.unknown().optional(),
      }),
    ]),
  ),
});

/** Peeks take about a second each, all at once; a clone, as long as it takes. */
export const scriptCatalog: Catalog = {
  list: async () => {
    const result = await runScript("world.mjs", ["list"], 60_000);
    if (!result.ok) throw new Error(result.error);
    return ListedSchema.parse(result.value).worlds;
  },
  download: async (id, onProgress, signal) => {
    const result = await runScript(
      "world.mjs",
      ["clone", id],
      0,
      onProgress,
      signal,
    );
    if (!result.ok) throw new Error(result.error);
    return DownloadedSourceSchema.parse(result.value);
  },
};

export interface SetupStatus {
  readonly configured: boolean;
  readonly worlds: readonly WorldOption[];
  /** The providers offered a key, in order; empty once configured. */
  readonly providers: readonly SetupProvider[];
  /** Whose key an earlier, unfinished run saved. */
  readonly savedKey: SetupProvider | null;
}

async function directories(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const AVATAR_TYPES: ReadonlyArray<readonly [string, string]> = [
  ["webp", "image/webp"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["avif", "image/avif"],
];

const SAFE_ID = /^[a-z0-9][a-z0-9._-]*$/i;

export interface SetupAvatar {
  readonly file: string;
  readonly contentType: string;
  readonly size: number;
  readonly mtimeMs: number;
}

async function findAvatar(
  workspaces: string,
  id: string,
): Promise<SetupAvatar | undefined> {
  if (!SAFE_ID.test(id)) return undefined;
  const dir = path.join(workspaces, id);
  for (const [ext, contentType] of AVATAR_TYPES) {
    const file = path.join(dir, `avatar.${ext}`);
    try {
      const info = await stat(file);
      if (info.isFile())
        return { file, contentType, size: info.size, mtimeMs: info.mtimeMs };
    } catch {
      // Try next extension
    }
  }
  return undefined;
}

async function readCard(wiki: string, id: string): Promise<string | undefined> {
  return (
    (await readIfPresent(path.join(wiki, "characters", `${id}.md`))) ??
    (await readIfPresent(path.join(wiki, "entities/characters", `${id}.md`)))
  );
}

/**
 * A character's name: their World Wiki page's, else (for the system agent, who
 * keeps her own files) their `IDENTITY.md`'s, else their id.
 */
async function characterName(workspaces: string, id: string): Promise<string> {
  const page = await readCard(path.join(workspaces, "..", "shared/wiki"), id);
  const identity = page
    ? undefined
    : await readIfPresent(path.join(workspaces, id, "IDENTITY.md"));
  return (
    (page && frontmatterField(page, "name")) ??
    (identity && frontmatterField(identity, "name")) ??
    id
  );
}

const frontmatterField = (text: string, field: string): string | undefined =>
  new RegExp(`^${field}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(text)?.[1];

const readIfPresent = async (file: string): Promise<string | undefined> =>
  existsSync(file) ? readFile(file, "utf8") : undefined;

function plainWiki(
  text: string,
  labels: Readonly<Record<string, string>>,
): string {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (_, ref: string) => labels[ref] ?? ref)
    .trim();
}

function openingParagraph(text: string): string | undefined {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (current.length) {
        paragraphs.push(current.join(" "));
        current = [];
      }
      continue;
    }
    if (line.startsWith("#") || line.startsWith("-") || line.startsWith("*")) {
      if (current.length) {
        paragraphs.push(current.join(" "));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length) paragraphs.push(current.join(" "));
  return paragraphs[0];
}

/**
 * The groups a character's page puts them in: its `in`, or in a world not yet
 * upgraded, each group its `groups` says knows them or is close to them (not
 * `everyone`, nor one that has only heard of them). YAML allows `[A, B]`, `{ A:
 * close }`, or one per line beneath the field.
 */
export function groupsIn(text: string): string[] {
  const own = entriesOf(text, "in");
  return (own.length ? own : entriesOf(text, "groups"))
    .filter(
      ([ref, level]) =>
        ref && ref.toLowerCase() !== "everyone" && level !== "heard of",
    )
    .map(([ref]) => ref);
}

function entriesOf(text: string, field: string): [string, string][] {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const lines = front.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith(`${field}:`));
  if (at < 0) return [];
  const clean = (value: string) =>
    value
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim();
  const entries: [string, string][] = [];
  const inline = lines[at].slice(field.length + 1).trim();
  if (inline)
    for (const item of inline.replace(/^[[{]|[\]}]$/g, "").split(","))
      entries.push([
        clean(item.split(":")[0] ?? ""),
        clean(item.split(":")[1] ?? ""),
      ]);
  else
    for (const line of lines.slice(at + 1)) {
      if (!/^\s+\S/.test(line)) break;
      const item = line.trim();
      if (item.startsWith("-")) entries.push([clean(item.slice(1)), ""]);
      else
        entries.push([
          clean(item.split(":")[0] ?? ""),
          clean(item.split(":")[1] ?? ""),
        ]);
    }
  return entries;
}

/**
 * The groups a world's cast belongs to, from the `groups` on their World Wiki
 * pages: those two or more share, named by the group's own page when it has
 * one.
 */
async function characterGroups(wiki: string, ids: readonly string[]) {
  const members = new Map<string, string[]>();
  for (const id of ids) {
    const card =
      (await readIfPresent(path.join(wiki, "characters", `${id}.md`))) ??
      (await readIfPresent(path.join(wiki, "entities/characters", `${id}.md`)));
    for (const ref of card ? groupsIn(card) : [])
      members.set(ref, [...(members.get(ref) ?? []), id]);
  }
  const groups = await Promise.all(
    [...members]
      .filter(([, group]) => group.length > 1)
      .map(async ([value, group]) => {
        const page = await readIfPresent(
          path.join(wiki, "concepts", `${value}.md`),
        );
        return {
          value,
          name: (page && frontmatterField(page, "name")) ?? value,
          ids: group,
        };
      }),
  );
  return groups.length
    ? [
        {
          field: "groups",
          groups: groups.toSorted((a, b) => a.name.localeCompare(b.name)),
        },
      ]
    : [];
}

/**
 * First-run setup. The player's world is a git clone of its creator's
 * repository in `world/`, so playing never touches Kazusa's own files. Every
 * step can run again, and `openclaw.json` is written last: its existence means
 * setup is done and is what starts the Gateway (`scripts/dev.mjs`).
 */
export function createSetup(
  appDir: string,
  keys: KeyStore = sdkKeyStore(appDir),
  catalog: Catalog = scriptCatalog,
) {
  const liveDir = path.join(appDir, "world");
  const configFile = path.join(liveDir, "openclaw.json");
  const envFile = path.join(liveDir, ".state/.env");

  const readWorld = async (dir: string) =>
    WorldPackageSchema.parse(
      JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")),
    );

  /** The picked world, cloned into `world/` by `prepare`. */
  async function worldOption(
    id: string,
    source?: DownloadedSource,
  ): Promise<WorldOption> {
    const dir = liveDir;
    const world = await readWorld(dir);
    const bundled = WorldPackageSchema.safeParse(source?.previewPackage).data;
    const preview = bundled && { id, world: bundled };
    const { rolePortrait, ...artwork } = worldArtwork(
      world,
      source?.url,
      preview,
    );
    const workspaces = path.join(dir, "workspaces");
    const wiki = path.join(dir, "shared/wiki");
    const ids = (await directories(workspaces)).filter(
      (agent) => agent !== world.kazusa.systemAgent,
    );
    const cards = new Map<string, string | undefined>();
    await Promise.all(
      ids.map(async (agent) => {
        cards.set(agent, await readCard(wiki, agent));
      }),
    );
    const groupRefs = new Set<string>();
    for (const card of cards.values()) {
      if (!card) continue;
      for (const ref of groupsIn(card)) groupRefs.add(ref);
    }
    const groupNames: Record<string, string> = {};
    await Promise.all(
      [...groupRefs].map(async (ref) => {
        const page = await readIfPresent(
          path.join(wiki, "concepts", `${ref}.md`),
        );
        const label = page && frontmatterField(page, "name");
        if (label) groupNames[ref] = label;
      }),
    );
    const named = await Promise.all(
      ids.map(async (agent): Promise<WorldCharacter> => {
        const card = cards.get(agent);
        const identity = card
          ? undefined
          : await readIfPresent(path.join(workspaces, agent, "IDENTITY.md"));
        const name =
          (card && frontmatterField(card, "name")) ??
          (identity && frontmatterField(identity, "name")) ??
          agent;
        const rawSummary = card
          ? (frontmatterField(card, "summary") ?? openingParagraph(card))
          : undefined;
        const summary = rawSummary
          ? plainWiki(rawSummary, groupNames)
          : undefined;
        const aliases = card
          ? entriesOf(card, "aliases")
              .map(([value]) => value)
              .filter(Boolean)
          : [];
        const groups = card ? groupsIn(card) : [];
        const portrait = rolePortrait(agent);
        const avatar = await findAvatar(workspaces, agent);
        const avatarUrl = avatar
          ? `/setup/avatar?id=${encodeURIComponent(agent)}&v=${Math.trunc(avatar.mtimeMs).toString(36)}`
          : undefined;
        return {
          id: agent,
          name,
          ...(summary ? { summary } : {}),
          ...(aliases.length ? { aliases } : {}),
          ...(avatarUrl ? { avatarUrl } : {}),
          ...(portrait ? { rolePortrait: portrait } : {}),
          ...(groups.length ? { groups } : {}),
        };
      }),
    );
    const characters = named.toSorted((a, b) => a.name.localeCompare(b.name));
    const fields = ids.length ? await characterGroups(wiki, ids) : [];
    const defaultGroupKeys = [
      ...(world.kazusa.defaultGroup ? [world.kazusa.defaultGroup] : []),
      ...(world.kazusa.defaultGroups ?? []),
    ];
    const allGroups = fields.flatMap(({ groups }) => groups);
    const startingGroups = allGroups.filter(
      ({ value, name }) =>
        defaultGroupKeys.includes(value) || defaultGroupKeys.includes(name),
    );
    const defaultCast = [
      ...new Set([
        ...defaultGroupKeys.flatMap(
          (key) =>
            allGroups.find(({ value, name }) => value === key || name === key)
              ?.ids ?? [],
        ),
        ...(world.kazusa.defaultCharacters ?? [])
          .map((one) => one.trim())
          .filter((one) => characters.some(({ id: charId }) => charId === one)),
      ]),
    ];
    const playAs = world.kazusa.defaultUserCharacter?.trim();
    return {
      id,
      downloaded: true,
      title: world.kazusa.title ?? world.displayName ?? world.name,
      description: world.description ?? "",
      ...artwork,
      systemAgent: world.kazusa.systemAgent,
      characters,
      groups: fields.map(({ field, groups }) => ({
        field,
        groups: groups.map(({ name, ids: members }) => ({
          name,
          ids: members,
        })),
      })),
      ...(Object.keys(groupNames).length ? { groupNames } : {}),
      ...(startingGroups.length
        ? {
            startingGroups: startingGroups.map(({ name, ids }) => ({
              name,
              ids,
            })),
          }
        : {}),
      defaultCast,
      ...(playAs && characters.some(({ id: one }) => one === playAs)
        ? { defaultUserCharacter: playAs }
        : {}),
    };
  }

  /** Downloaded: the whole option. Not yet (or bundled): from `package.json`. */
  async function listedOption(
    listed: ListedWorld,
  ): Promise<WorldOption | undefined> {
    const bundledPreview = WorldPackageSchema.safeParse(
      listed.previewPackage,
    ).data;
    const preview = bundledPreview && { id: listed.id, world: bundledPreview };
    const failed = "error" in listed;
    if (failed)
      console.warn(`Couldn't list the ${listed.id} world: ${listed.error}`);
    const world = failed
      ? undefined
      : WorldPackageSchema.safeParse(listed.package).data;
    const metadata = world ?? bundledPreview;
    if (!metadata && !failed) return undefined;
    const { rolePortrait: _portrait, ...artwork } = worldArtwork(
      world,
      listed.url,
      preview,
    );
    const description = world?.description ?? bundledPreview?.description ?? "";

    if (!failed && listed.downloaded && !listed.bundled) {
      return {
        ...(await worldOption(listed.id, listed)),
        ...artwork,
        description,
      };
    }

    return {
      id: listed.id,
      downloaded: failed ? false : listed.downloaded,
      ...(!failed && listed.bundled ? { bundled: true } : {}),
      title:
        metadata?.kazusa.title ??
        metadata?.displayName ??
        metadata?.name ??
        listed.id
          .split("-")
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(" "),
      description,
      ...artwork,
      systemAgent: metadata?.kazusa.systemAgent ?? "",
      characters: [],
      groups: [],
      defaultCast: [],
    };
  }

  let active:
    | {
        readonly id: string;
        readonly controller: AbortController;
        readonly done: Promise<DownloadedSource | void>;
      }
    | undefined;
  let progress: WorldDownload | undefined;

  async function cancelDownload(): Promise<void> {
    const running = active;
    if (!running) return;
    running.controller.abort();
    await running.done.catch(() => {});
  }

  /**
   * Downloads the world the player picked straight into `world/`, for its cast:
   * a clone of its newest release, git's progress kept for the guide.
   */
  async function prepare(
    id: string,
    signal?: AbortSignal,
  ): Promise<WorldOption> {
    if (active && active.id !== id) await cancelDownload();
    let current = active;
    if (!current || current.id !== id || current.controller.signal.aborted) {
      const controller = new AbortController();
      const done = catalog
        .download(
          id,
          tracking((download) => {
            if (!controller.signal.aborted) progress = download;
          }),
          controller.signal,
        )
        .finally(() => {
          if (active === current) {
            active = undefined;
            progress = undefined;
          }
        });
      current = { id, controller, done };
      active = current;
    }
    const onAbort = () => {
      if (active === current) current.controller.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const source = await current.done;
      return await worldOption(id, source ?? undefined);
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async function status(): Promise<SetupStatus> {
    const worlds = (
      await Promise.all((await catalog.list()).map(listedOption))
    ).filter((option) => option !== undefined);
    return {
      configured: existsSync(configFile),
      // Starting from scratch reads best as the last choice.
      worlds: worlds.toSorted(
        (a, b) => Number(a.id === "starter") - Number(b.id === "starter"),
      ),
      // Once a world exists its Gateway owns the auth store; setup is over.
      ...(existsSync(configFile)
        ? { providers: [], savedKey: null }
        : { providers: await offered(), savedKey: await savedKey() }),
    };
  }

  async function readBase() {
    return BaseSchema.parse(
      JSON.parse(await readFile(path.join(appDir, "base.json"), "utf8")),
    );
  }

  async function offered(): Promise<SetupProvider[]> {
    const { models } = OfferedSchema.parse(
      (await readBase()).config.plugins.entries.kazusa.config,
    );
    return models.providers.flatMap((id) => setupProvider(id) ?? []);
  }

  /** The offered provider whose key an earlier, unfinished run saved. */
  async function savedKey(): Promise<SetupProvider | null> {
    const saved = await keys.saved();
    return (await offered()).find(({ id }) => saved.includes(id)) ?? null;
  }

  /**
   * Into an auth profile. A key already there wins, so finishing an interrupted
   * run never swaps it.
   */
  async function saveKey(typed: SetupRequest["key"]): Promise<void> {
    if (!typed) return;
    const saved = await keys.saved();
    if ((await offered()).some(({ id }) => saved.includes(id))) return;
    await keys.set(typed.provider, typed.value);
  }

  async function writeConfig(request: SetupRequest): Promise<void> {
    const { kazusa: world } = await readWorld(liveDir);
    const base = await readBase();
    const agents = await directories(path.join(liveDir, "workspaces"));
    const name = await characterName(
      path.join(liveDir, "workspaces"),
      world.systemAgent,
    );
    const entries: Record<string, unknown> = Object.fromEntries(
      agents.map((id) => [id, { workspace: `./workspaces/${id}` }]),
    );
    // Its tools come with Kazusa, so they update with it.
    const included = path.join(liveDir, SYSTEM_AGENT_INCLUDE);
    await mkdir(path.dirname(included), { recursive: true });
    await writeFile(included, `${JSON.stringify(base.systemAgent, null, 2)}\n`);
    entries[world.systemAgent] = {
      $include: SYSTEM_AGENT_INCLUDE,
      workspace: `./workspaces/${world.systemAgent}`,
      identity: { name },
      cwd: liveDir,
    };
    const plugins = mergeWorldPlugins(base.config.plugins, world.plugins);
    const kazusa = {
      ...base.config.plugins.entries.kazusa.config,
      ...world.plugins?.entries?.kazusa?.config,
    };
    const memory = {
      ...(kazusa.memory as object),
      ...(world.config.memory as object | undefined),
    };
    // A chosen cast starts paused, so nobody spends anything before the player
    // is ready. Whoever they play is onstage with it, played from the start.
    const played =
      request.play && agents.includes(request.play) ? request.play : undefined;
    const chosen =
      agents.length > 1
        ? {
            stage: {
              defaultOnstage: false,
              cast: [
                ...new Set([
                  world.systemAgent,
                  ...request.cast,
                  ...(played ? [played] : []),
                ]),
              ],
            },
            clock: {
              ...(kazusa.clock as object | undefined),
              ...(world.config.clock as object | undefined),
              speed: 0,
              ...(request.startAt
                ? { startAt: `${request.startAt}:00.000Z` }
                : {}),
            },
          }
        : {};
    const config = {
      ...base.config,
      agents: {
        ...base.config.agents,
        defaults: {
          ...base.config.agents.defaults,
          systemAgent: { agentId: world.systemAgent },
        },
        entries,
      },
      plugins: {
        ...plugins,
        entries: {
          ...plugins.entries,
          kazusa: {
            ...plugins.entries?.kazusa,
            config: {
              ...kazusa,
              ...world.config,
              memory,
              ...chosen,
              // Who is played comes from the pick alone: nobody clears any
              // the template's config named.
              ...(kazusa.user || world.config.user || played
                ? {
                    user: {
                      ...withoutDefaultCharacter(kazusa.user),
                      ...withoutDefaultCharacter(world.config.user),
                      ...(played ? { defaultCharacter: played } : {}),
                    },
                  }
                : {}),
            },
          },
        },
      },
    };
    const temporary = `${configFile}.tmp`;
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporary, configFile);
  }

  async function apply(request: SetupRequest): Promise<void> {
    if (existsSync(configFile)) return;
    if (!(await catalog.list()).some(({ id }) => id === request.world))
      throw new Error(`Unknown world: ${request.world}`);
    if (
      request.key &&
      !(await offered()).some(({ id }) => id === request.key?.provider)
    )
      throw new Error(`Unknown provider: ${request.key.provider}`);
    await prepare(request.world);
    await saveKey(request.key);
    // The world is set up once this exists. The system agent's skills come
    // with every start that follows (`scripts/system-agent.mjs`).
    await writeConfig(request);
  }

  /** How far the picked world's download has got, while one runs. */
  function downloads(): { readonly progress: WorldDownload | null } {
    return { progress: progress ?? null };
  }

  /**
   * A world an older Kazusa made: set up, but not a clone of its creator's
   * repository. `scripts/dev.mjs` won't start it.
   */
  const outdated = (): boolean => existsSync(configFile) && !isClone(liveDir);

  /**
   * Sets an older Kazusa's world aside in `old-worlds/`, never deleting it, so
   * setup starts a new one. The template copies that Kazusa kept go.
   */
  async function startOver(): Promise<void> {
    if (!outdated()) throw new Error("This world doesn't need replacing.");
    const aside = path.join(appDir, "old-worlds");
    await mkdir(aside, { recursive: true });
    // Local time, as the player would name it: `world-2026-11-14-16-18`.
    const now = new Date();
    const stamp = [
      now.getFullYear(),
      now.getMonth() + 1,
      now.getDate(),
      now.getHours(),
      now.getMinutes(),
    ]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
    // On Windows, antivirus and the search indexer hold files for a moment.
    for (let wait = 100; ; wait *= 2) {
      try {
        await rename(liveDir, path.join(aside, `world-${stamp}`));
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? "";
        if (!["EPERM", "EACCES", "EBUSY"].includes(code) || wait > 6400)
          throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
    for (const cache of ["worlds", ".worlds-before-repositories"])
      await rm(path.join(appDir, cache), { recursive: true, force: true });
  }

  return {
    /** Cheap: no catalog, subprocess or network, unlike `status()`. */
    configured: () => existsSync(configFile),
    outdated,
    startOver,
    status,
    prepare,
    cancelDownload,
    apply,
    downloads,
    avatar: (id: string) => findAvatar(path.join(liveDir, "workspaces"), id),
    files: { config: configFile, env: envFile },
  };
}

// Untraced: Turbopack would otherwise watch everything under the live world,
// whose state the Gateway writes all the time, and reload every open page.
export const setup = createSetup(
  process.env.KAZUSA_APP_DIR
    ? path.resolve(/* turbopackIgnore: true */ process.env.KAZUSA_APP_DIR)
    : path.resolve(/* turbopackIgnore: true */ process.cwd(), "../kazusa"),
);

/** The template's `config.user`, less any character it would start as. */
function withoutDefaultCharacter(user: unknown): Record<string, unknown> {
  if (!user || typeof user !== "object") return {};
  const { defaultCharacter: _set, ...rest } = user as Record<string, unknown>;
  return rest;
}
