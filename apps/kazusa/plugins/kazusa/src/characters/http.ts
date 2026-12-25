import { isUser } from "../identity.ts";
import type { Play } from "../stage/register.ts";
import { currentConfig } from "../current-config.ts";
import { listAgentIds } from "openclaw/plugin-sdk/agent-scope-runtime";
import { resolveConfigPath } from "openclaw/plugin-sdk/state-paths";
import {
  KeyedAsyncQueue,
  type OpenClawConfig,
  type OpenClawPluginApi,
} from "openclaw/plugin-sdk/core";
import {
  type CharacterDetail,
  type CharacterDetailResponse,
  type CharacterStatus,
  type CharacterSummary,
  type CharactersResponse,
  CharacterCreatePayloadSchema,
  CharacterDeletePayloadSchema,
  CharacterRestorePayloadSchema,
  type DeletedCharactersResponse,
  type CharacterCreateResponse,
  type WikiEditResult,
  PlayPayloadSchema,
  ReleasePayloadSchema,
  type PlayResponse,
  StagePayloadSchema,
  type StageResponse,
} from "@kazusa/client";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { Perception } from "../perception/perception.ts";
import type { TaskStore } from "../taskman/types.ts";
import type { Messaging } from "../messaging/messaging.ts";
import type { KazusaRealtimeBroadcaster } from "../realtime.ts";
import type { TaskmanService } from "../taskman/register.ts";
import { readCharacterCard, worldWikiDir } from "./card.ts";
import { castOf, createConsole } from "../console.ts";
import { characterFile } from "../wiki-layout.ts";
import { localAvatarUrl, registerAvatarHttp } from "./avatar.ts";
import { defaultPortraitUrl } from "../scene/portraits.ts";
import type { Stage } from "../stage/stage.ts";
import {
  createRouteRegistrar,
  readJsonBody,
  sendJson,
  type RouteRegistrar,
} from "../http/helpers.ts";
import type { Players } from "../player.ts";
import type { Absence } from "../stage/absence.ts";
import type { MemoryService, RemovedPage } from "../memory/register.ts";
import {
  bringBack,
  deletedFolder,
  type DeletedCharacter,
  dropRecord,
  isSetAside,
  listDeleted,
  readDeleted,
  readRecord,
  setAside,
  withGroups,
  workspacesDir,
  writeRecord,
} from "./deleted.ts";

/**
 * What the roster shows of a character, from their World Wiki page: its name,
 * aliases and summary, the groups they are in, and its opening paragraph; their
 * face is the avatar picture in their workspace.
 */
/** The cast in `openclaw.json` as written, and the whole file around it. */
function readCast() {
  const file = resolveConfigPath(process.env);
  const config = JSON.parse(readFileSync(file, "utf8")) as {
    agents?: { entries?: Record<string, Record<string, unknown>> };
  };
  const entries = ((config.agents ??= {}).entries ??= {});
  return { file, config, entries };
}

/**
 * Changes the cast the way the system agent does: OpenClaw's own writer refuses
 * `agents` while an entry holds an `$include` (the system agent's does), and
 * the Gateway reloads the file itself.
 */
function editCast(
  change: (entries: Record<string, Record<string, unknown>>) => void,
): void {
  const { file, config, entries } = readCast();
  change(entries);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * Waits for the Gateway to reload the cast written by `editCast`, so an answer
 * means the change is in: the roster read right after shows it. Gives up after
 * `ms` (the file is written either way; the reload lands later).
 */
async function castReloaded(
  getConfig: () => Parameters<typeof listAgentIds>[0],
  done: (ids: readonly string[]) => boolean,
  ms = 20_000,
): Promise<void> {
  const until = Date.now() + ms;
  while (!done(listAgentIds(getConfig())) && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 200));
}

/** One queue for the process: the plugin can be registered more than once. */
const CAST_CHANGES = Symbol.for("kazusa.cast-changes");

/**
 * Runs steps that each say how to take themselves back (`undo`). When one
 * fails, the ones before it are taken back, the last first, as far as they can
 * be: past one that can't, going on would undo what the rest still needs.
 */
async function allOrNothing(
  steps: (undo: (step: () => void | Promise<void>) => void) => Promise<void>,
): Promise<void> {
  const done: (() => void | Promise<void>)[] = [];
  try {
    await steps((step) => void done.push(step));
  } catch (error) {
    try {
      for (const step of done.reverse()) await step();
    } catch {
      // The first failure is the one to tell.
    }
    throw error;
  }
}

/** Every page id in the World Wiki, any folder. */
function wikiPageIds(wikiDir: string): Set<string> {
  const ids = new Set<string>();
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name.endsWith(".md")) ids.add(entry.name.slice(0, -3));
  };
  walk(wikiDir);
  return ids;
}

export async function loadCharacterData(
  api: OpenClawPluginApi,
  agentId: string,
  config: OpenClawConfig = api.config,
): Promise<{
  name: string;
  avatarUrl?: string;
  portraitUrl?: string;
  summary?: string;
  groups: string[];
  aliases: string[];
  lead: string;
}> {
  const card = readCharacterCard(worldWikiDir(api), agentId)?.page;
  const configured = api.runtime.agent
    .resolveAgentIdentity(config, agentId)
    ?.name?.trim();
  const avatarUrl = await localAvatarUrl(api, agentId, config);
  const portraitUrl = defaultPortraitUrl(
    agentId,
    api.runtime.agent.resolveAgentWorkspaceDir(config, agentId),
  );
  return {
    name: configured || card?.name || agentId,
    ...(avatarUrl === undefined ? {} : { avatarUrl }),
    ...(portraitUrl === undefined ? {} : { portraitUrl }),
    ...(card?.summary ? { summary: card.summary } : {}),
    // Only groups they're in; one that has merely heard of them isn't.
    groups: [
      ...(card?.in ?? []),
      ...(card?.legacyGroups ?? []).filter(({ level }) => level !== "heard of"),
    ].map(({ ref }) => ref),
    aliases: [...(card?.aliases ?? [])],
    lead: card?.lead ?? "",
  };
}

export async function resolveCharacterStatus(
  agentId: string,
  deps: {
    readonly taskStore: TaskStore;
    readonly perception: Perception;
    readonly messaging: Messaging;
    readonly stage: Pick<Stage, "isOnstage" | "lookup">;
  },
): Promise<CharacterStatus> {
  const [task, brainState, onstage, stageRecord] = await Promise.all([
    deps.taskStore.lookup(agentId),
    deps.perception.getBrainState(agentId),
    deps.stage.isOnstage(agentId),
    deps.stage.lookup(agentId),
  ]);
  const composingIn = deps.messaging.getComposingChats(agentId);
  const playedBy = stageRecord?.playedBy;

  return {
    // A person playing them does what they do, with no activity of record.
    task:
      task && !playedBy
        ? {
            id: task.id,
            type: task.type,
            description: task.description,
            startedAt: new Date(task.startedAt).getTime(),
            endAt: new Date(task.endAt).getTime(),
          }
        : undefined,
    brain: brainState.brain,
    composingIn,
    queued: brainState.queued,
    onstage,
    ...(!onstage && stageRecord ? { offstageSince: stageRecord.since } : {}),
    ...(playedBy ? { playedBy } : {}),
    ...(brainState.failure
      ? {
          failure: {
            error: brainState.failure.error,
            at: brainState.failure.at,
            ...(brainState.failure.reason
              ? { reason: brainState.failure.reason }
              : {}),
            ...(brainState.failure.provider
              ? { provider: brainState.failure.provider }
              : {}),
          },
        }
      : {}),
  };
}

export function registerCharactersHttp(
  api: OpenClawPluginApi,
  deps: {
    readonly taskman: TaskmanService;
    readonly perception: Perception;
    readonly messaging: Messaging;
    readonly broadcaster: KazusaRealtimeBroadcaster;
    readonly stage: Pick<Stage, "isOnstage" | "lookup">;
    /** Sends a character off or brings them back, with every effect. */
    readonly setOnstage: (
      id: string,
      onstage: boolean,
      together: readonly string[],
    ) => Promise<void>;
    /** Stops the turn they are in, if any. */
    readonly stopTurn: (id: string) => void;
    readonly removePage: MemoryService["removePage"];
    readonly restorePage: MemoryService["restorePage"];
    /** Everyone who plays, and the character each does. */
    readonly players: Players;
    /** Plays a character, or nobody (`undefined`), with every effect. */
    readonly play: Play;
    /** Someone invited has no page open yet, or none that was seen. */
    readonly absence: Pick<Absence, "expect">;
  },
): void {
  const getConfig = () => currentConfig(api);
  const { players } = deps;
  const systemConsole = createConsole(api);
  const route = createRouteRegistrar(api);
  registerAvatarHttp(api, route);
  const statusDeps = {
    taskStore: deps.taskman.store,
    perception: deps.perception,
    messaging: deps.messaging,
    stage: deps.stage,
  };

  const broadcastStatus = async (agentId: string): Promise<void> => {
    try {
      const status = await resolveCharacterStatus(agentId, statusDeps);
      deps.broadcaster.broadcast({
        type: "status",
        characterId: agentId,
        status,
      });
    } catch {
      // Broadcast error must not crash background tasks
    }
  };

  // Wire automatic status pushes when brain or task state changes
  deps.perception.onBrainStateChange((agentId) => {
    void broadcastStatus(agentId);
  });
  deps.taskman.onTaskChange((agentId) => {
    void broadcastStatus(agentId);
  });
  deps.messaging.onEvent((event) => {
    // Whom a person writes to is theirs to know.
    if (event.type === "typing" && !isUser(event.typing.senderId)) {
      void broadcastStatus(event.typing.senderId);
    }
  });

  route("characters", "GET", async (_req, res) => {
    const config = getConfig();
    const agentIds = castOf(config);
    const characters: CharacterSummary[] = await Promise.all(
      agentIds.map(async (id) => {
        const data = await loadCharacterData(api, id, config);
        const status = await resolveCharacterStatus(id, statusDeps);
        return {
          id,
          name: data.name,
          kind: "agent",
          avatarUrl: data.avatarUrl,
          portraitUrl: data.portraitUrl,
          ...(data.summary ? { summary: data.summary } : {}),
          groups: data.groups,
          aliases: data.aliases,
          status,
        };
      }),
    );

    sendJson(res, 200, { characters } satisfies CharactersResponse);
  });

  route("character/stage", "POST", async (req, res) => {
    const { ids, onstage } = StagePayloadSchema.parse(await readJsonBody(req));
    const roster = new Set(castOf(getConfig()));
    const unknown = ids.filter((id) => !roster.has(id));
    if (unknown.length) {
      sendJson(res, 404, {
        error: `Character not found: ${unknown.join(", ")}`,
      });
      return;
    }
    // One at a time: each change moves people and conversations others see.
    // Someone being played stays on while a group goes off around them.
    const asked = [...new Set(ids)];
    const played = onstage
      ? new Set<string>()
      : new Set(
          (
            await Promise.all(
              asked.map(async (id) =>
                (await statusDeps.stage.lookup(id))?.playedBy ? id : null,
              ),
            )
          ).filter((id) => id !== null),
        );
    const group = asked.filter((id) => !played.has(id));
    const statuses: Record<string, CharacterStatus> = {};
    for (const id of group) {
      await deps.setOnstage(id, onstage, group);
      const status = await resolveCharacterStatus(id, statusDeps);
      deps.broadcaster.broadcast({ type: "status", characterId: id, status });
      statuses[id] = status;
    }
    sendJson(res, 200, { statuses } satisfies StageResponse);
  });

  // One at a time: each reads the cast and the wiki, then changes both.
  // Who is played too: nobody can start playing someone being deleted.
  const scope = globalThis as { [CAST_CHANGES]?: KeyedAsyncQueue };
  const changes = (scope[CAST_CHANGES] ??= new KeyedAsyncQueue());

  // Who the person plays: a character of the cast, or nobody (watching). The
  // character they leave goes back to their own model first.
  route("player", "POST", async (req, res, viewer) => {
    const { characterId } = PlayPayloadSchema.parse(await readJsonBody(req));
    await changes.enqueue("cast", async () => {
      const config = getConfig();
      if (characterId !== null) {
        if (!castOf(config).includes(characterId)) {
          sendJson(res, 404, { error: `Character not found: ${characterId}` });
          return;
        }
        // The console wears them: one person can't be both.
        if (characterId === systemConsole.face()) {
          sendJson(res, 400, {
            error:
              viewer.role === "owner"
                ? "They're the console operator. Pick someone else for that first."
                : "They're the world's console operator, so nobody can play them.",
          });
          return;
        }
      }
      const player = players.of(viewer);
      const before = await player.playing();
      await deps.play(player.person, characterId ?? undefined);
      if (viewer.role === "collaborator" && characterId !== null)
        deps.absence.expect(player.person.id);
      const after = await player.playing();
      for (const id of new Set([before?.id, after?.id]))
        if (id) await broadcastStatus(id);
      sendJson(res, 200, { player: after ?? null } satisfies PlayResponse);
    });
  });

  // The owner ends someone's play: the character goes back to their own model.
  route("player/release", "POST", async (req, res) => {
    const { characterId } = ReleasePayloadSchema.parse(await readJsonBody(req));
    const played = (await players.all()).find(
      ({ character }) => character === characterId,
    );
    if (played) {
      // They may switch first: whoever they play by then stays theirs.
      await deps.play(played.person, undefined, (id) => id === characterId);
      await broadcastStatus(characterId);
    }
    sendJson(res, 200, { ok: true });
  });

  const changing = (handle: Parameters<RouteRegistrar>[2]) =>
    ((req, res, viewer) =>
      changes.enqueue("cast", () => handle(req, res, viewer))) as typeof handle;

  /**
   * How `openclaw.json` lists someone: with the rest of the cast's tools, and
   * for someone deleted, their own model and without what they were denied.
   */
  const castEntry = (
    id: string,
    config: OpenClawConfig,
    was?: DeletedCharacter,
  ) => {
    const [like] = castOf(config);
    const tools = like ? config.agents?.entries?.[like]?.tools : undefined;
    const deny = [...new Set([...(tools?.deny ?? []), ...(was?.deny ?? [])])];
    return {
      workspace: `./workspaces/${id}`,
      ...(was?.model === undefined ? {} : { model: was.model }),
      ...(tools || deny.length
        ? { tools: { ...structuredClone(tools), ...(deny.length && { deny }) } }
        : {}),
    };
  };

  const workspaceOf = (id: string) =>
    api.runtime.agent.resolveAgentWorkspaceDir(getConfig(), id);
  const wikiOf = (id: string) => path.join(workspaceOf(id), "wiki");

  // A stop between the cast and the groups: whoever is in the cast with a
  // record is back in it, or never left, and only their groups are missing.
  api.on("gateway_start", () =>
    changes
      .enqueue("cast", async () => {
        for (const id of castOf(getConfig())) {
          const record = readRecord(workspaceOf(id), id);
          if (!record) continue;
          await deps.messaging.rejoinGroups(id, record.groups);
          dropRecord(workspaceOf(id));
        }
      })
      .catch((error: unknown) => {
        api.logger.warn(`Groups after a stopped restore: ${String(error)}`);
      }),
  );

  route(
    "character/create",
    "POST",
    changing(async (req, res) => {
      const { id, name } = CharacterCreatePayloadSchema.parse(
        await readJsonBody(req),
      );
      const config = getConfig();
      const cast = listAgentIds(config);
      const wikiDir = worldWikiDir(api);
      const workspaces = workspacesDir();
      const workspace = path.join(workspaces, id);
      // Their chats, and what others remember of them, are kept by id.
      const deleted = cast.includes(id)
        ? undefined
        : readDeleted(workspaces, id);
      if (deleted) {
        sendJson(res, 409, {
          error: `The ID ${id} belongs to ${deleted.name}, who was deleted. Restore them, or choose another ID.`,
        });
        return;
      }
      if (isSetAside(workspaces, id)) {
        sendJson(res, 409, {
          error: `The ID ${id} belongs to someone who was deleted, and the record of them can't be read. Choose another ID.`,
        });
        return;
      }
      // Characters, places and concepts share one namespace of ids.
      if (
        cast.includes(id) ||
        wikiPageIds(wikiDir).has(id) ||
        existsSync(workspace)
      ) {
        sendJson(res, 409, {
          error: `There is already a page or character called ${id}.`,
        });
        return;
      }
      const page = characterFile(wikiDir, id);
      mkdirSync(path.dirname(page), { recursive: true });
      writeFileSync(
        page,
        `---\nname: ${JSON.stringify(name)}\n---\n\n# ${name}\n`,
        { flag: "wx" },
      );
      mkdirSync(path.join(workspace, "wiki"), { recursive: true });
      writeFileSync(path.join(workspace, "MEMORY.md"), `# ${name}\n`, {
        flag: "wx",
      });
      try {
        // Offstage until someone brings them on: a new character costs nothing
        // yet.
        await deps.setOnstage(id, false, [id]);
        // Someone deleted may have had the id, and been erased by hand since.
        await deps.messaging.rejoinGroups(id, []);
        editCast((entries) => {
          entries[id] = castEntry(id, config);
        });
      } catch (error) {
        // Nothing half made: the page and workspace go again.
        rmSync(page, { force: true });
        rmSync(workspace, { recursive: true, force: true });
        throw error;
      }
      await castReloaded(getConfig, (ids) => ids.includes(id));
      sendJson(res, 200, { id } satisfies CharacterCreateResponse);
    }),
  );

  route(
    "character/delete",
    "POST",
    changing(async (req, res) => {
      const { id } = CharacterDeletePayloadSchema.parse(
        await readJsonBody(req),
      );
      const config = getConfig();
      if (!castOf(config).includes(id)) {
        sendJson(res, 404, { error: `Character not found: ${id}` });
        return;
      }
      if (id === systemConsole.face()) {
        sendJson(res, 400, {
          error:
            "They're the console operator. Pick someone else for that first.",
        });
        return;
      }
      if ((await deps.stage.lookup(id))?.playedBy) {
        sendJson(res, 400, {
          error: "They're being played. Whoever plays them has to stop first.",
        });
        return;
      }
      const workspace = workspaceOf(id);
      if (lstatSync(workspace, { throwIfNoEntry: false })?.isSymbolicLink()) {
        sendJson(res, 400, {
          error: `${workspace} is a link, which can't be put away and restored. Put the folder itself there first.`,
        });
        return;
      }
      // Stopped first: nothing they were doing goes on half done, or writes to
      // their workspace once it's gone.
      await deps.setOnstage(id, false, [id]);
      deps.stopTurn(id);
      const { name } = await loadCharacterData(api, id, config);
      const entry = readCast().entries[id];
      if (!entry) throw new Error(`Character not found: ${id}`);
      const workspaces = workspacesDir();
      const text = readCharacterCard(worldWikiDir(api), id)?.text;
      const file = path.relative(
        process.cwd(),
        characterFile(worldWikiDir(api), id),
      );
      let record: DeletedCharacter = {
        id,
        name,
        at: Date.now(),
        model: config.agents?.entries?.[id]?.model,
        deny: config.agents?.entries?.[id]?.tools?.deny ?? [],
        // Any a delete or a restore cut short left them out of.
        groups: readRecord(workspace, id)?.groups ?? [],
        ...(text === undefined
          ? {}
          : { page: { path: file, text, edits: [] } }),
      };
      let page: RemovedPage | undefined;
      await allOrNothing(async (undo) => {
        undo(() => dropRecord(workspace));
        undo(() => deps.messaging.rejoinGroups(id, record.groups));
        await deps.messaging.leaveGroups(id, (groups) => {
          record = withGroups(record, groups);
          writeRecord(workspace, record);
        });
        // All at once from here: nothing else runs in between.
        editCast((entries) => {
          delete entries[id];
        });
        undo(() =>
          editCast((entries) => {
            entries[id] = entry;
          }),
        );
        page = deps.removePage(id, (removed) =>
          writeRecord(workspace, { ...record, page: removed }),
        );
        const removed = page;
        if (removed) undo(() => void deps.restorePage(removed));
        setAside(workspaces, id, workspace);
      });
      await castReloaded(getConfig, (ids) => !ids.includes(id));
      sendJson(res, 200, {
        id,
        changed: page?.edits.map((edit) => edit.path) ?? [],
        relocated: [],
      } satisfies WikiEditResult);
    }),
  );

  route(
    "character/restore",
    "POST",
    changing(async (req, res) => {
      const { id } = CharacterRestorePayloadSchema.parse(
        await readJsonBody(req),
      );
      const config = getConfig();
      const workspaces = workspacesDir();
      const cast = listAgentIds(config);
      const record = readDeleted(workspaces, id);
      if (!record) {
        sendJson(res, 404, { error: `No deleted character: ${id}` });
        return;
      }
      const { page } = record;
      const wikiDir = worldWikiDir(api);
      // Back already, when a restore was cut short.
      const written =
        page && readCharacterCard(wikiDir, id)?.text === page.text;
      const ids = [...wikiPageIds(wikiDir)].map((one) => one.toLowerCase());
      if (cast.includes(id) || (!written && ids.includes(id.toLowerCase()))) {
        sendJson(res, 409, {
          error: `There is already a page or character called ${id}.`,
        });
        return;
      }
      // The record is a file anyone could have written: only a page of the
      // World Wiki goes back, and links in the wikis they are taken out of.
      const within = (file: string, dirs: readonly string[]) =>
        dirs.some((dir) =>
          path.resolve(file).startsWith(path.resolve(dir) + path.sep),
        ) && file.endsWith(".md");
      if (
        page &&
        (!within(page.path, [wikiDir]) ||
          path.basename(page.path) !== `${id}.md`)
      ) {
        sendJson(res, 400, {
          error: `What was kept of ${id} isn't a page of this world's wiki.`,
        });
        return;
      }
      const wikis = [wikiDir, workspaces, ...cast.map(wikiOf)];
      const { groups } = record;
      let kept = record;
      // Brought on while they were being deleted, they would come back active.
      await deps.setOnstage(id, false, [id]);
      await allOrNothing(async (undo) => {
        const workspace = bringBack(workspaces, id);
        undo(() => setAside(workspaces, id, workspace));
        if (page) {
          const takeOut = deps.restorePage({
            ...page,
            edits: page.edits.filter((edit) => within(edit.path, wikis)),
          });
          undo(() =>
            // With whatever was written on it meanwhile.
            takeOut((text) => {
              kept = { ...kept, page: { ...page, text } };
              writeRecord(workspace, kept);
            }),
          );
        }
        editCast((entries) => {
          entries[id] = castEntry(id, config, record);
        });
        undo(async () => {
          editCast((entries) => {
            delete entries[id];
          });
          await castReloaded(getConfig, (now) => !now.includes(id));
        });
        await castReloaded(getConfig, (now) => now.includes(id));
        undo(() =>
          deps.messaging.leaveGroups(id, (joined) => {
            kept = withGroups(kept, joined);
            writeRecord(workspace, kept);
          }),
        );
        await deps.messaging.rejoinGroups(id, groups);
        dropRecord(workspace);
      });
      sendJson(res, 200, { id } satisfies CharacterCreateResponse);
    }),
  );

  route("characters/deleted", "GET", async (_req, res) => {
    const config = getConfig();
    const workspaces = workspacesDir();
    const characters = await Promise.all(
      listDeleted(workspaces, listAgentIds(config)).map(
        async ({ id, name, at }) => {
          const avatarUrl = await localAvatarUrl(
            api,
            id,
            config,
            deletedFolder(workspaces, id),
          );
          return { id, name, at, ...(avatarUrl ? { avatarUrl } : {}) };
        },
      ),
    );
    sendJson(res, 200, { characters } satisfies DeletedCharactersResponse);
  });

  route("character", "GET", async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const id = url.searchParams.get("id");
    if (!id) {
      sendJson(res, 400, { error: "Missing required id query parameter." });
      return;
    }

    const config = getConfig();
    const agentIds = new Set(castOf(config));
    if (!agentIds.has(id)) {
      sendJson(res, 404, { error: `Character not found: ${id}` });
      return;
    }

    const data = await loadCharacterData(api, id, config);
    const status = await resolveCharacterStatus(id, statusDeps);
    const character: CharacterDetail = {
      id,
      name: data.name,
      kind: "agent",
      avatarUrl: data.avatarUrl,
      portraitUrl: data.portraitUrl,
      ...(data.summary ? { summary: data.summary } : {}),
      groups: data.groups,
      aliases: data.aliases,
      status,
      bodyMarkdown: data.lead,
    };

    sendJson(res, 200, { character } satisfies CharacterDetailResponse);
  });
}
