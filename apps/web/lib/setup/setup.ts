import {
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  PROVIDERS,
  WorldPackageSchema,
  type ProviderEntry,
} from "@kazusa/client";
import { z } from "zod";
import { mergeWorldPlugins } from "./world-plugins.ts";
import {
  isClone,
  openedWorld,
} from "../../../kazusa/plugins/kazusa/src/world/repo.ts";
import type {
  FileProblem,
  GameSettings,
} from "../../../kazusa/plugins/kazusa/src/world/world-file.ts";
import {
  runScript,
  tracking,
  type ScriptProgress,
  type WorldDownload,
} from "../run-script.ts";
import type { FileFailure } from "./send-file.ts";

/**
 * Where a world's config includes its system agent's tools from;
 * `scripts/system-agent.mjs` rewrites that file before every Gateway start.
 */
export const SYSTEM_AGENT_INCLUDE = "./.state/kazusa/system-agent.json";

/** The console: the system agent's own agent, and where its workspace is. */
export const CONSOLE_ID = "console";
export const CONSOLE_WORKSPACE = "./.state/kazusa/console";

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

/** The world opened from a file, which setup goes on with as it is. */
export const FILE_ID = "file";

/** Why something went wrong, as the routes tell it. */
export function whyNot(error: unknown): FileFailure {
  if (!(error instanceof Error)) return { error: String(error) };
  const about = error.cause as FileProblem | undefined;
  return { error: error.message, ...(about?.problem ? { about } : {}) };
}

export const SetupRequestSchema = z.object({
  world: z.string(),
  /** An opened file's skills, plugins, settings and address are used too. */
  trusted: z.boolean().optional(),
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

export interface WorldCharacter {
  readonly id: string;
  readonly name: string;
  readonly summary?: string;
  readonly aliases?: readonly string[];
  readonly avatarUrl?: string;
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
  /** Cover art: the picture its `package.json`'s `kazusa.cover` names. */
  readonly cover?: string;
  /** Who the console is in its chat: who it wears, or itself. */
  readonly systemAgent: string;
  /** The cast; none means there's no cast to choose. */
  readonly characters: readonly WorldCharacter[];
  /** One list per anchor (Schools, Clubs), broadest first. */
  readonly groups: readonly {
    readonly field: string;
    readonly groups: readonly CharacterGroup[];
  }[];
  /** Group id -> display name from `shared/wiki/concepts/<id>.md`. */
  readonly groupNames?: Readonly<Record<string, string>>;
  readonly defaultCast: readonly string[];
  /** The template's `defaultUserCharacter`, when it is one of `characters`. */
  readonly defaultUserCharacter?: string;
  /**
   * From a file: its game goes on, so there is no cast to choose. With when it
   * was saved.
   */
  readonly file?: { readonly savedAt?: string };
}

/** A world on offer: `scripts/world.mjs list` gives one per source. */
export type ListedWorld =
  | {
      readonly id: string;
      readonly downloaded: boolean;
      readonly bundled?: boolean;
      readonly cover?: string;
      readonly package: unknown;
    }
  | { readonly id: string; readonly error: string };

/**
 * Which worlds there are and how to get one. `scripts/world.mjs` peeks at each
 * source's `package.json` and clones only the one picked, at its newest
 * release, straight into `world/` (`clone`), replacing another pick that wasn't
 * set up.
 */
export interface Catalog {
  readonly list: () => Promise<readonly ListedWorld[]>;
  /** Resolves to the id the world is listed by (a pasted URL may be one). */
  readonly download: (
    id: string,
    onProgress?: (progress: ScriptProgress) => void,
    signal?: AbortSignal,
  ) => Promise<string | void>;
  /** Fetches a listed world into `library/` ahead of the pick. */
  readonly prefetch?: (
    id: string,
    onProgress?: (progress: ScriptProgress) => void,
  ) => Promise<void>;
  /** Opens a world's file, `bytes` long, into `world/`: its cover. */
  readonly open?: (
    input: Readable,
    bytes: number,
    onProgress: (progress: ScriptProgress) => void,
    signal: AbortSignal,
  ) => Promise<{ readonly cover?: string }>;
  /** Puts an opened file's game in place: its settings. */
  readonly place?: (trusted: boolean) => Promise<GameSettings>;
  /** Lets go of the opened file, once its world is set up. */
  readonly placed?: () => Promise<void>;
}

const ListedSchema = z.object({
  worlds: z.array(
    z.union([
      z.object({
        id: z.string(),
        downloaded: z.boolean(),
        bundled: z.boolean().optional(),
        cover: z.string().optional(),
        package: z.unknown(),
      }),
      z.object({ id: z.string(), error: z.string() }),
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
    return z.object({ id: z.string() }).parse(result.value).id;
  },
  prefetch: async (id, onProgress) => {
    const result = await runScript(
      "world.mjs",
      ["prefetch", id],
      0,
      onProgress,
    );
    if (!result.ok) throw new Error(result.error);
  },
  open: async (input, bytes, onProgress, signal) => {
    const result = await runScript(
      "world.mjs",
      ["open", String(bytes)],
      0,
      onProgress,
      signal,
      input,
    );
    if (!result.ok) throw new Error(result.error, { cause: result.about });
    return z.object({ cover: z.string().optional() }).parse(result.value);
  },
  place: async (trusted) => {
    const result = await runScript(
      "world.mjs",
      ["place-game", ...(trusted ? ["trusted"] : [])],
      0,
    );
    if (!result.ok) throw new Error(result.error);
    return result.value.settings as GameSettings;
  },
  placed: async () => {
    const result = await runScript("world.mjs", ["opened"], 60_000);
    if (!result.ok) throw new Error(result.error);
  },
};

export interface SetupStatus {
  readonly configured: boolean;
  readonly worlds: readonly WorldOption[];
  /** The providers offered a key, in order; empty once configured. */
  readonly providers: readonly SetupProvider[];
  /** Whose key an earlier, unfinished run saved. */
  readonly savedKey: SetupProvider | null;
  /**
   * The world picked before the guide (`KAZUSA_WORLD`, a listed id or a git
   * URL), such as on the page that started a container: the guide opens on it.
   * Only until a world is downloaded: after that the pick is the player's, and
   * opening the guide again must not download this one over theirs.
   */
  readonly preset: string | null;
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
export type Setup = ReturnType<typeof createSetup>;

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
  async function worldOption(id: string): Promise<WorldOption> {
    const dir = liveDir;
    const world = await readWorld(dir);
    if (id === FILE_ID) {
      return {
        id,
        downloaded: true,
        title: world.kazusa.title ?? world.displayName ?? world.name,
        description: world.description ?? "",
        systemAgent: world.kazusa.systemAgent ?? CONSOLE_ID,
        characters: [],
        groups: [],
        defaultCast: [],
        file: { ...openedWorld(dir) },
      };
    }
    const workspaces = path.join(dir, "workspaces");
    const wiki = path.join(dir, "shared/wiki");
    const ids = await directories(workspaces);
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
    // The world's system agent is always active: it's who answers the
    // player, so nobody picks it off.
    const systemAgent =
      world.kazusa.systemAgent &&
      characters.some(({ id: one }) => one === world.kazusa.systemAgent)
        ? world.kazusa.systemAgent
        : undefined;
    if (systemAgent && !defaultCast.includes(systemAgent))
      defaultCast.push(systemAgent);
    const playAs = world.kazusa.defaultUserCharacter?.trim();
    return {
      id,
      downloaded: true,
      title: world.kazusa.title ?? world.displayName ?? world.name,
      description: world.description ?? "",
      systemAgent: systemAgent ?? CONSOLE_ID,
      characters,
      groups: fields.map(({ field, groups }) => ({
        field,
        groups: groups.map(({ name, ids: members }) => ({
          name,
          ids: members,
        })),
      })),
      ...(Object.keys(groupNames).length ? { groupNames } : {}),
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
    if ("error" in listed) {
      console.warn(`Couldn't list the ${listed.id} world: ${listed.error}`);
      return undefined;
    }
    const cover = listed.cover ? { cover: listed.cover } : {};
    if (listed.downloaded && !listed.bundled)
      return { ...(await worldOption(listed.id)), ...cover };
    const world = WorldPackageSchema.safeParse(listed.package).data;
    if (!world) return undefined;
    return {
      id: listed.id,
      downloaded: listed.downloaded,
      ...(listed.bundled ? { bundled: true } : {}),
      ...cover,
      title: world.kazusa.title ?? world.displayName ?? world.name,
      description: world.description ?? "",
      systemAgent: world.kazusa.systemAgent ?? CONSOLE_ID,
      characters: [],
      groups: [],
      defaultCast: [],
    };
  }

  let active:
    | {
        readonly id: string;
        readonly controller: AbortController;
        readonly done: Promise<string | void>;
      }
    | undefined;
  let progress: WorldDownload | undefined;

  /**
   * The first listed world, fetched into `library/` from the moment setup is
   * first shown: most players pick it, and the rest leave it for the system
   * agent to learn from. Picking it waits on this instead of starting again.
   */
  type Ahead = {
    readonly id: string;
    done: Promise<void>;
    progress?: WorldDownload;
  };
  let ahead: Ahead | undefined;
  /** Picks waiting on `ahead`, each stoppable without stopping the fetch. */
  const waitingOnAhead = new Set<AbortController>();

  /** Off when the installer was told not to (`install.json`), else on. */
  function fetchingAhead(): boolean {
    try {
      const choices = JSON.parse(
        readFileSync(path.join(appDir, "install.json"), "utf8"),
      ) as { fetchAhead?: unknown };
      return choices.fetchAhead !== false;
    } catch {
      return true;
    }
  }

  function fetchAhead(listed: readonly ListedWorld[]): void {
    if (ahead || !catalog.prefetch || existsSync(configFile)) return;
    if (!fetchingAhead()) return;
    const first = listed.find(
      (world) => !("error" in world) && !world.downloaded && !world.bundled,
    );
    if (!first) return;
    const running: Ahead = {
      id: first.id,
      done: Promise.resolve(),
    };
    running.done = catalog
      .prefetch(
        first.id,
        tracking((download) => {
          running.progress = download;
        }),
      )
      .catch((error: unknown) => {
        console.warn(
          `Couldn't fetch ${first.id} ahead: ${error instanceof Error ? error.message : String(error)}`,
        );
        // A later visit tries again.
        if (ahead === running) ahead = undefined;
      });
    ahead = running;
  }

  /** The file being sent, how much of it is here, and what came of it. */
  let sending:
    | {
        /** Which sending of a file it is, by the page that sends it. */
        readonly id: string;
        readonly bytes: number;
        readonly input: PassThrough;
        received: number;
        cover?: string;
        error?: unknown;
      }
    | undefined;
  /** Setup going on. Whatever would replace the world it's for waits for it. */
  let applying: Promise<unknown> | undefined;
  /** One part at a time, whoever sends them. */
  let taking: Promise<unknown> = Promise.resolve();

  /**
   * Takes the part of a world's file that starts at `from`, of `bytes` in all;
   * `from` 0 starts it over. In parts, since what is in front of Kazusa may let
   * no more through at once, and one cut short is sent again from where it
   * stopped: this answers how much is here. A newer `id` takes the place of the
   * one being sent, which is told so. `prepare(FILE_ID)` then waits for the
   * world in it.
   */
  function receive(
    id: string,
    from: number,
    bytes: number,
    part: AsyncIterable<Uint8Array>,
  ): Promise<{ readonly received: number }> {
    const taken = taking.then(async () => {
      if (from === 0) {
        await applying;
        await cancelDownload();
        startOpening(id, bytes);
      }
      const file = sending;
      if (!file) return { received: 0 };
      if (file.id !== id)
        throw new Error("Another file took its place.", {
          cause: { problem: "replaced" } satisfies FileProblem,
        });
      if (file.received === from)
        for await (const chunk of part) {
          if (file.input.destroyed) break;
          if (file.received + chunk.length > file.bytes) {
            await cancelDownload();
            sending = undefined;
            throw new Error("That file is longer than it should be.", {
              cause: { problem: "damaged" } satisfies FileProblem,
            });
          }
          file.received += chunk.length;
          if (file.input.write(chunk)) continue;
          await new Promise<void>((resolve) => {
            const go = () => {
              file.input.off("drain", go).off("close", go);
              resolve();
            };
            file.input.on("drain", go).on("close", go);
          });
        }
      if (file.received === file.bytes) file.input.end();
      if (file.error) throw failedOpening();
      return { received: file.received };
    });
    taking = taken.catch(() => {});
    return taken;
  }

  /** Why the file couldn't be opened, told once. */
  function failedOpening(): unknown {
    const error = sending?.error;
    sending = undefined;
    return error;
  }

  function startOpening(id: string, bytes: number): void {
    const controller = new AbortController();
    const file: NonNullable<typeof sending> = {
      id,
      bytes,
      input: new PassThrough(),
      received: 0,
    };
    const done = catalog.open!(
      file.input,
      bytes,
      tracking((download) => {
        if (sending === file) progress = download;
      }),
      controller.signal,
    )
      .then(({ cover }) => {
        file.cover = cover;
      })
      .finally(() => {
        if (sending === file) progress = undefined;
        if (active === opening) active = undefined;
      });
    const opening = { id: FILE_ID, controller, done };
    done.catch((error: unknown) => {
      file.error = error;
      file.input.destroy();
    });
    sending = file;
    active = opening;
  }

  async function cancelDownload(): Promise<void> {
    for (const wait of waitingOnAhead) wait.abort();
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
    // It failed before this asked: opening it says so once more.
    if (id === FILE_ID && sending?.error) throw failedOpening();
    if (ahead?.id === id) {
      // Already on its way: its progress is this download's. Stopping the wait
      // leaves the fetch running.
      const wait = new AbortController();
      const stop = () => wait.abort();
      signal?.addEventListener("abort", stop, { once: true });
      waitingOnAhead.add(wait);
      try {
        await Promise.race([
          ahead.done,
          new Promise((resolve) =>
            wait.signal.addEventListener("abort", resolve, { once: true }),
          ),
        ]);
      } finally {
        waitingOnAhead.delete(wait);
        signal?.removeEventListener("abort", stop);
      }
      wait.signal.throwIfAborted();
    }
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
    // A request cut off goes on downloading: a proxy in front (a tunnel, a
    // router) drops one after a minute or two, and the guide asks again, which
    // waits on this same download. Switching worlds cancels it.
    const listedAs = await current.done;
    const option = await worldOption(listedAs || id);
    const cover = id === FILE_ID && sending?.cover;
    return cover ? { ...option, cover } : option;
  }

  async function status(): Promise<SetupStatus> {
    const listed = await catalog.list();
    fetchAhead(listed);
    const worlds = (await Promise.all(listed.map(listedOption))).filter(
      (option) => option !== undefined,
    );
    return {
      configured: existsSync(configFile),
      // Starting from scratch reads best as the last choice.
      worlds: worlds.toSorted(
        (a, b) => Number(a.id === "starter") - Number(b.id === "starter"),
      ),
      // Once a world exists its Gateway owns the auth store; setup is over.
      ...(existsSync(configFile)
        ? { providers: [], savedKey: null, preset: null }
        : {
            providers: await offered(),
            savedKey: await savedKey(),
            preset: isClone(liveDir)
              ? null
              : process.env.KAZUSA_WORLD?.trim() || null,
          }),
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

  /** `game` is an opened file's settings: who is there, and who is played. */
  async function writeConfig(
    request: SetupRequest,
    game?: GameSettings,
  ): Promise<void> {
    const { kazusa: world } = await readWorld(liveDir);
    const base = await readBase();
    const agents = await directories(path.join(liveDir, "workspaces"));
    const entries: Record<string, unknown> = Object.fromEntries(
      agents.map((id) => [id, { workspace: `./workspaces/${id}` }]),
    );
    // The console: its entry is the include alone, and what it includes comes
    // with Kazusa, so it updates with it (`scripts/system-agent.mjs`).
    const included = path.join(liveDir, SYSTEM_AGENT_INCLUDE);
    await mkdir(path.dirname(included), { recursive: true });
    await writeFile(
      included,
      `${JSON.stringify(
        {
          workspace: CONSOLE_WORKSPACE,
          identity: { name: "Console" },
          cwd: liveDir,
          ...base.systemAgent,
        },
        null,
        2,
      )}\n`,
    );
    entries[CONSOLE_ID] = { $include: SYSTEM_AGENT_INCLUDE };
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
    // The world's system agent is always active, whatever was picked.
    const system =
      typeof world.systemAgent === "string" &&
      agents.includes(world.systemAgent)
        ? world.systemAgent
        : undefined;
    const chosen = game
      ? { ...game, clock: { speed: 0 } }
      : agents.length > 1
        ? {
            stage: {
              defaultOnstage: false,
              cast: [
                ...new Set([
                  ...request.cast,
                  ...(played ? [played] : []),
                  ...(system ? [system] : []),
                ]),
              ],
            },
            clock: {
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
          systemAgent: { agentId: CONSOLE_ID },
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
              // the template's config named. A game from a file has its own.
              ...(!game && (world.config.user || played)
                ? {
                    user: {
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

  /**
   * Sets the world up. One at a time: a page whose request was cut off asks
   * again while the first still goes on, and has only to wait for it.
   */
  function apply(request: SetupRequest): Promise<void> {
    const applied = Promise.resolve(applying).then(() => applyNow(request));
    const settled = applied
      .catch(() => {})
      .then(() => {
        if (applying === settled) applying = undefined;
      });
    applying = settled;
    return applied;
  }

  async function applyNow(request: SetupRequest): Promise<void> {
    if (existsSync(configFile)) return;
    // Another page's, still on its way in: not the one this page showed, and
    // the rest of it might be waiting for this to end.
    if (request.world === FILE_ID && active?.id === FILE_ID)
      throw new Error("Another file is being opened.");
    if (!(await catalog.list()).some(({ id }) => id === request.world))
      throw new Error(`Unknown world: ${request.world}`);
    if (
      request.key &&
      !(await offered()).some(({ id }) => id === request.key?.provider)
    )
      throw new Error(`Unknown provider: ${request.key.provider}`);
    await prepare(request.world);
    await saveKey(request.key);
    const fromFile = request.world === FILE_ID;
    const game = fromFile
      ? await catalog.place!(request.trusted ?? false)
      : undefined;
    // The world is set up once this exists. The system agent's skills come
    // with every start that follows (`scripts/system-agent.mjs`).
    await writeConfig(request, game);
    // Only its room on the disk is at stake.
    if (fromFile) await catalog.placed!().catch(() => {});
  }

  /** How far the picked world's download has got, while one runs. */
  function downloads(): { readonly progress: WorldDownload | null } {
    return {
      progress:
        progress ?? (waitingOnAhead.size ? ahead?.progress : undefined) ?? null,
    };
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
    const kept = path.join(aside, `world-${stamp}`);
    // A container's `world/` is a disk of its own, which can't be renamed
    // away: what is in it goes, part by part, and the folder stays. Its config
    // goes last: until then it is still the world to set aside (`outdated`),
    // so one that was cut short is finished by asking again. A part is copied
    // beside the archive and renamed in, so one already there is whole, and
    // what is left of it here is only what a stop kept from being removed.
    if ((await stat(liveDir)).dev !== (await stat(appDir)).dev) {
      await mkdir(kept, { recursive: true });
      const copying = path.join(aside, ".copying");
      const parts = await readdir(liveDir);
      const last = (part: string): number =>
        Number(part === ".git" || part === "openclaw.json");
      for (const part of parts.toSorted((a, b) => last(a) - last(b))) {
        const from = path.join(liveDir, part);
        const to = path.join(kept, part);
        if (!existsSync(to)) {
          await rm(copying, { recursive: true, force: true });
          await cp(from, copying, { recursive: true, verbatimSymlinks: true });
          await rename(copying, to);
        }
        await rm(from, { recursive: true, force: true });
      }
    } else {
      // On Windows, antivirus and the search indexer hold files for a moment.
      for (let wait = 100; ; wait *= 2) {
        try {
          await rename(liveDir, kept);
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? "";
          if (!["EPERM", "EACCES", "EBUSY"].includes(code) || wait > 6400)
            throw error;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      }
    }
    for (const cache of ["worlds", ".worlds-before-repositories"])
      await rm(path.join(appDir, cache), { recursive: true, force: true });
  }

  return {
    /** Cheap: no catalog, subprocess or network, unlike `status()`. */
    configured: () => existsSync(configFile),
    /**
     * A key given before the guide runs, such as a container's environment
     * (`scripts/provider-key.mjs`): saved as the guide's key step saves it, so
     * the guide skips that step. Nothing once a world is set up or a key is
     * saved.
     */
    presetKey: async (key: NonNullable<SetupRequest["key"]>) => {
      if (existsSync(configFile)) return;
      if (!(await offered()).some(({ id }) => id === key.provider))
        throw new Error(`Unknown provider: ${key.provider}`);
      await saveKey(key);
    },
    outdated,
    startOver,
    status,
    prepare: async (id: string, signal?: AbortSignal): Promise<WorldOption> => {
      if (applying) {
        await applying;
        signal?.throwIfAborted();
      }
      return prepare(id, signal);
    },
    receive,
    cancelDownload,
    apply,
    downloads,
    avatar: (id: string) => findAvatar(path.join(liveDir, "workspaces"), id),
    files: { config: configFile, env: envFile },
  };
}

// Untraced: Turbopack would otherwise watch everything under the live world,
// whose state the Gateway writes all the time, and reload every open page.
// One per process: Next loads this module apart for the page and for each
// route, and a pick has to see the fetch ahead the page started, or both
// download the world.
const SETUP = Symbol.for("kazusa.setup");
export const setup: Setup = ((globalThis as { [SETUP]?: Setup })[SETUP] ??=
  createSetup(
    process.env.KAZUSA_APP_DIR
      ? path.resolve(/* turbopackIgnore: true */ process.env.KAZUSA_APP_DIR)
      : path.resolve(/* turbopackIgnore: true */ process.cwd(), "../kazusa"),
  ));

/** The template's `config.user`, less any character it would start as. */
function withoutDefaultCharacter(user: unknown): Record<string, unknown> {
  if (!user || typeof user !== "object") return {};
  const { defaultCharacter: _set, ...rest } = user as Record<string, unknown>;
  return rest;
}
