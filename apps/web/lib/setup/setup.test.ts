import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SYSTEM_AGENT_INCLUDE as SCRIPT_INCLUDE } from "../../../../scripts/system-agent.mjs";
import { execFileSync } from "node:child_process";
import {
  createSetup,
  sdkScript,
  SYSTEM_AGENT_INCLUDE,
  type Catalog,
  type KeyStore,
} from "./setup";

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Auth profiles by provider, without OpenClaw. */
function memoryStore(
  entries = new Map<string, string>(),
): KeyStore & { entries: Map<string, string> } {
  return {
    entries,
    saved: async () => [...entries.keys()],
    set: async (provider, key) => {
      entries.set(provider, key);
    },
  };
}

const readPackage = (dir: string): unknown =>
  JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));

/**
 * The fixture's world folders as downloaded worlds, and `remote` (`id` to a
 * folder elsewhere) as worlds on offer that a clone copies in, without git.
 */
function folderCatalog(
  app: string,
  remote = new Map<string, string>(),
  hold?: Promise<void>,
): Catalog & { readonly cloned: string[] } {
  const worlds = path.join(app, "worlds");
  const live = path.join(app, "world");
  const sources = () =>
    new Map([
      ...readdirSync(worlds, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            existsSync(path.join(worlds, entry.name, "package.json")),
        )
        .map(({ name }): [string, string] => [name, path.join(worlds, name)]),
      ...remote,
    ]);
  const cloned: string[] = [];
  let here: string | undefined;
  return {
    cloned,
    list: async () =>
      [...sources()].map(([id, source]) => ({
        id,
        downloaded: here === id,
        package: readPackage(here === id ? live : source),
      })),
    // As `world.mjs clone` does, without git: the picked world copied
    // into `world/`, replacing another pick that wasn't set up.
    download: async (id, onProgress) => {
      if (here === id) return;
      const source = sources().get(id);
      if (!source) throw new Error(`No world ${id} is listed.`);
      if (existsSync(path.join(live, "openclaw.json")))
        throw new Error("A world is set up already.");
      onProgress?.({ stage: "receiving", percent: 40 });
      await hold;
      for (const part of [".git", "package.json", "shared", "workspaces"])
        rmSync(path.join(live, part), { recursive: true, force: true });
      cpSync(source, live, { recursive: true });
      cloned.push(id);
      here = id;
    },
  };
}

/** A repo-shaped folder with a world that has a cast and one that doesn't. */
function fixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), "kazusa-setup-"));
  const app = path.join(root, "apps/kazusa");
  write(
    path.join(app, "base.json"),
    JSON.stringify({
      systemAgent: { skills: ["kazusa"] },
      config: {
        agents: {
          defaults: {
            heartbeat: { every: "0m" },
            models: { "openrouter/z-ai/glm-5.3-flash": {} },
            model: { primary: "openrouter/z-ai/glm-5.3-flash" },
          },
        },
        plugins: {
          entries: {
            kazusa: {
              config: {
                memory: { sleep: { enabled: true } },
                // An unknown id is dropped from the guide.
                models: { providers: ["openrp", "nobody", "openrouter"] },
              },
            },
          },
        },
      },
    }),
  );
  const world = (id: string, agents: string[]) => {
    write(
      path.join(app, "worlds", id, "package.json"),
      JSON.stringify({
        name: id,
        displayName: id,
        version: "1.0.0",
        description: id,
        kazusa: {
          systemAgent: "admin",
          defaultGroup: "crew",
          config: {
            user: { id: "user:me" },
            memory: { sleep: { enabled: true } },
          },
        },
      }),
    );
    write(path.join(app, "worlds", id, "shared/wiki/index.md"), "wiki");
    for (const agent of agents)
      write(
        path.join(app, "worlds", id, "workspaces", agent, "IDENTITY.md"),
        `---\nname: "${agent.toUpperCase()}"\n---\n`,
      );
  };
  world("cast-world", ["admin", "ann", "bo", "cy"]);
  world("starter", ["admin"]);
  const cards = path.join(app, "worlds/cast-world/shared/wiki");
  write(
    path.join(cards, "entities/characters/ann.md"),
    '---\nname: Ann Lee\ngroups: { everyone: heard of, crew: close, "Port": knows }\n---\n',
  );
  write(
    path.join(cards, "entities/characters/bo.md"),
    "---\ngroups:\n  - crew\n  - Port\n---\n",
  );
  write(
    path.join(cards, "entities/characters/cy.md"),
    // The crew has only heard of Cy, so Cy isn't in it.
    "---\ngroups:\n  lone: knows\n  Port: close\n  crew: heard of\n---\n",
  );
  write(path.join(cards, "concepts/crew.md"), '---\nname: "The Crew"\n---\n');
  return app;
}

describe("sdkScript", () => {
  it("imports the SDK by file URL, which Windows needs for a drive path", () => {
    const [, , code] = sdkScript(
      "Z:\\Kazusa\\node_modules\\openclaw\\dist\\plugin-sdk\\provider-auth.js",
      "",
      true,
    );
    expect(code).toContain(
      'import("file:///Z:/Kazusa/node_modules/openclaw/dist/plugin-sdk/provider-auth.js")',
    );
  });

  it("loads OpenClaw's SDK in a child Node process", () => {
    const sdk = path.resolve(
      __dirname,
      "../../../../node_modules/openclaw/dist/plugin-sdk/provider-auth.js",
    );
    const out = execFileSync(
      process.execPath,
      sdkScript(
        sdk,
        "process.stdout.write(typeof sdk.ensureAuthProfileStore);",
      ),
      { encoding: "utf8" },
    );
    expect(out).toBe("function");
  });
});

describe("setup", () => {
  let app: string;
  let store: ReturnType<typeof memoryStore>;
  const createSetupHere = (dir: string, catalog = folderCatalog(dir)) =>
    createSetup(dir, store, catalog);
  beforeEach(() => {
    app = fixture();
    store = memoryStore();
  });
  const config = () =>
    JSON.parse(readFileSync(path.join(app, "world/openclaw.json"), "utf8"));

  it("lists worlds, with the picked one's characters, starting from scratch last", async () => {
    const setup = createSetupHere(app);
    await setup.prepare("cast-world");
    const status = await setup.status();
    expect(status).toMatchObject({
      configured: false,
      savedKey: null,
      preset: null,
    });
    // In config order, labelled and linked from the provider catalog.
    expect(status.providers).toEqual([
      expect.objectContaining({
        id: "openrp",
        label: "OpenRP",
        keysUrl: "https://openrp.ai/settings/api-keys",
      }),
      expect.objectContaining({ id: "openrouter", label: "OpenRouter" }),
    ]);
    expect(status.worlds.map(({ id }) => id)).toEqual([
      "cast-world",
      "starter",
    ]);
    // The system agent's face is in the cast like anyone.
    expect(status.worlds[0]?.characters).toEqual([
      { id: "admin", name: "ADMIN" },
      { id: "ann", name: "Ann Lee", groups: ["crew", "Port"] },
      { id: "bo", name: "bo", groups: ["crew", "Port"] },
      { id: "cy", name: "cy", groups: ["lone", "Port"] },
    ]);
    expect(status.worlds[0]?.groupNames).toEqual({ crew: "The Crew" });
    expect(status.worlds[1]?.characters).toEqual([]);
  });

  it("lists a world not yet downloaded by its package.json, and downloads it when picked", async () => {
    const elsewhere = mkdtempSync(path.join(tmpdir(), "kazusa-remote-"));
    renameSync(
      path.join(app, "worlds/cast-world"),
      path.join(elsewhere, "cast-world"),
    );
    const catalog = folderCatalog(
      app,
      new Map([["cast-world", path.join(elsewhere, "cast-world")]]),
    );
    const setup = createSetupHere(app, catalog);
    const listed = (await setup.status()).worlds.find(
      ({ id }) => id === "cast-world",
    );
    expect(listed).toMatchObject({ downloaded: false, characters: [] });
    const picked = await setup.prepare("cast-world");
    expect(picked).toMatchObject({
      downloaded: true,
      defaultCast: ["ann", "bo", "admin"],
    });
    expect(picked.characters.map(({ id }) => id)).toEqual([
      "admin",
      "ann",
      "bo",
      "cy",
    ]);
    // Picked again (a reload): already there.
    await setup.prepare("cast-world");
    expect(catalog.cloned).toEqual(["cast-world"]);
  });

  it("fetches the first listed world ahead, once, and picking it waits on that fetch", async () => {
    const catalog = folderCatalog(app);
    const fetched: string[] = [];
    let finish = () => {};
    const setup = createSetupHere(app, {
      ...catalog,
      prefetch: async (id, onProgress) => {
        fetched.push(id);
        onProgress?.({ stage: "receiving", percent: 30 });
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    });
    await setup.status();
    await setup.status();
    const [first] = (await catalog.list()).filter(
      (world) => !("error" in world) && !world.downloaded,
    );
    expect(fetched).toEqual([first.id]);

    const picking = setup.prepare(first.id);
    await vi.waitFor(() =>
      expect(setup.downloads().progress).toMatchObject({ percent: 30 }),
    );
    expect(catalog.cloned).toEqual([]);
    finish();
    await picking;
    expect(catalog.cloned).toEqual([first.id]);
    expect(setup.downloads().progress).toBe(null);
  });

  it("stops a pick that waits on the fetch ahead when the download is cancelled", async () => {
    const catalog = folderCatalog(app);
    const setup = createSetupHere(app, {
      ...catalog,
      prefetch: () => new Promise<void>(() => {}),
    });
    await setup.status();
    const [first] = (await catalog.list()).filter(
      (world) => !("error" in world) && !world.downloaded,
    );
    const picking = setup.prepare(first.id);
    await setup.cancelDownload();
    await expect(picking).rejects.toThrow();
    expect(catalog.cloned).toEqual([]);
  });

  it("goes on downloading when the request that asked is cut off, and a new one waits on it", async () => {
    let finish = () => {};
    let downloads = 0;
    const catalog = folderCatalog(app);
    const setup = createSetupHere(app, {
      ...catalog,
      download: async (id, onProgress, signal) => {
        downloads += 1;
        await new Promise<void>((resolve) => (finish = resolve));
        return catalog.download(id, onProgress, signal);
      },
    });
    const cut = new AbortController();
    const first = setup.prepare("cast-world", cut.signal);
    cut.abort();
    const again = setup.prepare("cast-world");
    finish();
    await expect(again).resolves.toMatchObject({ downloaded: true });
    await first;
    expect(downloads).toBe(1);
  });

  it("fetches nothing ahead when the installer was told not to", async () => {
    writeFileSync(
      path.join(app, "install.json"),
      JSON.stringify({ fetchAhead: false }),
    );
    const fetched: string[] = [];
    const setup = createSetupHere(app, {
      ...folderCatalog(app),
      prefetch: async (id) => {
        fetched.push(id);
      },
    });
    await setup.status();
    expect(fetched).toEqual([]);
  });

  it("downloads a world chosen without picking it first", async () => {
    const elsewhere = mkdtempSync(path.join(tmpdir(), "kazusa-remote-"));
    renameSync(
      path.join(app, "worlds/cast-world"),
      path.join(elsewhere, "cast-world"),
    );
    const catalog = folderCatalog(
      app,
      new Map([["cast-world", path.join(elsewhere, "cast-world")]]),
    );
    await createSetupHere(app, catalog).apply({
      world: "cast-world",
      cast: ["ann"],
    });
    expect(catalog.cloned).toEqual(["cast-world"]);
    expect(existsSync(path.join(app, "world/workspaces/ann"))).toBe(true);
  });

  it("reads groups off the cast's pages, skipping groups of one", async () => {
    const world = await createSetupHere(app).prepare("cast-world");
    expect(world?.groups).toEqual([
      {
        field: "groups",
        groups: [
          { name: "Port", ids: ["ann", "bo", "cy"] },
          { name: "The Crew", ids: ["ann", "bo"] },
        ],
      },
    ]);
    // A page's name wins over the old IDENTITY.md.
    expect(world?.characters.find(({ id }) => id === "ann")?.name).toBe(
      "Ann Lee",
    );
    expect(world?.defaultCast).toEqual(["ann", "bo", "admin"]);
  });

  it("reads character summaries, aliases, workspace avatars, defaultGroup by display name, and defaultUserCharacter", async () => {
    const template = path.join(app, "worlds", "cast-world", "package.json");
    const pkg = JSON.parse(readFileSync(template, "utf8")) as {
      kazusa: Record<string, unknown>;
    };
    pkg.kazusa.defaultGroup = "The Crew";
    pkg.kazusa.defaultUserCharacter = "bo";
    writeFileSync(template, JSON.stringify(pkg));
    write(
      path.join(
        app,
        "worlds/cast-world/shared/wiki/entities/characters/ann.md",
      ),
      [
        "---",
        "name: Ann Lee",
        "aliases: [Annie, A.L.]",
        "summary: First mate of [[crew]] at [[Port]].",
        "in:",
        "  crew: close",
        "  Port: knows",
        "---",
        "",
        "Ann steers the ship.",
      ].join("\n"),
    );
    write(
      path.join(app, "worlds/cast-world/workspaces/ann/avatar.png"),
      "fake-png",
    );

    const setup = createSetupHere(app);
    const world = await setup.prepare("cast-world");
    expect(world.defaultCast).toEqual(["ann", "bo", "admin"]);
    expect(world.defaultUserCharacter).toBe("bo");
    const ann = world.characters.find(({ id }) => id === "ann");
    expect(ann).toMatchObject({
      id: "ann",
      name: "Ann Lee",
      summary: "First mate of The Crew at Port.",
      aliases: ["Annie", "A.L."],
      groups: ["crew", "Port"],
    });
    expect(ann?.avatarUrl).toMatch(/^\/setup\/avatar\?id=ann&v=/);
    const avatar = await setup.avatar("ann");
    expect(avatar?.contentType).toBe("image/png");
    expect(await setup.avatar("../escape")).toBeUndefined();
  });

  it("makes a world from the choices, keeping the template untouched", async () => {
    const catalog = folderCatalog(app);
    const setup = createSetupHere(app, catalog);
    await setup.apply({
      world: "cast-world",
      cast: ["ann"],
      startAt: "2027-01-01T06:30",
      key: { provider: "openrouter", value: "sk-test" },
    });
    const made = config();
    expect(Object.keys(made.agents.entries).sort()).toEqual([
      "admin",
      "ann",
      "bo",
      "console",
      "cy",
    ]);
    // The console is the system agent, its entry the include alone; who it
    // wears is a character like the rest.
    expect(made.agents.defaults.systemAgent.agentId).toBe("console");
    expect(made.agents.entries.console).toEqual({
      $include: SYSTEM_AGENT_INCLUDE,
    });
    expect(made.agents.entries.admin).toEqual({
      workspace: "./workspaces/admin",
    });
    expect(
      JSON.parse(
        readFileSync(path.join(app, "world", SYSTEM_AGENT_INCLUDE), "utf8"),
      ),
    ).toEqual({
      workspace: "./.state/kazusa/console",
      identity: { name: "Console" },
      cwd: path.join(app, "world"),
      skills: ["kazusa"],
    });
    expect(SYSTEM_AGENT_INCLUDE).toBe(SCRIPT_INCLUDE);
    const kazusa = made.plugins.entries.kazusa.config;
    expect(kazusa.stage).toEqual({
      defaultOnstage: false,
      cast: ["ann", "admin"],
    });
    expect(kazusa.clock).toEqual({
      speed: 0,
      startAt: "2027-01-01T06:30:00.000Z",
    });
    expect(kazusa.memory).toEqual({ sleep: { enabled: true } });
    expect(store.entries.get("openrouter")).toBe("sk-test");
    expect(made.agents.defaults.model).toEqual({
      primary: "openrouter/z-ai/glm-5.3-flash",
    });
    expect(existsSync(path.join(app, "world/.state/.env"))).toBe(false);
    // Every start copies the console's skills in; setup links nothing.
    expect(existsSync(path.join(app, "world/workspaces/admin/.agents"))).toBe(
      false,
    );
    expect(catalog.cloned).toEqual(["cast-world"]);
    expect((await setup.status()).configured).toBe(true);
  });

  it("merges a template's plugins into the generated native config", async () => {
    const source = path.join(app, "worlds/cast-world/package.json");
    const manifest = JSON.parse(readFileSync(source, "utf8"));
    manifest.kazusa.plugins = {
      load: { paths: ["./shared/duty", "./shared/duty"] },
      entries: { duty: { enabled: true, config: { daysAhead: 2 } } },
    };
    write(source, JSON.stringify(manifest));
    const basePath = path.join(app, "base.json");
    const base = JSON.parse(readFileSync(basePath, "utf8"));
    base.config.plugins.allow = ["kazusa", "provider"];
    base.config.plugins.load = { paths: ["../plugins/kazusa"], watch: false };
    base.config.plugins.slots = { contextEngine: "kazusa" };
    base.config.plugins.entries.provider = {
      enabled: true,
      config: { keep: true },
    };
    write(basePath, JSON.stringify(base));
    await createSetupHere(app, folderCatalog(app)).apply({
      world: "cast-world",
      cast: ["ann"],
    });
    const made = config();
    expect(made.plugins.allow).toEqual(["kazusa", "provider", "duty"]);
    expect(made.plugins.load).toEqual({
      paths: ["../plugins/kazusa", "./shared/duty"],
      watch: false,
    });
    expect(made.plugins.slots).toEqual({ contextEngine: "kazusa" });
    expect(made.plugins.entries.duty).toEqual({
      enabled: true,
      config: { daysAhead: 2 },
    });
    expect(made.plugins.entries.provider).toEqual(
      base.config.plugins.entries.provider,
    );
    expect(made.plugins.entries.kazusa.config.stage.cast).toEqual([
      "ann",
      "admin",
    ]);
    expect(made.agents.defaults.model).toEqual(
      base.config.agents.defaults.model,
    );
  });

  it("keeps the world's system agent active, even when nobody picked it", async () => {
    const setup = createSetupHere(app);
    await setup.apply({ world: "cast-world", cast: ["ann"] });
    expect(config().plugins.entries.kazusa.config.stage.cast).toEqual([
      "ann",
      "admin",
    ]);
  });

  it("puts whoever is picked to play onstage, played from the first start", async () => {
    await createSetupHere(app, folderCatalog(app)).apply({
      world: "cast-world",
      cast: ["ann"],
      play: "bo",
    });
    const kazusa = config().plugins.entries.kazusa.config;
    expect(kazusa.stage).toEqual({
      defaultOnstage: false,
      cast: ["ann", "bo", "admin"],
    });
    expect(kazusa.user).toMatchObject({ defaultCharacter: "bo" });
  });

  it("plays nobody when nobody is picked, whatever the template's config says", async () => {
    const template = path.join(app, "worlds", "cast-world", "package.json");
    const pkg = JSON.parse(readFileSync(template, "utf8")) as {
      kazusa: { config?: Record<string, unknown> };
    };
    pkg.kazusa.config = {
      ...pkg.kazusa.config,
      user: { id: "user:me", name: "Me", defaultCharacter: "bo" },
    };
    writeFileSync(template, JSON.stringify(pkg));
    await createSetupHere(app, folderCatalog(app)).apply({
      world: "cast-world",
      cast: ["ann"],
    });
    expect(config().plugins.entries.kazusa.config.user).toEqual({
      id: "user:me",
      name: "Me",
    });
  });

  it("leaves a world without a cast running with everyone onstage", async () => {
    await createSetupHere(app).apply({ world: "starter", cast: [] });
    const kazusa = config().plugins.entries.kazusa.config;
    expect(kazusa.stage).toBeUndefined();
    expect(kazusa.clock).toBeUndefined();
  });

  it("saves the key for whichever offered provider was picked", async () => {
    await createSetupHere(app).apply({
      world: "starter",
      cast: [],
      key: { provider: "openrp", value: "sk-rp" },
    });
    expect(store.entries.get("openrp")).toBe("sk-rp");
    expect(store.entries.has("openrouter")).toBe(false);
    // The plugin picks the model from the keys there are; config stays as is.
    expect(config().agents.defaults.model).toEqual({
      primary: "openrouter/z-ai/glm-5.3-flash",
    });
  });

  it("refuses a key for a provider it doesn't offer", async () => {
    await expect(
      createSetupHere(app).apply({
        world: "starter",
        cast: [],
        key: { provider: "nobody", value: "k" },
      }),
    ).rejects.toThrow("Unknown provider");
    expect(store.entries.size).toBe(0);
  });

  it("picks up an unfinished run and keeps what is already there", async () => {
    const setup = createSetupHere(app);
    await setup.prepare("cast-world");
    store.entries.set("openrouter", "first");
    write(
      path.join(app, "world/workspaces/ann/IDENTITY.md"),
      "---\nname: EDITED\n---\n",
    );
    await setup.apply({
      world: "cast-world",
      cast: [],
      key: { provider: "openrp", value: "second" },
    });
    expect(store.entries.get("openrouter")).toBe("first");
    expect(store.entries.has("openrp")).toBe(false);
    expect(
      readFileSync(path.join(app, "world/workspaces/ann/IDENTITY.md"), "utf8"),
    ).toContain("EDITED");

    // Once done, another request changes nothing.
    const before = readFileSync(path.join(app, "world/openclaw.json"), "utf8");
    await setup.apply({ world: "starter", cast: ["bo"] });
    expect(readFileSync(path.join(app, "world/openclaw.json"), "utf8")).toBe(
      before,
    );
  });

  it("opens on the world a container was given, until a world is downloaded", async () => {
    vi.stubEnv("KAZUSA_WORLD", "cast-world");
    try {
      const setup = createSetupHere(app);
      expect((await setup.status()).preset).toBe("cast-world");
      // The player's own pick, downloaded but not set up: a reload keeps it.
      write(
        path.join(app, "world/.git/config"),
        '[remote "origin"]\n\turl = https://example.com/other.git\n',
      );
      expect((await setup.status()).preset).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reports a saved key on the next visit", async () => {
    const setup = createSetupHere(app);
    store.entries.set("openrouter", "k");
    expect(await setup.status()).toMatchObject({
      savedKey: expect.objectContaining({ id: "openrouter" }),
      configured: false,
    });
  });

  it("saves a key given before the guide, once, for an offered provider", async () => {
    const setup = createSetupHere(app);
    await expect(
      setup.presetKey({ provider: "nobody", value: "k" }),
    ).rejects.toThrow("Unknown provider");
    await setup.presetKey({ provider: "openrp", value: "given" });
    expect(await setup.status()).toMatchObject({
      savedKey: expect.objectContaining({ id: "openrp" }),
    });
    // A key saved already stays, as the guide keeps it.
    await setup.presetKey({ provider: "openrp", value: "again" });
    expect(store.entries.get("openrp")).toBe("given");
    // Once set up, the world's Gateway owns its keys.
    await setup.apply({ world: "starter", cast: [] });
    store.entries.clear();
    await setup.presetKey({ provider: "openrp", value: "late" });
    expect(store.entries.size).toBe(0);
  });

  it("sets an older Kazusa's world aside, never a clone, and starts over", async () => {
    const setup = createSetupHere(app);
    // An older Kazusa's world: set up, no clone of its creator's repository.
    write(path.join(app, "world/openclaw.json"), "{}");
    write(path.join(app, "world/workspaces/ann/MEMORY.md"), "Played.\n");
    write(path.join(app, "world/.state/.env"), "OPENCLAW_GATEWAY_TOKEN=t\n");
    write(path.join(app, "worlds/starter/package.json"), "{}");
    expect(setup.outdated()).toBe(true);
    await setup.startOver();
    expect(existsSync(path.join(app, "world"))).toBe(false);
    expect(existsSync(path.join(app, "worlds"))).toBe(false);
    const [aside] = readdirSync(path.join(app, "old-worlds"));
    expect(
      readFileSync(
        path.join(app, "old-worlds", aside, "workspaces/ann/MEMORY.md"),
        "utf8",
      ),
    ).toBe("Played.\n");
    expect(setup.outdated()).toBe(false);
    expect(setup.configured()).toBe(false);

    // A clone is this version's: never set aside.
    write(path.join(app, "world/openclaw.json"), "{}");
    write(
      path.join(app, "world/.git/config"),
      '[remote "origin"]\n\turl = https://example.com/w.git\n',
    );
    expect(setup.outdated()).toBe(false);
    await expect(setup.startOver()).rejects.toThrow("doesn't need replacing");
  });

  it("says how far the picked world's download has got while it runs", async () => {
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const setup = createSetup(app, store, folderCatalog(app, undefined, hold));
    expect(setup.downloads()).toEqual({ progress: null });
    const pending = setup.prepare("cast-world");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(setup.downloads().progress).toMatchObject({
      stage: "receiving",
      percent: 40,
    });
    release();
    await pending;
    expect(setup.downloads()).toEqual({ progress: null });
  });

  it("combines defaultGroup, defaultGroups, and defaultCharacters into defaultCast", async () => {
    const template = path.join(app, "worlds", "cast-world", "package.json");
    const pkg = JSON.parse(readFileSync(template, "utf8")) as {
      kazusa: Record<string, unknown>;
    };
    pkg.kazusa.defaultGroup = undefined;
    pkg.kazusa.defaultGroups = ["crew"];
    pkg.kazusa.defaultCharacters = ["cy", "missing-id"];
    writeFileSync(template, JSON.stringify(pkg));

    const setup = createSetupHere(app);
    const castWorld = await setup.prepare("cast-world");
    expect(castWorld.defaultCast).toEqual(["ann", "bo", "cy", "admin"]);
  });

  it("refuses a world that does not exist", async () => {
    await expect(
      createSetupHere(app).apply({ world: "../../etc", cast: [] }),
    ).rejects.toThrow("Unknown world");
  });

  it("treats bundled worlds as ready without reading an unrelated live folder and cancels downloads cleanly", async () => {
    let aborted = false;
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const catalog: Catalog = {
      list: async () => [
        {
          id: "starter",
          downloaded: true,
          bundled: true,
          package: {
            name: "starter",
            version: "0.3.0",
            description: "Empty starter.",
            kazusa: { title: "Start from scratch", systemAgent: "arona" },
          },
        },
      ],
      download: async (_id, _onProgress, signal) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          release();
        });
        await hold;
      },
    };
    const setup = createSetup(app, store, catalog);
    // Even if world/ holds something else, bundled starter reads its own package.
    write(path.join(app, "world/package.json"), "{}");
    const { worlds } = await setup.status();
    expect(worlds[0]).toMatchObject({
      id: "starter",
      downloaded: true,
      title: "Start from scratch",
      characters: [],
    });

    const pending = setup.prepare("starter").catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
    await setup.cancelDownload();
    await pending;
    expect(aborted).toBe(true);
    expect(setup.downloads()).toEqual({ progress: null });
  });

  describe("with a world's file", () => {
    let sent: string;
    let placed: string[];

    /** Opens `cast-world` once the whole file is here; "bad" isn't one. */
    const opening = () =>
      createSetupHere(app, {
        ...folderCatalog(app),
        // What `world.mjs` lists and downloads of a file: it's in `world/`.
        list: async () =>
          existsSync(path.join(app, "world/package.json"))
            ? [
                {
                  id: "file",
                  downloaded: true,
                  package: readPackage(path.join(app, "world")),
                },
              ]
            : [],
        download: async () => {},
        open: async (input, _bytes, _progress, signal) => {
          signal.addEventListener("abort", () => input.destroy());
          for await (const chunk of input) sent += String(chunk);
          if (sent === "bad") throw new Error("That file is damaged.");
          cpSync(path.join(app, "worlds/cast-world"), path.join(app, "world"), {
            recursive: true,
          });
          return { cover: "data:cover" };
        },
        place: async (trusted) => {
          placed.push(`game, ${trusted ? "" : "un"}trusted`);
          return {
            user: { id: "user:me", name: "Me", defaultCharacter: "bo" },
            stage: { cast: ["ann", "bo"] },
            world: { title: "My harbor" },
          };
        },
        placed: async () => {
          placed.push("done");
        },
      });
    async function* part(text: string) {
      yield Buffer.from(text);
    }
    beforeEach(() => {
      sent = "";
      placed = [];
    });

    it("takes it in parts, goes on where one stopped, and opens it", async () => {
      const setup = opening();
      expect(await setup.receive("a", 0, 10, part("abc"))).toEqual({
        received: 3,
      });
      // From 0 starts over; a part from anywhere else but the end is dropped.
      expect(await setup.receive("a", 0, 11, part("abc"))).toEqual({
        received: 3,
      });
      expect(await setup.receive("a", 1, 11, part("zz"))).toEqual({
        received: 3,
      });
      expect(await setup.receive("a", 3, 11, part("defgh"))).toEqual({
        received: 8,
      });
      const picked = setup.prepare("file");
      expect(await setup.receive("a", 8, 11, part("ijk"))).toEqual({
        received: 11,
      });
      expect(await picked).toMatchObject({
        id: "file",
        downloaded: true,
        cover: "data:cover",
        file: {},
      });
      expect(sent).toContain("abcdefghijk");
    });

    it("lets a newer one take its place, once", async () => {
      const setup = opening();
      await setup.receive("a", 0, 6, part("abc"));
      await setup.receive("b", 0, 6, part("uvw"));
      const replaced = { cause: { problem: "replaced" } };
      await expect(setup.receive("a", 3, 6, part("def"))).rejects.toMatchObject(
        replaced,
      );
      expect(await setup.receive("b", 3, 6, part("xyz"))).toEqual({
        received: 6,
      });
      await setup.prepare("file");
      expect(sent).toContain("uvwxyz");
      await expect(setup.receive("a", 3, 6, part("def"))).rejects.toMatchObject(
        replaced,
      );
    });

    it("takes no more of it than was announced", async () => {
      const setup = opening();
      await setup.receive("a", 0, 5, part("abc"));
      await expect(setup.receive("a", 3, 5, part("def"))).rejects.toMatchObject(
        { cause: { problem: "damaged" } },
      );
      // It starts over.
      expect(await setup.receive("a", 3, 5, part("de"))).toEqual({
        received: 0,
      });
      expect(sent).not.toContain("d");
    });

    it("sets it up once, however often it's asked", async () => {
      const setup = opening();
      await setup.receive("a", 0, 4, part("good"));
      await setup.prepare("file");
      const request = { world: "file", cast: [] };
      const asked = [setup.apply(request), setup.apply(request)];
      await new Promise((resolve) => setTimeout(resolve, 5));
      await Promise.all([...asked, setup.apply(request)]);
      expect(placed).toEqual(["game, untrusted", "done"]);
    });

    it("lets nothing take the world's place while it's being set up", async () => {
      const setup = opening();
      await setup.receive("a", 0, 4, part("good"));
      await setup.prepare("file");
      const done: string[] = [];
      const note = (what: string) => () =>
        done.push(
          `${what}, ${existsSync(path.join(app, "world/openclaw.json"))}`,
        );
      await Promise.all([
        setup.apply({ world: "file", cast: [] }).then(note("set up")),
        setup.prepare("cast-world").then(note("pick")),
        setup.receive("b", 0, 9, part("x")).then(note("file")),
      ]);
      expect(done.toSorted()).toEqual([
        "file, true",
        "pick, true",
        "set up, true",
      ]);
      await setup.cancelDownload();
    });

    it("doesn't set up a file that another page is still sending", async () => {
      const setup = opening();
      await setup.receive("a", 0, 4, part("good"));
      await setup.prepare("file");
      await setup.receive("b", 0, 4, part("go"));
      const start = setup.apply({ world: "file", cast: [] });
      const third = setup.receive("c", 0, 4, part("good"));
      await expect(start).rejects.toThrow("Another file is being opened.");
      expect(await third).toEqual({ received: 4 });
      expect(placed).toEqual([]);
      await setup.prepare("file");
    });

    it("says once why it couldn't be opened", async () => {
      const setup = opening();
      await setup.receive("a", 0, 3, part("bad")).catch(() => {});
      await expect(setup.prepare("file")).rejects.toThrow("damaged");
      sent = "";
      await setup.receive("a", 0, 4, part("good"));
      await expect(setup.prepare("file")).resolves.toMatchObject({
        id: "file",
      });
    });

    it("goes on with its game, paused, and says whether it is trusted", async () => {
      const setup = opening();
      await setup.receive("a", 0, 4, part("good"));
      await setup.prepare("file");
      await setup.apply({ world: "file", cast: [] });
      const kazusa = () => config().plugins.entries.kazusa.config;
      expect(placed).toEqual(["game, untrusted", "done"]);
      expect(kazusa()).toMatchObject({
        user: { id: "user:me", name: "Me", defaultCharacter: "bo" },
        stage: { cast: ["ann", "bo"] },
        world: { title: "My harbor" },
        clock: { speed: 0 },
      });
      rmSync(path.join(app, "world"), { recursive: true });

      const again = opening();
      await again.receive("a", 0, 4, part("good"));
      await again.prepare("file");
      await again.apply({ world: "file", cast: [], trusted: true });
      expect(placed.at(-2)).toBe("game, trusted");
    });
  });
});
