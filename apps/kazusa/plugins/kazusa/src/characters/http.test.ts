import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { loadCharacterData, registerCharactersHttp } from "./http.ts";
import { KazusaRealtimeBroadcaster } from "../realtime.ts";
import { fakePlayer } from "../player-fake.ts";
import type { MemoryService, RemovedPage } from "../memory/register.ts";

const watching = fakePlayer();
import {
  CharactersResponseSchema,
  CharacterDetailResponseSchema,
} from "@kazusa/client";

describe("loadCharacterData", () => {
  it("gives the default portrait's URL beside the avatar, when there is one", async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), "kazusa-character-"));
    const api = {
      config: {},
      runtime: {
        agent: {
          resolveAgentIdentity: vi.fn(() => undefined),
          resolveAgentWorkspaceDir: vi.fn(() => workspace),
        },
      },
    } as unknown as OpenClawPluginApi;
    expect(await loadCharacterData(api, "aris")).not.toHaveProperty(
      "portraitUrl",
    );
    await mkdir(path.join(workspace, "portraits"));
    for (const file of ["angry.webp", "neutral.webp"])
      await writeFile(path.join(workspace, "portraits", file), file);
    expect((await loadCharacterData(api, "aris")).portraitUrl).toMatch(
      /^\/kazusa\/portrait\?id=aris&name=neutral&v=\w+$/,
    );
  });
});

describe("registerCharactersHttp", () => {
  it("registers GET /kazusa/characters and GET /kazusa/character routes", async () => {
    const routes: Record<
      string,
      (req: unknown, res: unknown) => Promise<boolean>
    > = {};
    const api = {
      config: {
        gateway: { auth: { token: "test-service-token" } },
        agents: {
          defaults: { systemAgent: { agentId: "kazusa" } },
          entries: { kazusa: { workspace: "./workspaces/kazusa" } },
        },
      },
      pluginConfig: {
        user: { id: "user:sensei", name: "Sensei" },
      },
      runtime: {
        agent: {
          resolveAgentIdentity: vi.fn(() => ({ name: "Kazusa" })),
          resolveAgentWorkspaceDir: vi.fn(() => "/tmp/workspace-kazusa"),
        },
      },
      registerHttpRoute: vi.fn((opts) => {
        routes[opts.path] = opts.handler;
      }),
      on: vi.fn(),
    } as unknown as OpenClawPluginApi;
    Object.assign(api, {
      runtime: { ...api.runtime, config: { current: () => api.config } },
    });

    const taskman = {
      store: { lookup: vi.fn(async () => undefined) },
      onTaskChange: vi.fn(() => () => {}),
    };
    const perception = {
      getBrainState: vi.fn(async () => ({ brain: "idle" as const, queued: 0 })),
      onBrainStateChange: vi.fn(() => () => {}),
    };
    const messaging = {
      getComposingChats: vi.fn(() => []),
      onEvent: vi.fn((_heard: (event: unknown) => void) => () => {}),
    };
    const broadcaster = new KazusaRealtimeBroadcaster();

    let current = api.config;
    Object.assign(api.runtime, { config: { current: () => current } });
    registerCharactersHttp(api, {
      taskman: taskman as never,
      perception: perception as never,
      messaging: messaging as never,
      broadcaster,
      stage: {
        isOnstage: vi.fn(async () => true),
        lookup: vi.fn(async () => undefined),
      },
      setOnstage: vi.fn(async () => {}),
      stopTurn: vi.fn(),
      removePage: vi.fn(() => undefined),
      restorePage: vi.fn(),
      players: watching,
      absence: { expect: vi.fn() },
      play: vi.fn(async () => {}),
    });

    // A character writing shows in their status; a person writing doesn't.
    const broadcast = vi.spyOn(broadcaster, "broadcast");
    const [heard] = messaging.onEvent.mock.calls[0];
    for (const senderId of ["user:sensei", "kazusa"])
      heard({ type: "typing", typing: { senderId } });
    await vi.waitFor(() => expect(broadcast).toHaveBeenCalled());
    expect(broadcast.mock.calls.map(([event]) => event)).toMatchObject([
      { type: "status", characterId: "kazusa" },
    ]);

    expect(api.registerHttpRoute).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/kazusa/characters", match: "exact" }),
    );
    expect(api.registerHttpRoute).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/kazusa/character", match: "exact" }),
    );

    // Test GET /kazusa/characters
    let charactersStatus = 0;
    let charactersJson: string | undefined;
    const charactersRes = {
      writeHead: (s: number) => {
        charactersStatus = s;
      },
      setHeader: vi.fn(),
      end: (data?: string) => {
        charactersJson = data;
      },
    };

    await routes["/kazusa/characters"]?.(
      {
        method: "GET",
        headers: { authorization: "Bearer test-service-token" },
        url: "/kazusa/characters",
      },
      charactersRes,
    );
    expect(charactersStatus).toBe(200);
    const parsed = JSON.parse(charactersJson ?? "{}");
    // The system agent is the console: nobody in the world.
    expect(CharactersResponseSchema.parse(parsed).characters).toEqual([]);
    // The person at the keyboard is nobody in the world: not on the roster.
    expect(
      parsed.characters.some((c: { id: string }) => c.id.startsWith("user:")),
    ).toBe(false);

    // Native roster updates replace the runtime snapshot; the registered API
    // object still carries its original configuration.
    const updated = {
      agents: {
        defaults: { systemAgent: { agentId: "console" } },
        entries: {
          arona: { workspace: "/tmp/new-arona-workspace" },
          console: {},
        },
      },
    };
    current = updated;
    await routes["/kazusa/characters"]?.(
      {
        method: "GET",
        headers: { authorization: "Bearer test-service-token" },
        url: "/kazusa/characters",
      },
      charactersRes,
    );
    expect(
      JSON.parse(charactersJson ?? "{}").characters.map(
        (c: { id: string }) => c.id,
      ),
    ).toEqual(["arona"]);
    await routes["/kazusa/character"]?.(
      {
        method: "GET",
        headers: { authorization: "Bearer test-service-token" },
        url: "/kazusa/character?id=arona",
      },
      charactersRes,
    );
    expect(charactersStatus).toBe(200);
    expect(
      CharacterDetailResponseSchema.parse(JSON.parse(charactersJson ?? "{}"))
        .character.id,
    ).toBe("arona");
    expect(api.runtime.agent.resolveAgentWorkspaceDir).toHaveBeenCalledWith(
      updated,
      "arona",
    );
    current = { agents: { entries: updated.agents.entries } };
    await routes["/kazusa/characters"]?.(
      {
        method: "GET",
        headers: { authorization: "Bearer test-service-token" },
        url: "/kazusa/characters",
      },
      charactersRes,
    );
    expect(
      CharactersResponseSchema.parse(
        JSON.parse(charactersJson ?? "{}"),
      ).characters.map(({ id }) => id),
    ).toContain("arona");
    await routes["/kazusa/character"]?.(
      {
        method: "GET",
        headers: { authorization: "Bearer test-service-token" },
        url: "/kazusa/character?id=kazusa",
      },
      charactersRes,
    );
    expect(charactersStatus).toBe(404);
  });

  it("won't play or delete the character the console wears", async () => {
    const world = await mkdtemp(path.join(tmpdir(), "kazusa-face-"));
    await writeFile(
      path.join(world, "package.json"),
      JSON.stringify({ name: "w", kazusa: { systemAgent: "arona" } }),
    );
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(world);
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<boolean>
    >();
    const api = {
      config: {
        gateway: { auth: { token: "test-service-token" } },
        agents: {
          defaults: { systemAgent: { agentId: "console" } },
          entries: { console: {}, arona: {}, airi: {} },
        },
      },
      pluginConfig: {},
      registerHttpRoute: vi.fn((opts) => routes.set(opts.path, opts.handler)),
      on: vi.fn(),
    } as unknown as OpenClawPluginApi;
    Object.assign(api, {
      runtime: { ...api.runtime, config: { current: () => api.config } },
    });
    const play = vi.fn(async () => {});
    const setOnstage = vi.fn(async () => {});
    registerCharactersHttp(api, {
      taskman: {
        store: { lookup: vi.fn(async () => undefined) },
        onTaskChange: vi.fn(() => () => {}),
      } as never,
      perception: {
        getBrainState: vi.fn(async () => ({ brain: "idle", queued: 0 })),
        onBrainStateChange: vi.fn(() => () => {}),
      } as never,
      messaging: {
        getComposingChats: vi.fn(() => []),
        onEvent: vi.fn(() => () => {}),
      } as never,
      broadcaster: new KazusaRealtimeBroadcaster(),
      stage: {
        isOnstage: async () => true,
        lookup: async () => undefined,
      },
      setOnstage,
      stopTurn: vi.fn(),
      removePage: vi.fn(() => undefined),
      restorePage: vi.fn(),
      players: watching,
      absence: { expect: vi.fn() },
      play,
    });
    const post = async (
      characterId: string,
      route = "/kazusa/player",
      body: object = { characterId },
    ) => {
      const req = Object.assign(
        Readable.from([Buffer.from(JSON.stringify(body))]),
        {
          method: "POST",
          url: route,
          headers: { authorization: "Bearer test-service-token" },
          socket: new Socket(),
        },
      );
      const res = {
        statusCode: 0,
        writeHead(status: number) {
          this.statusCode = status;
        },
        setHeader: vi.fn(),
        end() {},
      };
      await routes.get(route)!(
        req as unknown as IncomingMessage,
        res as unknown as ServerResponse,
      );
      return res.statusCode;
    };
    try {
      expect(
        await post("arona", "/kazusa/character/delete", { id: "arona" }),
      ).toBe(400);
      expect(setOnstage).not.toHaveBeenCalled();
      expect(await post("arona")).toBe(400);
      expect(await post("console")).toBe(404);
      expect(play).not.toHaveBeenCalled();
      expect(await post("airi")).toBe(200);
      expect(play).toHaveBeenCalledWith(
        { id: "user:sensei", name: "Sensei" },
        "airi",
      );
    } finally {
      cwd.mockRestore();
    }
  });

  it("sends a character offstage through POST /kazusa/character/stage", async () => {
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<boolean>
    >();
    const api = {
      config: {
        gateway: { auth: { token: "test-service-token" } },
        agents: { entries: { kazusa: {}, airi: {} } },
      },
      pluginConfig: {},
      registerHttpRoute: vi.fn((opts) => routes.set(opts.path, opts.handler)),
      on: vi.fn(),
    } as unknown as OpenClawPluginApi;
    Object.assign(api, {
      runtime: { ...api.runtime, config: { current: () => api.config } },
    });
    const onstage = new Map<string, boolean>();
    const setOnstage = vi.fn(async (id: string, value: boolean) => {
      onstage.set(id, value);
    });
    const broadcaster = new KazusaRealtimeBroadcaster();
    const pushed: unknown[] = [];
    broadcaster.subscribe((event) => pushed.push(event));
    registerCharactersHttp(api, {
      taskman: {
        store: { lookup: vi.fn(async () => undefined) },
        onTaskChange: vi.fn(() => () => {}),
      } as never,
      perception: {
        getBrainState: vi.fn(async () => ({ brain: "idle", queued: 2 })),
        onBrainStateChange: vi.fn(() => () => {}),
      } as never,
      messaging: {
        getComposingChats: vi.fn(() => []),
        onEvent: vi.fn(() => () => {}),
      } as never,
      broadcaster,
      stage: {
        isOnstage: async (id) => onstage.get(id) ?? true,
        lookup: async (id) =>
          id === "airi"
            ? { onstage: true, since: 1, playedBy: "user:sensei" }
            : onstage.has(id)
              ? { onstage: onstage.get(id)!, since: 7 }
              : undefined,
      },
      setOnstage,
      stopTurn: vi.fn(),
      removePage: vi.fn(() => undefined),
      restorePage: vi.fn(),
      players: watching,
      absence: { expect: vi.fn() },
      play: vi.fn(async () => {}),
    });

    const post = async (body: unknown) => {
      const req = Object.assign(
        Readable.from([Buffer.from(JSON.stringify(body))]),
        {
          method: "POST",
          url: "/kazusa/character/stage",
          headers: { authorization: "Bearer test-service-token" },
          socket: new Socket(),
        },
      );
      const res = {
        statusCode: 0,
        body: "",
        writeHead(status: number) {
          this.statusCode = status;
        },
        setHeader: vi.fn(),
        end(data: string) {
          this.body = data;
        },
      };
      await routes.get("/kazusa/character/stage")!(
        req as unknown as IncomingMessage,
        res as unknown as ServerResponse,
      );
      return { status: res.statusCode, json: JSON.parse(res.body) };
    };

    const sent = await post({ ids: ["kazusa", "kazusa"], onstage: false });
    expect(setOnstage).toHaveBeenCalledWith("kazusa", false, ["kazusa"]);
    expect(sent).toMatchObject({
      status: 200,
      json: {
        statuses: { kazusa: { onstage: false, queued: 2, offstageSince: 7 } },
      },
    });
    expect(pushed).toContainEqual(
      expect.objectContaining({
        type: "status",
        characterId: "kazusa",
        status: expect.objectContaining({ onstage: false }),
      }),
    );
    expect(
      (await post({ ids: ["kazusa", "nobody"], onstage: true })).status,
    ).toBe(404);
    expect(setOnstage).toHaveBeenCalledTimes(1);
    // The one being played stays on while the rest go off.
    const group = await post({ ids: ["airi", "kazusa"], onstage: false });
    expect(group.status).toBe(200);
    expect(setOnstage).toHaveBeenLastCalledWith("kazusa", false, ["kazusa"]);
    expect(setOnstage).not.toHaveBeenCalledWith(
      "airi",
      expect.anything(),
      expect.anything(),
    );
  });
});

describe("making and deleting a character", () => {
  it("writes their page and workspace offstage, joins the cast, leaves it and comes back", async () => {
    const root = await realpath(
      await mkdtemp(path.join(tmpdir(), "kazusa-cast-")),
    );
    const wiki = path.join(root, "shared", "wiki");
    await mkdir(path.join(wiki, "characters"), { recursive: true });
    await mkdir(path.join(wiki, "concepts"), { recursive: true });
    await writeFile(path.join(wiki, "concepts", "choir.md"), "# Choir\n");
    const workspaceOf = (id: string) => path.join(root, "workspaces", id);
    await mkdir(workspaceOf("bea"), { recursive: true });
    let config = {
      gateway: { auth: { token: "test-service-token" } },
      agents: {
        defaults: { systemAgent: { agentId: "amy" } },
        entries: {
          amy: { workspace: "./workspaces/amy" },
          bea: { workspace: "./workspaces/bea", tools: { deny: ["exec"] } },
        } as Record<string, unknown>,
      },
    };
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<boolean>
    >();
    const api = {
      config,
      pluginConfig: { memory: { wikiDir: wiki } },
      registerHttpRoute: vi.fn((opts) => routes.set(opts.path, opts.handler)),
      on: vi.fn(),
      runtime: {
        agent: {
          resolveAgentIdentity: () => undefined,
          resolveAgentWorkspaceDir: vi.fn((_: unknown, id: string) =>
            id === "amy" ? path.join(root, ".state", "amy") : workspaceOf(id),
          ),
        },
        config: {
          // The Gateway reloads `openclaw.json` when it changes.
          current: () => {
            const file = process.env.OPENCLAW_CONFIG_PATH;
            if (!file || !existsSync(file)) return config;
            const onDisk = JSON.parse(readFileSync(file, "utf8")) as {
              agents: { entries: Record<string, unknown> };
            };
            return {
              ...config,
              agents: { ...config.agents, entries: onDisk.agents.entries },
            };
          },
          mutateConfigFile: vi.fn(
            async ({ mutate }: { mutate: (draft: typeof config) => void }) => {
              const draft = structuredClone(config);
              mutate(draft);
              config = draft;
            },
          ),
        },
      },
    } as unknown as OpenClawPluginApi;
    const setOnstage = vi.fn(async () => {});
    const stopTurn = vi.fn();
    const setInGroups = vi.fn(
      async (_who: string, _groups: readonly string[], _present: boolean) => {},
    );
    const linked = {
      path: "shared/wiki/concepts/choir.md",
      before: "",
      after: "",
    };
    const removePage: MemoryService["removePage"] = (id, planned) => {
      const file = path.join(wiki, "characters", `${id}.md`);
      const page = {
        path: `shared/wiki/characters/${id}.md`,
        text: readFileSync(file, "utf8"),
        edits: [linked],
      };
      rmSync(file);
      planned?.(page);
      return page;
    };
    const restorePage = vi.fn(({ path: page, text }: RemovedPage) => {
      const file = path.join(root, page);
      writeFileSync(file, text, { flag: "wx" });
      return (planned?: (now: string) => void) => {
        planned?.(readFileSync(file, "utf8"));
        rmSync(file);
      };
    });
    let playedBy: string | undefined;
    const play = vi.fn(async () => {});
    registerCharactersHttp(api, {
      taskman: {
        store: { lookup: vi.fn(async () => undefined) },
        onTaskChange: vi.fn(() => () => {}),
      } as never,
      perception: {
        onBrainStateChange: vi.fn(() => () => {}),
      } as never,
      messaging: {
        onEvent: vi.fn(() => () => {}),
        leaveGroups: async (
          who: string,
          planned: (groups: readonly string[]) => void,
        ) => {
          planned(["choir-chat"]);
          await setInGroups(who, ["choir-chat"], false);
        },
        rejoinGroups: (who: string, groups: readonly string[]) =>
          setInGroups(who, groups, true),
      } as never,
      broadcaster: new KazusaRealtimeBroadcaster(),
      stage: {
        isOnstage: async () => true,
        lookup: async () =>
          playedBy
            ? { onstage: true, since: 0, playedBy }
            : { onstage: false, since: 0 },
      },
      setOnstage,
      stopTurn,
      removePage,
      restorePage,
      players: watching,
      absence: { expect: vi.fn() },
      play,
    });
    const call = async (method: string, route: string, body?: unknown) => {
      const req = Object.assign(
        Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
        {
          method,
          url: route,
          headers: { authorization: "Bearer test-service-token" },
          socket: new Socket(),
        },
      );
      const res = {
        statusCode: 0,
        body: "",
        writeHead(status: number) {
          this.statusCode = status;
        },
        setHeader: vi.fn(),
        end(data: string) {
          this.body = data;
        },
      };
      await routes.get(route)!(
        req as unknown as IncomingMessage,
        res as unknown as ServerResponse,
      );
      return { status: res.statusCode, json: JSON.parse(res.body) as unknown };
    };
    const get = (route: string) => call("GET", route);
    const post = (route: string, body: unknown) => call("POST", route, body);
    const previous = process.env.OPENCLAW_STATE_DIR;
    const previousConfig = process.env.OPENCLAW_CONFIG_PATH;
    process.env.OPENCLAW_STATE_DIR = path.join(root, ".state");
    // As written: the system agent's entry holds an `$include`.
    const configFile = path.join(root, "openclaw.json");
    await writeFile(
      configFile,
      JSON.stringify({
        agents: {
          entries: {
            amy: { $include: "./.state/system-agent.json" },
            bea: { workspace: "./workspaces/bea", tools: { deny: ["exec"] } },
          },
        },
      }),
    );
    process.env.OPENCLAW_CONFIG_PATH = configFile;
    const written = async () =>
      (
        JSON.parse(await readFile(configFile, "utf8")) as {
          agents: { entries: Record<string, unknown> };
        }
      ).agents.entries;
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const { access } = await import("node:fs/promises");
      // An id another page has is taken.
      expect(
        (await post("/kazusa/character/create", { id: "choir", name: "Choir" }))
          .status,
      ).toBe(409);
      expect(
        await post("/kazusa/character/create", {
          id: "cleo-day",
          name: "Cleo Day",
        }),
      ).toEqual({ status: 200, json: { id: "cleo-day" } });
      expect(
        await readFile(path.join(wiki, "characters", "cleo-day.md"), "utf8"),
      ).toBe('---\nname: "Cleo Day"\n---\n\n# Cleo Day\n');
      expect(
        await readFile(path.join(workspaceOf("cleo-day"), "MEMORY.md"), "utf8"),
      ).toBe("# Cleo Day\n");
      expect(setOnstage).toHaveBeenCalledWith("cleo-day", false, ["cleo-day"]);
      expect(setInGroups).toHaveBeenCalledWith("cleo-day", [], true);
      expect((await written())["cleo-day"]).toEqual({
        workspace: "./workspaces/cleo-day",
        tools: { deny: ["exec"] },
      });
      expect((await written()).amy).toEqual({
        $include: "./.state/system-agent.json",
      });

      // The console isn't in the cast to delete.
      expect(
        (await post("/kazusa/character/delete", { id: "amy" })).status,
      ).toBe(404);
      // Nor someone a person plays: nothing of theirs goes.
      playedBy = "user:sensei";
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      expect((await written())["cleo-day"]).toBeDefined();
      await access(path.join(workspaceOf("cleo-day"), "MEMORY.md"));
      expect(stopTurn).not.toHaveBeenCalled();
      playedBy = undefined;
      // A cast file that can't be edited stops it before anything is lost.
      const file = process.env.OPENCLAW_CONFIG_PATH;
      const cast = await readFile(file, "utf8");
      const inTheWay = `${file}.${process.pid}.tmp`;
      await mkdir(inTheWay);
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      rmSync(inTheWay, { recursive: true });
      setInGroups.mockClear();
      // Nor does a failure after that strand them out of the cast.
      const pageFile = path.join(wiki, "characters", "cleo-day.md");
      const page = await readFile(pageFile, "utf8");
      const kept = path.join(root, "workspaces", ".deleted");
      await writeFile(kept, "in the way");
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      rmSync(kept);
      expect(setInGroups.mock.calls).toEqual([
        ["cleo-day", ["choir-chat"], false],
        ["cleo-day", ["choir-chat"], true],
      ]);
      setInGroups.mockClear();
      setInGroups.mockRejectedValueOnce(new Error("shut down"));
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      expect(setInGroups.mock.calls).toEqual([
        ["cleo-day", ["choir-chat"], false],
        ["cleo-day", ["choir-chat"], true],
      ]);
      expect(await readdir(workspaceOf("cleo-day"))).toEqual([
        "MEMORY.md",
        "wiki",
      ]);
      await access(path.join(workspaceOf("cleo-day"), "MEMORY.md"));
      expect(await readFile(pageFile, "utf8")).toBe(page);
      expect(await written()).toEqual(
        (JSON.parse(cast) as { agents: { entries: object } }).agents.entries,
      );
      setInGroups.mockClear();

      // A workspace that is only a link to one can't be put away.
      const elsewhere = path.join(root, "elsewhere");
      renameSync(workspaceOf("cleo-day"), elsewhere);
      symlinkSync(elsewhere, workspaceOf("cleo-day"));
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      rmSync(workspaceOf("cleo-day"));
      renameSync(elsewhere, workspaceOf("cleo-day"));

      // Set for them alone, and theirs again once restored.
      const own = {
        workspace: "./workspaces/cleo-day",
        model: "openrouter/some/model",
        tools: { deny: ["exec", "web_search"] },
      };
      const withOwn = JSON.parse(await readFile(file, "utf8")) as {
        agents: { entries: Record<string, unknown> };
      };
      withOwn.agents.entries["cleo-day"] = own;
      await writeFile(file, JSON.stringify(withOwn));

      // Asked twice at once, it is done once, and nobody can play them.
      const [first, second, claim] = await Promise.all([
        post("/kazusa/character/delete", { id: "cleo-day" }),
        post("/kazusa/character/delete", { id: "cleo-day" }),
        post("/kazusa/player", { characterId: "cleo-day" }),
      ]);
      expect(second.status).toBe(404);
      expect(claim.status).toBe(404);
      expect(play).not.toHaveBeenCalled();
      expect(first).toEqual({
        status: 200,
        json: { id: "cleo-day", changed: [linked.path], relocated: [] },
      });
      expect((await written())["cleo-day"]).toBeUndefined();
      await expect(access(pageFile)).rejects.toThrow();
      await expect(access(workspaceOf("cleo-day"))).rejects.toThrow();
      expect(stopTurn).toHaveBeenCalledWith("cleo-day");
      expect(setInGroups).toHaveBeenCalledWith(
        "cleo-day",
        ["choir-chat"],
        false,
      );
      const listed = async () => (await get("/kazusa/characters/deleted")).json;
      expect(await listed()).toEqual({
        characters: [
          { id: "cleo-day", name: "Cleo Day", at: expect.any(Number) },
        ],
      });
      // Their chats are kept by id: nobody new gets it.
      const again = await post("/kazusa/character/create", {
        id: "cleo-day",
        name: "Someone Else",
      });
      expect(again.status).toBe(409);
      expect(JSON.stringify(again.json)).toContain("Cleo Day, who was deleted");
      await expect(access(workspaceOf("cleo-day"))).rejects.toThrow();

      // Not even when what says whose it is can't be read.
      const said = path.join(kept, "cleo-day", "deleted.json");
      const whose = await readFile(said, "utf8");
      await writeFile(said, "{");
      expect(
        (await post("/kazusa/character/create", { id: "cleo-day", name: "C" }))
          .status,
      ).toBe(409);
      await expect(access(workspaceOf("cleo-day"))).rejects.toThrow();
      await writeFile(said, whose);

      // Something else took their id: nothing is touched.
      await writeFile(pageFile, "# Another\n");
      const restore = () =>
        post("/kazusa/character/restore", { id: "cleo-day" });
      expect((await restore()).status).toBe(409);
      rmSync(pageFile);
      const cased = path.join(wiki, "characters", "Cleo-Day.md");
      await writeFile(cased, "# Another\n");
      expect((await restore()).status).toBe(409);
      expect(await readFile(cased, "utf8")).toBe("# Another\n");
      rmSync(cased);
      // A record that names files elsewhere changes none.
      const recordFile = path.join(kept, "cleo-day", "deleted.json");
      const record = await readFile(recordFile, "utf8");
      const outside = { path: "../outside.md", before: "a", after: "b" };
      const { page: recorded, ...rest } = JSON.parse(record) as {
        page: object;
      };
      await writeFile(
        recordFile,
        JSON.stringify({
          ...rest,
          page: { ...recorded, path: "../cleo-day.md" },
        }),
      );
      expect(await restore()).toMatchObject({
        status: 400,
        json: { error: expect.stringContaining("isn't a page of this world") },
      });
      // Nor do links outside the wikis keep them from coming back; the
      // console's own wiki is one of those.
      const console = { ...outside, path: ".state/amy/wiki/notes.md" };
      await writeFile(
        recordFile,
        JSON.stringify({
          ...rest,
          page: { ...recorded, edits: [linked, outside, console] },
        }),
      );
      // A cast that can't be read leaves them deleted.
      const castNow = await readFile(file, "utf8");
      const readable = vi
        .spyOn(api.runtime.config, "current")
        .mockReturnValue({ agents: { entries: { bea: {} } } });
      await writeFile(file, `// A comment\n${castNow}`);
      expect(await restore()).toMatchObject({
        status: 400,
        json: { error: expect.stringContaining("JSON") },
      });
      await writeFile(file, castNow);
      readable.mockRestore();
      expect(await listed()).toMatchObject({
        characters: [{ id: "cleo-day" }],
      });
      await expect(access(pageFile)).rejects.toThrow();
      // Nor is anything half restored when it fails, and what someone wrote on
      // their page meanwhile is there next time.
      setInGroups.mockImplementationOnce(async () => {
        await writeFile(pageFile, `${page}Edited.\n`);
        throw new Error("shut down");
      });
      expect((await restore()).status).toBe(400);
      expect((await written())["cleo-day"]).toBeUndefined();
      await expect(access(pageFile)).rejects.toThrow();
      await expect(access(workspaceOf("cleo-day"))).rejects.toThrow();
      expect(setInGroups).toHaveBeenLastCalledWith(
        "cleo-day",
        ["choir-chat"],
        false,
      );

      // Cut short with the workspace and page back, but not the cast.
      renameSync(path.join(kept, "cleo-day"), workspaceOf("cleo-day"));
      expect(await listed()).toMatchObject({
        characters: [{ id: "cleo-day" }],
      });
      renameSync(workspaceOf("cleo-day"), path.join(kept, "cleo-day"));
      // A last write of theirs landed after they were deleted: it is kept.
      await mkdir(workspaceOf("cleo-day"));
      await writeFile(path.join(workspaceOf("cleo-day"), "late.md"), "late");
      setOnstage.mockClear();
      expect(await restore()).toEqual({
        status: 200,
        json: { id: "cleo-day" },
      });
      expect(await readFile(pageFile, "utf8")).toBe(`${page}Edited.\n`);
      expect(restorePage.mock.lastCall![0].edits).toEqual([linked, console]);
      expect((await written())["cleo-day"]).toEqual(own);
      expect(setOnstage).toHaveBeenCalledWith("cleo-day", false, ["cleo-day"]);
      expect(await readdir(workspaceOf("cleo-day"))).toEqual([
        "MEMORY.md",
        "wiki",
      ]);
      expect(setInGroups).toHaveBeenLastCalledWith(
        "cleo-day",
        ["choir-chat"],
        true,
      );
      expect(await listed()).toEqual({ characters: [] });
      expect((await restore()).status).toBe(404);
      const [late] = await readdir(kept);
      expect(await readdir(path.join(kept, late))).toEqual(["late.md"]);

      // A delete that fails, and can't be taken back, leaves them deleted.
      rmSync(kept, { recursive: true });
      await writeFile(kept, "in the way");
      restorePage.mockImplementationOnce(() => {
        throw new Error("disk full");
      });
      expect(
        (await post("/kazusa/character/delete", { id: "cleo-day" })).status,
      ).toBe(400);
      rmSync(kept);
      expect(await listed()).toMatchObject({
        characters: [{ id: "cleo-day" }],
      });
      // A restore that is, leaves them in the cast with everything but their
      // groups, which the next start sees to.
      setInGroups
        .mockRejectedValueOnce(new Error("shut down"))
        .mockRejectedValueOnce(new Error("shut down"));
      // With nobody else there, what they couldn't use stays theirs.
      const others = await written();
      const alone = { agents: { entries: { amy: others.amy } } };
      await writeFile(file, JSON.stringify(alone));
      expect((await restore()).status).toBe(400);
      expect(await readFile(pageFile, "utf8")).toBe(`${page}Edited.\n`);
      expect((await written())["cleo-day"]).toEqual(own);
      setInGroups.mockClear();
      for (const [event, handler] of vi.mocked(api.on).mock.calls)
        if (event === "gateway_start")
          await (handler as unknown as () => Promise<void>)();
      expect(setInGroups.mock.calls).toEqual([
        ["cleo-day", ["choir-chat"], true],
      ]);
      expect(await readdir(workspaceOf("cleo-day"))).toEqual([
        "MEMORY.md",
        "wiki",
      ]);
    } finally {
      process.chdir(cwd);
      if (previous === undefined) delete process.env.OPENCLAW_STATE_DIR;
      else process.env.OPENCLAW_STATE_DIR = previous;
      if (previousConfig === undefined) delete process.env.OPENCLAW_CONFIG_PATH;
      else process.env.OPENCLAW_CONFIG_PATH = previousConfig;
    }
  });
});
