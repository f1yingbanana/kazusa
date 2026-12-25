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
    here: async () => here ?? null,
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
  const createSetupHere = (
    dir: string,
    catalog: Catalog = folderCatalog(dir),
  ) => createSetup(dir, store, catalog);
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

  it("downloads a world once for a page that asks again", async () => {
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
    const first = setup.prepare("cast-world");
    const again = setup.prepare("cast-world");
    await vi.waitFor(() => expect(downloads).toBe(1));
    finish();
    await expect(again).resolves.toMatchObject({ downloaded: true });
    await first;
    expect(downloads).toBe(1);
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

    // Once done, another request changes nothing, and is told so if it was
    // for another world.
    const before = readFileSync(path.join(app, "world/openclaw.json"), "utf8");
    await setup.apply({ world: "cast-world", cast: ["bo"] });
    await expect(
      setup.apply({ world: "starter", cast: ["bo"] }),
    ).rejects.toMatchObject({ cause: { problem: "set-up" } });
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
      here: async () => null,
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
    const live = () => path.join(app, "world");
    const isSetUp = () => existsSync(path.join(live(), "openclaw.json"));
    const at = () => {
      const file = path.join(live(), ".git/at");
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    };
    /** Which worlds' games were put in place, and how. */
    let placed: string[];
    /** Who is changing `world/` now, and what is held up until it's let go. */
    let busy: string[];
    let held: Map<string, () => void>;
    let holding: Set<string>;
    const letGo = (what: string) => {
      holding.delete(what);
      held.get(what)?.();
      held.delete(what);
    };

    /** Changes `world/`, alone, once nothing holds `what` up. */
    async function change<T>(
      what: string,
      signal: AbortSignal | undefined,
      write: () => T,
    ): Promise<T> {
      busy.push(what);
      expect(busy).toEqual([what]);
      try {
        if (holding.has(what))
          await new Promise<void>((resolve) => {
            held.set(what, resolve);
            signal?.addEventListener("abort", () => resolve());
          });
        signal?.throwIfAborted();
        return write();
      } finally {
        busy.pop();
      }
    }
    /** Puts a world in `world/`; a `commit` is a file's. */
    const put = (id: string, commit?: string) => {
      expect(isSetUp()).toBe(false);
      rmSync(live(), { recursive: true, force: true });
      cpSync(path.join(app, "worlds/cast-world"), live(), { recursive: true });
      write(path.join(live(), ".git/at"), commit ?? id);
      if (commit)
        write(
          path.join(live(), ".git/kazusa-opened.json"),
          JSON.stringify({ commit }),
        );
    };

    /** Two listed worlds, and files by what is in them. */
    const opening = (more: Partial<Catalog> = {}) =>
      createSetupHere(app, {
        list: async () =>
          ["harbor", "kivotos"].map((id) => ({
            id,
            downloaded: at() === id,
            package: readPackage(path.join(app, "worlds/cast-world")),
          })),
        here: async () => at(),
        download: (id, _progress, signal) =>
          change(`pick ${id}`, signal, () => {
            if (at() !== id) put(id);
          }),
        open: async (input, _bytes, _progress, signal) => {
          let sent = "";
          signal.addEventListener("abort", () => input.destroy());
          for await (const chunk of input) sent += String(chunk);
          if (sent === "bad") throw new Error("That file is damaged.");
          return change(`open ${sent}`, signal, () => {
            put("file", sent);
            return { cover: "data:cover" };
          });
        },
        place: (commit, trusted) =>
          change(`place ${commit}`, undefined, () => {
            expect(at()).toBe(commit);
            placed.push(`${commit}, ${trusted ? "" : "un"}trusted`);
            return {
              user: { id: "user:me", name: "Me", defaultCharacter: "bo" },
              stage: { cast: ["ann", "bo"] },
              world: { title: commit },
            };
          }),
        placed: async () => {},
        ...more,
      });
    type Opening = ReturnType<typeof opening>;
    async function* part(text: string) {
      yield Buffer.from(text);
    }
    /** What a page does with a file, all of it at once. */
    async function open(setup: Opening, text: string, id = text) {
      await setup.receive(id, 0, text.length, part(text));
      return setup.prepare("file", id);
    }
    const start = (setup: Opening, world: string, trusted?: boolean) =>
      setup.apply(
        ["harbor", "kivotos"].includes(world)
          ? { world, cast: [] }
          : { world: "file", file: world, trusted, cast: [] },
      );
    const replaced = { cause: { problem: "replaced" } };
    /** How something ends: what its page is told, if it fails. */
    const ending = (doing: Promise<unknown>) =>
      doing.then(
        () => "done",
        (error: Error) =>
          (error.cause as { problem: string } | undefined)?.problem ??
          error.message,
      );

    beforeEach(() => {
      placed = [];
      busy = [];
      held = new Map();
      holding = new Set();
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
      const picked = setup.prepare("file", "a");
      expect(await setup.receive("a", 8, 11, part("ijk"))).toEqual({
        received: 11,
      });
      expect(await picked).toMatchObject({
        id: "file",
        downloaded: true,
        cover: "data:cover",
        file: { commit: "abcdefghijk" },
      });
      // Asked again, since the answer was cut off.
      expect(await setup.prepare("file", "a")).toEqual(await picked);
    });

    it("goes on with a part sent again while the first one hangs", async () => {
      const setup = opening();
      await setup.receive("a", 0, 6, part("abc"));
      let late: (() => void) | undefined;
      async function* hangs() {
        yield Buffer.from("d");
        await new Promise<void>((resolve) => (late = resolve));
        yield Buffer.from("e");
      }
      const first = setup.receive("a", 3, 6, hangs());
      await vi.waitFor(() => expect(late).toBeTruthy());
      // From where the page last knew of: it's told how much is here.
      expect(await setup.receive("a", 3, 6, part("zz"))).toEqual({
        received: 4,
      });
      expect(await setup.receive("a", 4, 6, part("ef"))).toEqual({
        received: 6,
      });
      late!();
      expect(await first).toEqual({ received: 6 });
      expect((await setup.prepare("file", "a")).file?.commit).toBe("abcdef");
    });

    it("lets a newer one take its place, once", async () => {
      const setup = opening();
      await setup.receive("a", 0, 6, part("abc"));
      const waiting = ending(setup.prepare("file", "a"));
      await setup.receive("b", 0, 6, part("uvw"));
      expect(await waiting).toBe("replaced");
      await expect(setup.receive("a", 3, 6, part("def"))).rejects.toMatchObject(
        replaced,
      );
      // Nor is its page given the other one.
      await expect(setup.prepare("file", "a")).rejects.toMatchObject(replaced);
      expect(await setup.receive("b", 3, 6, part("xyz"))).toEqual({
        received: 6,
      });
      expect((await setup.prepare("file", "b")).file?.commit).toBe("uvwxyz");
    });

    it("tells its page when a pick took its place, and lets the pick be", async () => {
      const setup = opening();
      await setup.receive("a", 0, 6, part("abc"));
      await setup.prepare("harbor");
      await expect(setup.receive("a", 3, 6, part("def"))).rejects.toMatchObject(
        replaced,
      );
      expect(at()).toBe("harbor");
      // Nor does one that was all here answer for a world that is gone.
      await open(setup, "abc");
      await setup.prepare("harbor");
      await expect(setup.prepare("file", "a")).rejects.toMatchObject(replaced);
    });

    it("takes no more of it than was announced", async () => {
      const setup = opening();
      await setup.receive("a", 0, 5, part("abc"));
      const damaged = { cause: { problem: "damaged" } };
      await expect(setup.receive("a", 3, 5, part("def"))).rejects.toMatchObject(
        damaged,
      );
      await expect(setup.prepare("file", "a")).rejects.toMatchObject(damaged);
      expect((await open(setup, "abcde", "b")).file?.commit).toBe("abcde");
    });

    it("says why it couldn't be opened, to its page alone", async () => {
      const setup = opening();
      await setup.receive("a", 0, 3, part("bad"));
      await expect(setup.prepare("file", "a")).rejects.toThrow("damaged");
      await expect(open(setup, "good")).resolves.toMatchObject({ id: "file" });
    });

    it("gives up on one that nothing more comes of", async () => {
      vi.useFakeTimers();
      try {
        const setup = opening();
        await setup.receive("a", 0, 9, part("abc"));
        const waiting = ending(setup.prepare("file", "a"));
        await vi.advanceTimersByTimeAsync(14 * 60_000);
        await setup.receive("a", 3, 9, part("def"));
        await vi.advanceTimersByTimeAsync(14 * 60_000);
        expect(await setup.receive("a", 6, 9, part("g"))).toEqual({
          received: 7,
        });
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        expect(await waiting).toBe("");
      } finally {
        vi.useRealTimers();
      }
    });

    it("goes on with its game, paused, and says whether it is trusted", async () => {
      const setup = opening();
      await open(setup, "good");
      await start(setup, "good");
      expect(placed).toEqual(["good, untrusted"]);
      expect(config().plugins.entries.kazusa.config).toMatchObject({
        user: { id: "user:me", name: "Me", defaultCharacter: "bo" },
        stage: { cast: ["ann", "bo"] },
        world: { title: "good" },
        clock: { speed: 0 },
      });
      rmSync(live(), { recursive: true });

      const again = opening();
      await open(again, "good");
      await start(again, "good", true);
      expect(placed.at(-1)).toBe("good, trusted");
    });

    it("sets it up once, however often it's asked", async () => {
      const setup = opening();
      await open(setup, "good");
      holding.add("place good");
      const asked = [start(setup, "good"), start(setup, "good")];
      await vi.waitFor(() => expect(held.size).toBe(1));
      asked.push(start(setup, "good"));
      letGo("place good");
      await Promise.all(asked);
      await start(setup, "good");
      expect(placed).toEqual(["good, untrusted"]);
    });

    it("counts a tick for the file it was given to alone", async () => {
      const setup = opening();
      await open(setup, "mine");
      await open(setup, "theirs");
      await expect(start(setup, "mine", true)).rejects.toMatchObject(replaced);
      expect(placed).toEqual([]);
      expect(isSetUp()).toBe(false);
      // The page that opened it goes on.
      await start(setup, "theirs");
      expect(placed).toEqual(["theirs, untrusted"]);
    });

    it("starts without waiting for a file that another page is sending", async () => {
      const setup = opening();
      await open(setup, "mine");
      await setup.receive("b", 0, 9, part("x"));
      await start(setup, "mine");
      expect(placed).toEqual(["mine, untrusted"]);
      await expect(setup.receive("b", 1, 9, part("y"))).rejects.toMatchObject(
        replaced,
      );
    });

    it("writes no config over a world that came from somewhere else", async () => {
      const setup = opening({
        place: async () => {
          write(path.join(live(), ".git/at"), "another");
          return {};
        },
      });
      await open(setup, "mine");
      await expect(start(setup, "mine")).rejects.toMatchObject(replaced);
      expect(isSetUp()).toBe(false);
    });

    /**
     * Everything that can meet: what it holds `world/` for, and how it's asked
     * for on a page of its own. "mine" was opened before.
     */
    const MEET = {
      "a pick": ["pick harbor", (setup: Opening) => setup.prepare("harbor")],
      "a file": ["open theirs", (setup: Opening) => open(setup, "theirs")],
      "Start on the file": [
        "place mine",
        (setup: Opening) => start(setup, "mine", true),
      ],
      "Start on a listed world": [
        "pick harbor",
        (setup: Opening) => start(setup, "harbor"),
      ],
    } as const;
    type Kind = keyof typeof MEET;
    const kinds = Object.keys(MEET) as Kind[];
    const ENDS_AT = {
      "a pick": "harbor",
      "a file": "theirs",
      "Start on the file": "mine",
      "Start on a listed world": "harbor",
    } as const;

    it.each(kinds.flatMap((a) => kinds.map((b) => [a, b] as const)))(
      "keeps to one world when %s is met by %s",
      async (a, b) => {
        const setup = opening();
        await open(setup, "mine");
        const [holds, first] = MEET[a];
        const [, second] = MEET[b];
        holding.add(holds);
        const one = ending(first(setup));
        await vi.waitFor(() => expect(held.size).toBe(1));
        const other = ending(second(setup));
        letGo(holds);

        const firstStarts = a.startsWith("Start");
        const secondStarts = b.startsWith("Start");
        // Both pages wait for the same, but a file is sent anew.
        const same = a === "a file" ? ["replaced", "done"] : ["done", "done"];
        const differ = firstStarts ? ["done", "set-up"] : ["replaced", "done"];
        expect([await one, await other]).toEqual(a === b ? same : differ);
        expect(at()).toBe(ENDS_AT[firstStarts ? a : b]);
        expect(isSetUp()).toBe(firstStarts || secondStarts);
        expect(placed).toEqual(
          [a, b].includes("Start on the file") && at() === "mine"
            ? ["mine, trusted"]
            : [],
        );
        expect(busy).toEqual([]);
        expect(setup.downloads()).toEqual({ progress: null });
      },
    );

    it("lets a pick go on when the Start before it failed", async () => {
      const setup = opening({
        place: () =>
          change("place mine", undefined, () => {
            throw new Error("no");
          }),
      });
      await open(setup, "mine");
      holding.add("place mine");
      const started = ending(start(setup, "mine"));
      await vi.waitFor(() => expect(held.size).toBe(1));
      const first = ending(setup.prepare("kivotos"));
      const last = setup.prepare("harbor");
      letGo("place mine");
      expect(await started).toBe("no");
      expect(await first).toBe("replaced");
      await last;
      expect(at()).toBe("harbor");
    });
  });
});
