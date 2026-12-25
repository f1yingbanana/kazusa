import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLAY,
  worldGit,
} from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import { saveGame } from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";
import {
  checkLiveWorld,
  checkPublish,
  cloneWorld,
  downloadLiveWorld,
  downloadSize,
  isOffered,
  listWorlds,
  openFile,
  placeOpened,
  publishWorld,
  SOURCES,
  whichWorld,
  WORLD,
} from "./world.mjs";

const git = (dir, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgSign=false",
      ...args,
    ],
    { cwd: dir, encoding: "utf8" },
  ).trim();

const put = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

/** A published world `demo` with two releases, as its creator's repository. */
function published() {
  const repo = mkdtempSync(path.join(tmpdir(), "kazusa-demo-world-"));
  git(repo, "init", "--quiet", "--initial-branch=main");
  const release = (version, lore) => {
    put(
      path.join(repo, "package.json"),
      JSON.stringify({
        name: "demo-world",
        displayName: "Demo",
        version,
        kazusa: {},
      }),
    );
    put(path.join(repo, "shared/wiki/concepts/lore.md"), lore);
    put(path.join(repo, "workspaces/ami/SOUL.md"), "Ami.\n");
    put(path.join(repo, "workspaces/ami/stickers/happy.webp"), "\x00\x01");
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", `Release ${version}`);
    git(repo, "tag", `v${version}`);
  };
  release("0.1.0", "Old lore.\n");
  release("0.2.0", "New lore.\n");
  return repo;
}

/** A Kazusa copy whose sources list the published `demo`. */
function kazusa(source = published()) {
  const root = mkdtempSync(path.join(tmpdir(), "kazusa-world-"));
  put(
    path.join(root, SOURCES),
    JSON.stringify({ worlds: [{ id: "demo", provider: "git", url: source }] }),
  );
  return { root, source, live: path.join(root, WORLD) };
}

/** Where a picked world is cloned before it moves into `world/`. */
const cloning = (root) => path.join(root, WORLD, ".state/arriving/new");
/** The worlds in `old-worlds/`. */
const setAside = (root) => {
  const dir = path.join(root, "apps/kazusa/old-worlds");
  return existsSync(dir)
    ? readdirSync(dir).map((name) => path.join(dir, name))
    : [];
};

/** A release the creator tags with notes, as Publish will. */
function release(source, version, file = "shared/wiki/concepts/more.md") {
  put(path.join(source, file), `${version}\n`);
  const pkg = JSON.parse(readFileSync(path.join(source, "package.json")));
  put(path.join(source, "package.json"), JSON.stringify({ ...pkg, version }));
  git(source, "add", "-A");
  git(source, "commit", "--quiet", "-m", `Release ${version}`);
  git(source, "tag", "-a", `v${version}`, "-m", `${version}: more lore.`);
  return git(source, "rev-parse", "HEAD");
}

describe("listWorlds and cloneWorld", () => {
  it("lists worlds by their package.json, then clones the picked one's newest release into world/", async () => {
    const { root, source, live } = kazusa();
    const [peeked] = await listWorlds(root);
    expect(peeked).toMatchObject({
      id: "demo",
      downloaded: false,
      package: { name: "demo-world", version: "0.2.0" },
    });
    git(source, "commit", "--quiet", "--allow-empty", "-m", "Unreleased");
    const seen = [];
    await cloneWorld(root, "demo", (p) => seen.push(p));
    expect(git(live, "rev-parse", PLAY)).toBe(
      git(source, "rev-parse", "v0.2.0^{commit}"),
    );
    expect(git(live, "symbolic-ref", "HEAD")).toBe(`refs/heads/${PLAY}`);
    // The release alone: no other branch or tag, so nothing unreleased is
    // ever fetched. (A local path's clone links every object; over the network
    // only the release's history comes down.)
    expect(git(live, "for-each-ref", "--format=%(refname)")).toBe(
      ["refs/heads/play", "refs/tags/v0.2.0"].join("\n"),
    );
    expect(git(live, "config", "core.autocrlf")).toBe("false");
    expect(git(live, "config", "maintenance.auto")).toBe("false");
    // The machine's config and runtime state are local.
    put(path.join(live, "openclaw.json"), "{}");
    put(path.join(live, ".state/db.sqlite"), "db");
    expect(git(live, "status", "--porcelain")).toBe("");
    expect(existsSync(cloning(root))).toBe(false);
    const [listed] = await listWorlds(root);
    expect(listed).toMatchObject({ id: "demo", downloaded: true });
    // Picked again: already here.
    await cloneWorld(root, "demo");
    expect(git(live, "status", "--porcelain")).toBe("");
    await expect(cloneWorld(root, "elsewhere")).rejects.toThrow(
      "No world elsewhere is listed.",
    );
  });

  it("replaces another pick that wasn't set up, never a world that was", async () => {
    const { root, source, live } = kazusa();
    await cloneWorld(root, "demo");
    const other = published();
    put(
      path.join(root, SOURCES),
      JSON.stringify({
        worlds: [
          { id: "demo", provider: "git", url: source },
          { id: "other", provider: "git", url: other },
        ],
      }),
    );
    await cloneWorld(root, "other");
    expect(git(live, "remote", "get-url", "origin")).toBe(other);
    put(path.join(live, "openclaw.json"), "{}");
    await expect(cloneWorld(root, "demo")).rejects.toThrow(/set up already/);
  });

  it("lists a world cloned from a repository nobody listed, by its URL", async () => {
    const { root, source } = kazusa();
    await cloneWorld(root, "demo");
    put(path.join(root, SOURCES), JSON.stringify({ worlds: [] }));
    expect(await listWorlds(root)).toMatchObject([
      { id: source, downloaded: true, package: { name: "demo-world" } },
    ]);
    await expect(
      cloneWorld(root, "http://plain.example/w.git"),
    ).rejects.toThrow("No world http://plain.example/w.git is listed.");
  });

  it("shows the cover a world's package.json names, before and after it's downloaded", async () => {
    const { root, source } = kazusa();
    const pkg = JSON.parse(readFileSync(path.join(source, "package.json")));
    const named = (cover) => {
      put(
        path.join(source, "package.json"),
        JSON.stringify({ ...pkg, kazusa: { cover } }),
      );
      git(source, "commit", "--quiet", "-am", `Cover ${cover}`);
    };
    put(path.join(source, "shared/cover.webp"), "\x00\x01");
    git(source, "add", "-A");
    named("shared/cover.webp");
    release(source, "0.3.0");
    const cover = `data:image/webp;base64,${Buffer.from("\x00\x01").toString("base64")}`;
    expect(await listWorlds(root)).toMatchObject([
      { downloaded: false, cover },
    ]);
    await cloneWorld(root, "demo");
    expect(await listWorlds(root)).toMatchObject([{ downloaded: true, cover }]);
    // Only a picture inside the repository, links resolved.
    put(path.join(root, "secret.webp"), "secret");
    symlinkSync(
      path.join(root, "secret.webp"),
      path.join(root, WORLD, "shared/link.webp"),
    );
    const pkgFile = path.join(root, WORLD, "package.json");
    put(
      pkgFile,
      JSON.stringify({ ...pkg, kazusa: { cover: "shared/link.webp" } }),
    );
    expect((await listWorlds(root))[0]).not.toHaveProperty("cover");
    for (const outside of ["../cover.webp", "..\\cover.webp", "package.json"]) {
      named(outside);
      const [peeked] = await listWorlds(kazusa(source).root);
      expect(peeked).not.toHaveProperty("cover");
    }
  });

  it("clones a pasted URL of a listed world as that world, and refuses a repository that isn't one", async () => {
    const { root, source } = kazusa();
    expect(await cloneWorld(root, `${source}/`)).toBe("demo");
    const { root: other } = kazusa();
    const plain = mkdtempSync(path.join(tmpdir(), "kazusa-not-a-world-"));
    git(plain, "init", "--quiet", "--initial-branch=main");
    put(path.join(plain, "README.md"), "Not a world.\n");
    git(plain, "add", "-A");
    git(plain, "commit", "--quiet", "-m", "Readme");
    put(
      path.join(other, SOURCES),
      JSON.stringify({
        worlds: [{ id: "plain", provider: "git", url: plain }],
      }),
    );
    await expect(cloneWorld(other, "plain")).rejects.toThrow(
      "isn't a Kazusa world",
    );
    // A package.json that names itself but isn't one, either.
    put(
      path.join(plain, "package.json"),
      JSON.stringify({ name: "x", kazusa: null }),
    );
    git(plain, "add", "-A");
    git(plain, "commit", "--quiet", "-m", "Not quite");
    await expect(cloneWorld(other, "plain")).rejects.toThrow(
      "isn't a Kazusa world",
    );
    // A world that carries this machine's own config never lands.
    put(
      path.join(plain, "package.json"),
      JSON.stringify({ name: "x", kazusa: {} }),
    );
    put(path.join(plain, "openclaw.json"), "{}");
    git(plain, "add", "-A");
    git(plain, "commit", "--quiet", "-m", "Brings config");
    await expect(cloneWorld(other, "plain")).rejects.toThrow(
      "carries openclaw.json",
    );
    expect(existsSync(path.join(other, WORLD, ".git"))).toBe(false);
  });

  it("lists a world whose package.json can't be read with why, and the rest still", async () => {
    const { root } = kazusa();
    await cloneWorld(root, "demo");
    put(path.join(root, SOURCES), JSON.stringify({ worlds: [] }));
    put(path.join(root, WORLD, "package.json"), "{ not json");
    const [entry] = await listWorlds(root);
    expect(entry).toHaveProperty("error");
  });

  it("puts another pick in place of one that was never set up", async () => {
    const { root, live } = kazusa();
    await cloneWorld(root, "demo");
    put(path.join(live, "assets/cover.webp"), "cover");
    put(path.join(live, ".state/.env"), "mine");
    put(
      path.join(root, "apps/kazusa/starter/package.json"),
      JSON.stringify({ name: "starter", kazusa: {} }),
    );
    await cloneWorld(root, "starter");
    expect(readdirSync(live).toSorted()).toEqual([
      ".git",
      ".state",
      "package.json",
    ]);
    expect(readdirSync(path.join(live, ".state"))).toEqual([".env"]);
    // One that can't be downloaded leaves it as it was.
    await expect(
      cloneWorld(root, "https://127.0.0.1:1/none.git"),
    ).rejects.toThrow();
    expect(readdirSync(path.join(live, ".state"))).toEqual([".env"]);
    expect((await listWorlds(root)).at(-1)).toMatchObject({ id: "starter" });
    expect(await cloneWorld(root, "demo")).toBe("demo");
    expect(existsSync(path.join(live, "shared/wiki/concepts/lore.md"))).toBe(
      true,
    );
  });

  it("sets a world somebody played or edited aside instead of deleting it", async () => {
    const { root, live } = kazusa();
    put(
      path.join(root, "apps/kazusa/starter/package.json"),
      JSON.stringify({ name: "starter", kazusa: {} }),
    );
    const soul = "workspaces/ami/SOUL.md";
    await cloneWorld(root, "demo");
    await cloneWorld(root, "starter");
    await cloneWorld(root, "demo");
    expect(setAside(root)).toEqual([]);

    // Its `openclaw.json` was deleted, to get back to setup.
    put(path.join(live, "openclaw.json"), "{}");
    saveGame(worldGit(live), live, "refs/saves/one", { kind: "save" });
    rmSync(path.join(live, "openclaw.json"));
    await cloneWorld(root, "starter");
    const [played, ...others] = setAside(root);
    expect(others).toEqual([]);
    expect(
      git(played, "for-each-ref", "--format=%(refname)", "refs/saves/"),
    ).toBe("refs/saves/one");
    expect(existsSync(path.join(live, ".state/arriving"))).toBe(false);

    // Edited before it was ever set up.
    await cloneWorld(root, "demo");
    put(path.join(live, soul), "Ami, my way.\n");
    await cloneWorld(root, "starter");
    const [edited] = setAside(root).filter((dir) => dir !== played);
    expect(readFileSync(path.join(edited, soul), "utf8")).toBe(
      "Ami, my way.\n",
    );
    expect(readFileSync(path.join(played, soul), "utf8")).toBe("Ami.\n");
    expect(git(live, "status", "--porcelain")).toBe("");

    // When it can't be kept, the pick fails and nothing is lost.
    await cloneWorld(root, "demo");
    put(path.join(live, soul), "Ami, once more.\n");
    rmSync(path.join(root, "apps/kazusa/old-worlds"), { recursive: true });
    put(path.join(root, "apps/kazusa/old-worlds"), "In the way.");
    await expect(cloneWorld(root, "starter")).rejects.toThrow();
    expect(readFileSync(path.join(live, soul), "utf8")).toBe(
      "Ami, once more.\n",
    );
  }, 30_000);

  it("sets a played world's game aside with it, and leaves the next one none", async () => {
    const { root, live } = kazusa();
    put(
      path.join(root, "apps/kazusa/starter/package.json"),
      JSON.stringify({ name: "starter", kazusa: {} }),
    );
    await cloneWorld(root, "demo");
    const shared = path.join(live, ".state/state/openclaw.sqlite");
    mkdirSync(path.dirname(shared), { recursive: true });
    const db = new DatabaseSync(shared);
    db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE schema_meta (version INTEGER);
      INSERT INTO schema_meta VALUES (20);
      CREATE TABLE config_machine_state (state_key TEXT, value_json TEXT);
      INSERT INTO config_machine_state VALUES ('authProfiles.main', '{"key":"mine"}');
      CREATE TABLE cron_jobs (id TEXT);
      INSERT INTO cron_jobs VALUES ('bedtime');
      CREATE TABLE plugin_state_entries (plugin_id TEXT, namespace TEXT, entry_key TEXT, value_json TEXT);
      INSERT INTO plugin_state_entries VALUES
        ('kazusa', '@retained.models', 'primary', '{}'),
        ('kazusa', '@retained.clock', 'primary', '{"simTime":7}');`);
    const messages = ".state/kazusa/messages.sqlite";
    const agent = ".state/agents/ami/agent/openclaw-agent.sqlite";
    const mine = [
      ".state/.env",
      ".state/cache/x",
      ".state/kazusa/setup-progress.json",
    ];
    const theirs = [
      messages,
      agent,
      ".state/kazusa/sent-pictures/a.webp",
      ".state/kazusa/save-request.json",
      ".state/kazusa/something-new.json",
      "openclaw.json.bak",
    ];
    for (const file of [...mine, ...theirs]) put(path.join(live, file), file);

    // As a kill leaves one: its last words only in its log.
    const bo = ".state/agents/bo/agent/openclaw-agent.sqlite";
    const made = path.join(root, "bo.sqlite");
    const open = new DatabaseSync(made);
    open.exec(
      "PRAGMA journal_mode = WAL; CREATE TABLE said (it TEXT); INSERT INTO said VALUES ('hi')",
    );
    for (const suffix of ["", "-wal"])
      put(path.join(live, `${bo}${suffix}`), readFileSync(`${made}${suffix}`));
    open.close();

    // Still running: nothing goes.
    await expect(cloneWorld(root, "starter")).rejects.toThrow("still running");
    expect(setAside(root)).toEqual([]);
    db.close();
    for (const file of theirs)
      expect(existsSync(path.join(live, file))).toBe(true);

    await cloneWorld(root, "starter");
    const [played] = setAside(root);
    for (const file of theirs) {
      expect(readFileSync(path.join(played, file), "utf8")).toBe(file);
      expect(existsSync(path.join(live, file))).toBe(false);
    }
    for (const file of mine)
      expect(readFileSync(path.join(live, file), "utf8")).toBe(file);
    const rows = (dir) => {
      const read = new DatabaseSync(
        path.join(dir, ".state/state/openclaw.sqlite"),
      );
      const all = [
        "SELECT version AS it FROM schema_meta",
        "SELECT state_key AS it FROM config_machine_state",
        "SELECT id AS it FROM cron_jobs",
        "SELECT namespace AS it FROM plugin_state_entries",
      ].flatMap((sql) =>
        read
          .prepare(sql)
          .all()
          .map(({ it: one }) => one),
      );
      read.close();
      return all;
    };
    expect(rows(live)).toEqual([20, "authProfiles.main", "@retained.models"]);
    expect(rows(played)).toEqual([
      20,
      "authProfiles.main",
      "bedtime",
      "@retained.models",
      "@retained.clock",
    ]);

    expect(existsSync(path.join(played, `${bo}-wal`))).toBe(false);
    const moved = new DatabaseSync(path.join(played, bo));
    expect(moved.prepare("SELECT it FROM said").get().it).toBe("hi");
    moved.close();

    // This one was never played, so what is here is only the machine's.
    await cloneWorld(root, "demo");
    expect(setAside(root)).toEqual([played]);
    expect(rows(live)).toEqual([20, "authProfiles.main", "@retained.models"]);
  });

  it("stops asking a git server that never answers", async () => {
    const server = createServer(() => {});
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { root } = kazusa(`http://127.0.0.1:${server.address().port}/w.git`);
    const stop = new AbortController();
    server.once("request", () => stop.abort());
    await expect(
      cloneWorld(root, "demo", undefined, stop.signal),
    ).rejects.toThrow(/abort/i);
    server.closeAllConnections();
    server.close();
  }, 10_000);

  it("keeps what the machine already has in world/, such as the Gateway's token", async () => {
    const { root, live } = kazusa();
    put(path.join(live, ".state/.env"), "OPENCLAW_GATEWAY_TOKEN=t\n");
    put(path.join(live, "shared/half-copied.md"), "From a run that died.\n");
    await cloneWorld(root, "demo");
    expect(readFileSync(path.join(live, ".state/.env"), "utf8")).toContain(
      "OPENCLAW_GATEWAY_TOKEN",
    );
    expect(existsSync(path.join(live, "shared/half-copied.md"))).toBe(false);
    expect(git(live, "status", "--porcelain")).toBe("");
  });

  it("finishes an install that was cut short, whatever it had put in world/", async () => {
    const { root, source, live } = kazusa();
    put(path.join(source, "assets/cover.webp"), "cover");
    release(source, "0.3.0");
    // Parts of the same world and of another, without the `.git` that would
    // have come last.
    put(path.join(live, "assets/half.webp"), "half");
    put(path.join(live, "tools/other-world.mjs"), "stray");
    put(path.join(live, ".state/.env"), "mine");
    await cloneWorld(root, "demo");
    expect(git(live, "status", "--porcelain")).toBe("");
    expect(existsSync(path.join(live, "assets/cover.webp"))).toBe(true);
    expect(existsSync(path.join(live, "tools"))).toBe(false);
    expect(existsSync(path.join(live, ".state/.env"))).toBe(true);
    // Nobody can say whose they were, so they aren't deleted.
    const [stray] = setAside(root);
    expect(existsSync(path.join(stray, "tools/other-world.mjs"))).toBe(true);
  });

  it("opens a whole world's file in place of a pick, and lists it as its own", async () => {
    const { root, source, live } = kazusa();
    await cloneWorld(root, "demo");
    put(path.join(live, ".state/.env"), "OPENCLAW_GATEWAY_TOKEN=t\n");
    put(path.join(source, "shared/wiki/concepts/lore.md"), "Played.\n");
    put(
      path.join(source, ".state/kazusa/game.json"),
      JSON.stringify({
        settings: {},
        stores: {
          clock: [["primary", { simTime: 1 }]],
          desires: [["amy", {}]],
        },
      }),
    );
    put(path.join(source, ".state/kazusa/sent-pictures/a.gif"), "Theirs.");
    git(source, "add", "-A");
    git(
      source,
      "commit",
      "--quiet",
      "-m",
      "World file\n\nOrigin: https://git.example/demo.git",
    );
    git(source, "update-ref", "refs/kazusa/file/0.1.0", "HEAD");
    const made = path.join(source, "made.kazusa");
    git(source, "bundle", "create", "--quiet", made, "refs/kazusa/file/0.1.0");
    const open = (content) =>
      openFile(root, Readable.from([content]), content.length);
    const bytes = readFileSync(made);

    await expect(open(bytes.subarray(0, -20))).rejects.toThrow("damaged");
    expect((await listWorlds(root))[0]).toMatchObject({
      id: "demo",
      downloaded: true,
    });

    expect(await open(bytes)).toMatchObject({ id: "file" });
    expect(
      readFileSync(path.join(live, "shared/wiki/concepts/lore.md"), "utf8"),
    ).toBe("Played.\n");
    expect(readFileSync(path.join(live, ".state/.env"), "utf8")).toContain(
      "OPENCLAW_GATEWAY_TOKEN",
    );
    expect(existsSync(path.join(live, ".state/arriving"))).toBe(false);
    expect(await listWorlds(root)).toMatchObject([
      { id: "demo" },
      { id: "file", downloaded: true },
    ]);
    const commit = git(source, "rev-parse", "HEAD");
    expect(whichWorld(root)).toBe(commit);

    // A pick that is here already lets go of one that was cut short.
    await cloneWorld(root, "demo");
    expect(whichWorld(root)).toBe(git(live, "rev-parse", PLAY));
    put(path.join(live, ".state/arriving/.git/objects/pack/tmp_pack"), "big");
    await cloneWorld(root, "demo");
    expect(existsSync(path.join(live, ".state/arriving"))).toBe(false);
    await open(bytes);

    // Its game is put in place, and then setup fails.
    const stores = () => {
      const file = path.join(live, ".state/state/openclaw.sqlite");
      const db = new DatabaseSync(file, { readOnly: true });
      const rows = db
        .prepare("SELECT namespace FROM plugin_state_entries ORDER BY 1")
        .all();
      db.close();
      return rows.map(({ namespace }) => namespace);
    };
    const picture = path.join(live, ".state/kazusa/sent-pictures/a.gif");
    await expect(placeOpened(root, "b".repeat(40), true)).rejects.toMatchObject(
      { about: { problem: "replaced" } },
    );
    expect(existsSync(picture)).toBe(false);
    await placeOpened(root, commit, false);
    expect(stores()).toEqual(["@retained.clock", "@retained.desires"]);
    expect(existsSync(picture)).toBe(true);
    // Another is still a pick away, without anything of it.
    expect(await cloneWorld(root, "demo")).toBe("demo");
    expect(stores()).toEqual([]);
    expect(existsSync(picture)).toBe(false);
    // And so is another file, or this one again.
    await open(bytes);
    await placeOpened(root, commit, false);
    await open(bytes);
    expect(stores()).toEqual([]);
    await placeOpened(root, commit, false);
    expect(stores()).toHaveLength(2);
    expect(await cloneWorld(root, "demo")).toBe("demo");
    expect(readFileSync(path.join(live, ".state/.env"), "utf8")).toContain(
      "OPENCLAW_GATEWAY_TOKEN",
    );

    // Nothing opens over a set up world.
    put(path.join(live, "openclaw.json"), "{}");
    await expect(open(bytes)).rejects.toThrow("set up already");
  }, 20_000);

  // Windows ends a program without telling it.
  it.skipIf(process.platform === "win32")(
    "ends when it's stopped with more of a file on its way in",
    async () => {
      const app = path.join(kazusa().root, "apps/kazusa");
      const child = spawn(
        process.execPath,
        [path.resolve("scripts/world.mjs"), "open", "1000000"],
        { env: { ...process.env, KAZUSA_APP_DIR: app } },
      );
      const id = "a".repeat(40);
      child.stdin.write(
        `# v2 git bundle\n${id} refs/kazusa/file/0.0.1\n\nPACK\0\0\0\x02\0\0\0\x05`,
      );
      // How far it has got.
      await once(child.stdout, "data");
      child.stdin.on("error", () => {});
      child.stdin.write("\0".repeat(500_000));
      child.kill("SIGTERM");
      await once(child, "close");
      expect(existsSync(path.join(app, "world/.state/arriving"))).toBe(false);
    },
    10_000,
  );

  it("knows which addresses in a file are ones it offers itself", () => {
    const { root } = kazusa();
    put(
      path.join(root, "apps/kazusa/world-sources.json"),
      JSON.stringify({
        registries: ["https://worlds.example"],
        worlds: [
          { id: "demo", provider: "git", url: "https://git.example/demo.git" },
        ],
      }),
    );
    for (const address of [
      "https://github.com/f1yingbanana/kazusa-new-world.git",
      "https://git.example/demo.git",
      "https://worlds.example/worlds/1",
    ])
      expect(isOffered(root, address), address).toBe(true);
    for (const address of [
      "https://git.example/other.git",
      "https://worlds.example.evil.example/worlds/1",
      "https://worlds.example@evil.example/",
      "http://worlds.example/worlds/1",
    ])
      expect(isOffered(root, address), address).toBe(false);
  });

  it("leaves nothing when a clone fails", async () => {
    const { root, live } = kazusa(path.join(tmpdir(), "kazusa-nowhere-world"));
    await expect(cloneWorld(root, "demo")).rejects.toThrow();
    expect(readdirSync(live, { recursive: true })).toEqual([".state"]);
  });

  it("says why a world can't be listed", async () => {
    const { root } = kazusa(path.join(tmpdir(), "kazusa-nowhere-world"));
    const [listed] = await listWorlds(root);
    expect(listed).toMatchObject({ id: "demo", error: expect.any(String) });
  });
});

describe("checkLiveWorld and downloadLiveWorld", () => {
  it("finds a newer release without fetching it, then fetches only its tag", async () => {
    const { root, source, live } = kazusa();
    expect(await checkLiveWorld(root)).toEqual({ checked: false });
    await cloneWorld(root, "demo");
    const here = git(live, "rev-parse", PLAY);
    expect(await checkLiveWorld(root)).toMatchObject({
      current: { commit: here, version: "0.2.0" },
      latest: { version: "0.2.0" },
      newer: false,
    });
    const next = release(source, "0.3.0");
    git(source, "commit", "--quiet", "--allow-empty", "-m", "Unreleased");
    // Off GitHub: no size, no page.
    expect(await checkLiveWorld(root)).toEqual({
      checked: true,
      current: { commit: here, version: "0.2.0" },
      latest: { commit: next, version: "0.3.0", url: null },
      newer: true,
      downloaded: false,
    });
    const seen = [];
    await downloadLiveWorld(root, (p) => seen.push(p));
    expect(git(live, "rev-parse", "v0.3.0^{commit}")).toBe(next);
    // Only the release: not the work pushed after it, and the world unmoved.
    expect(() =>
      git(live, "cat-file", "-e", git(source, "rev-parse", "HEAD")),
    ).toThrow();
    expect(git(live, "rev-parse", PLAY)).toBe(here);
    expect(await checkLiveWorld(root)).toMatchObject({
      latest: { version: "0.3.0", notes: "0.3.0: more lore." },
      newer: true,
      downloaded: true,
    });
    // Taken, as `world_update` leaves it.
    git(live, "update-ref", `refs/heads/${PLAY}`, next);
    expect(await checkLiveWorld(root)).toMatchObject({
      current: { commit: next, version: "0.3.0" },
      newer: false,
    });
  });

  it("doesn't offer the version the world is on again when its tag moved", async () => {
    const { root, source, live } = kazusa();
    await cloneWorld(root, "demo");
    const here = git(live, "rev-parse", PLAY);
    // The creator re-releases 0.2.0 on another commit.
    git(source, "commit", "--quiet", "--allow-empty", "-m", "Redo");
    git(source, "tag", "-f", "v0.2.0");
    expect(await checkLiveWorld(root)).toMatchObject({
      current: { commit: here, version: "0.2.0" },
      latest: { version: "0.2.0" },
      newer: false,
    });
  });

  it("counts a release as downloaded only once its tag is here", async () => {
    const { root, source, live } = kazusa();
    await cloneWorld(root, "demo");
    const next = release(source, "0.3.0");
    // The commit, fetched some other way, without its tag.
    git(live, "fetch", "--quiet", "--no-tags", source, `${next}:refs/fetched`);
    expect(await checkLiveWorld(root)).toMatchObject({
      newer: true,
      downloaded: false,
    });
  });
});

describe("downloadSize", () => {
  it("counts what a release has that the world's commit lacks, once each", () => {
    const tree = (files) =>
      new Map(
        Object.entries(files).map(([file, [sha, size]]) => [
          file,
          { sha, size },
        ]),
      );
    const from = tree({
      "package.json": ["p1", 10],
      "shared/wiki/places/hub.md": ["h1", 100],
      "workspaces/ami/SOUL.md": ["s1", 50],
    });
    const chapter = new Map(from).set("package.json", { sha: "p3", size: 12 });
    expect(downloadSize(from, chapter)).toBe(12);
    const to = tree({
      "package.json": ["p2", 11],
      "shared/wiki/places/hub.md": ["h2", 120],
      "workspaces/ami/SOUL.md": ["s1", 50],
      "workspaces/ami/portraits/happy.webp": ["w1", 5000],
      "workspaces/bo/portraits/happy.webp": ["w1", 5000],
    });
    // The same picture twice is downloaded once.
    expect(downloadSize(from, to)).toBe(11 + 120 + 5000);
  });
});

describe("a registry", () => {
  let server;
  afterEach(() => {
    vi.unstubAllEnvs();
    server?.close();
    server = undefined;
  });

  /** What a creator types: a wrong code, then the right one. */
  async function* codes() {
    yield "nope";
    yield "AB12";
  }

  /**
   * A stand-in registry with one world, which loses its first answer to
   * `finish` and whose git isn't there for the first upload.
   */
  async function registry() {
    const folder = mkdtempSync(path.join(tmpdir(), "kazusa-registry-"));
    const repository = path.join(folder, "harbor");
    git(folder, "init", "--quiet", "--bare", "--initial-branch=main", "harbor");
    const seen = {
      started: [],
      finished: [],
      keys: 0,
      repository,
      world: null,
    };
    server = createServer(async (request, response) => {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = raw ? JSON.parse(raw) : undefined;
      const answer = (data) => response.end(JSON.stringify({ data }));
      const refuse = (status, code, message) => {
        response.statusCode = status;
        response.end(JSON.stringify({ error: { code, message } }));
      };
      const { pathname, searchParams } = new URL(request.url, seen.origin);
      const page = `${seen.origin}/me/harbor`;
      if (pathname === "/.well-known/kazusa-registry.json")
        return response.end(
          JSON.stringify({
            name: "Harbor Registry",
            "worlds.v1": "/worlds",
            "publish.v1": `${seen.origin}/publishes`,
          }),
        );
      if (pathname === "/worlds")
        return answer(
          seen.world && [null, page].includes(searchParams.get("page"))
            ? [seen.world]
            : [],
        );
      if (pathname === "/worlds/1")
        return seen.world ? answer(seen.world) : refuse(404, "gone", "Gone.");
      if (pathname === "/publishes") {
        seen.started.push(body);
        if (body.world === "gone") return refuse(404, "gone", "Gone.");
        return answer({ id: "1", secret: "s", page: `${seen.origin}/confirm` });
      }
      if (request.headers.authorization !== "Bearer s")
        return refuse(403, "not_yours", "No.");
      if (pathname.endsWith("/finish")) {
        seen.finished.push(body.commit);
        if (seen.finished.length === 1) return request.socket.destroy();
        const version = (seen.world?.version ?? 0) + 1;
        const main = git(repository, "rev-parse", "main");
        if (seen.world?.commit !== body.commit)
          seen.world = {
            id: "1",
            name: "Harbor",
            description: "By the sea.",
            author: "Me",
            cover: null,
            page,
            repository: `${seen.origin}/git/harbor`,
            version,
            commit: main,
          };
        return answer({ status: "reviewing", version, page });
      }
      if (body.code !== "AB12")
        return refuse(403, "kazusa_publish_code_wrong", "Wrong.");
      seen.keys++;
      answer({
        world: "1",
        repository: `${seen.origin}/git/${seen.keys === 1 ? "down" : "harbor"}`,
        key: "k",
        package: "harbor",
        version: (seen.world?.version ?? 0) + 1,
        parent: seen.world?.commit ?? null,
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    seen.origin = `http://127.0.0.1:${server.address().port}`;
    vi.stubEnv("KAZUSA_REGISTRIES", seen.origin);
    // Git reads its repositories off the disk.
    put(
      path.join(folder, ".gitconfig"),
      [
        `[url "${folder}/"]\n\tinsteadOf = ${seen.origin}/git/\n`,
        // As exact as the rule an upload has, which would win over the one above.
        `[url "${repository}"]\n\tinsteadOf = ${seen.origin}/git/harbor\n`,
        `\tpushInsteadOf = ${seen.origin}/git/harbor\n`,
      ].join(""),
    );
    vi.stubEnv("HOME", folder);
    return seen;
  }

  /** A world started from the starter, as setup leaves it. */
  async function started() {
    const { root, live } = kazusa();
    cpSync(
      path.join(import.meta.dirname, "../apps/kazusa/starter"),
      path.join(root, "apps/kazusa/starter"),
      { recursive: true },
    );
    await cloneWorld(root, "starter");
    const manifest = path.join(live, "package.json");
    const name = (displayName) =>
      put(
        manifest,
        JSON.stringify({
          ...JSON.parse(readFileSync(manifest, "utf8")),
          displayName,
        }),
      );
    return { root, live, name };
  }

  it("takes what its creator confirmed, then updates the same world", async () => {
    const seen = await registry();
    const { root, live, name } = await started();
    expect(checkPublish(root).problem).toBe("unnamed");
    name("Harbor");
    // A picture that says how it was made.
    const drawn = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "red" },
    })
      .withExif({ IFD0: { ImageDescription: "my address" } })
      .webp()
      .toBuffer();
    put(path.join(live, "shared/cover.webp"), drawn);
    put(path.join(live, "shared/wiki/characters/arona.md"), "# Arona\n");
    put(
      path.join(live, "workspaces/arona/MEMORY.md"),
      "# Arona\n\nI know the harbor.\n",
    );
    expect(checkPublish(root)).toMatchObject({
      problem: null,
      page: null,
      version: null,
    });
    const before = git(live, "rev-parse", PLAY);
    const progress = [];
    const page = `${seen.origin}/me/harbor`;
    await expect(
      publishWorld(root, { codes: codes() }, (at) => progress.push(at)),
    ).resolves.toEqual({ version: 1, listed: false, page });
    const url = `${seen.origin}/confirm`;
    expect(progress.slice(0, 2)).toEqual([
      { stage: "confirming", percent: 0, url },
      { stage: "confirming", percent: 0, url, wrong: true },
    ]);
    // The first upload failed, and the first answer was lost.
    expect(seen.keys).toBe(2);
    expect(seen.finished).toHaveLength(2);
    // Only stages the dialog has words for.
    expect(new Set(progress.map(({ stage }) => stage))).toEqual(
      new Set(["confirming", "sending", "checking"]),
    );
    expect(git(seen.repository, "rev-parse", "main")).toBe(seen.finished[0]);
    const cover = execFileSync("git", ["show", "main:shared/cover.webp"], {
      cwd: seen.repository,
    });
    expect((await sharp(cover).metadata()).exif).toBeUndefined();

    put(path.join(live, "shared/wiki/concepts/tides.md"), "# Tides\n");
    expect(checkPublish(root)).toMatchObject({ page, version: 1 });
    // Its own copy of the last version isn't needed to go on from it.
    git(live, "update-ref", "-d", "refs/kazusa/published");
    // Nor to keep what someone who has since lived in it was published knowing.
    put(path.join(live, "workspaces/arona/wiki/days/2026-10-24.md"), "A day");
    put(
      path.join(live, "workspaces/arona/MEMORY.md"),
      "# Arona\n\nA secret.\n",
    );
    await publishWorld(root, { codes: codes() }, () => {});
    expect(
      git(seen.repository, "show", "main:workspaces/arona/MEMORY.md"),
    ).toBe("# Arona\n\nI know the harbor.");
    expect(seen.started.map(({ world }) => world)).toEqual([null, "1"]);
    expect(git(seen.repository, "rev-parse", "main^")).toBe(seen.finished[0]);
    // The world itself stands where it did.
    expect(git(live, "rev-parse", PLAY)).toBe(before);

    // One that's gone from the registry starts again as a new world.
    git(live, "config", "kazusa.published.world", "gone");
    await publishWorld(root, { codes: codes() }, () => {});
    expect(seen.started.slice(-2).map(({ world }) => world)).toEqual([
      "gone",
      null,
    ]);
  }, 40_000);

  it("sends nothing made for a version that has since gone out", async () => {
    const seen = await registry();
    const { root, name } = await started();
    name("Harbor");
    // Out from another machine, while the first upload here fails.
    const other = (at) => {
      if (at.stage !== "sending") return;
      seen.world = { version: 1, commit: "a".repeat(40) };
    };
    await expect(publishWorld(root, { codes: codes() }, other)).rejects.toThrow(
      "from elsewhere",
    );
    expect(seen.keys).toBe(2);
    expect(git(seen.repository, "for-each-ref")).toBe("");
  }, 40_000);

  it("won't publish a world somebody else made", async () => {
    await registry();
    const { root } = kazusa();
    await cloneWorld(root, "demo");
    expect(checkPublish(root).problem).toBe("not-yours");
    await expect(publishWorld(root, {}, () => {})).rejects.toThrow("not-yours");
  });

  it("gives a world to start and later versions of it", async () => {
    const seen = await registry();
    const creator = await started();
    creator.name("Harbor");
    await publishWorld(creator.root, { codes: codes() }, () => {});

    const { root, live } = kazusa();
    const page = `${seen.origin}/me/harbor`;
    expect((await listWorlds(root)).at(-1)).toMatchObject({
      id: page,
      downloaded: false,
      package: { displayName: "Harbor" },
    });
    await expect(cloneWorld(root, `${page}/lore`)).rejects.toThrow(
      "Harbor Registry has no world at",
    );
    await expect(
      cloneWorld(root, `${seen.origin}/git/other.git`),
    ).rejects.not.toThrow("has no world at");
    await expect(cloneWorld(root, page)).resolves.toBe(page);
    await expect(cloneWorld(root, page)).resolves.toBe(page);
    // Another world of the same repository isn't this one.
    git(live, "config", "kazusa.installed.world", "2");
    await cloneWorld(root, page);
    expect(git(live, "config", "kazusa.installed.world")).toBe("1");
    expect(git(live, "rev-parse", PLAY)).toBe(seen.world.commit);
    const installed = {
      id: page,
      downloaded: true,
      package: { displayName: "Harbor", version: "1.0.0" },
    };
    expect((await listWorlds(root)).at(-1)).toMatchObject(installed);
    // Not one of those setup shows, or with nobody there to ask.
    vi.stubEnv("KAZUSA_REGISTRIES", "http://127.0.0.1:9");
    expect((await listWorlds(root)).at(-1)).toMatchObject(installed);
    vi.stubEnv("KAZUSA_REGISTRIES", seen.origin);
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      checked: true,
      current: { version: "1.0.0" },
      newer: false,
    });

    put(path.join(creator.live, "shared/wiki/concepts/tides.md"), "# Tides\n");
    await publishWorld(creator.root, { codes: codes() }, () => {});
    // Whatever else reaches its repository isn't a version.
    git(seen.repository, "tag", "v9.0.0", "main");
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      latest: { version: "2.0.0", commit: seen.world.commit },
      newer: true,
      downloaded: false,
    });
    await downloadLiveWorld(root, () => {});
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      newer: true,
      downloaded: true,
    });
    expect(git(live, "tag")).toBe("v1.0.0\nv2.0.0");

    // Going by its repository's address, it's still the same world.
    await expect(cloneWorld(root, seen.world.repository)).resolves.toBe(page);

    // A bad later version is refused, and the world stays as it is.
    const good = seen.world;
    const bad = published();
    git(bad, "push", "--quiet", "--force", seen.repository, "HEAD:main");
    seen.world = { ...good, version: 3, commit: git(bad, "rev-parse", "HEAD") };
    await expect(downloadLiveWorld(root, () => {})).rejects.toThrow(
      "This world can't be used",
    );
    expect(git(live, "tag")).toBe("v1.0.0\nv2.0.0");
    expect(git(live, "rev-parse", PLAY)).not.toBe(seen.world.commit);

    // Nor does it go by its repository's tags when its registry isn't known.
    seen.world = good;
    git(live, "config", "kazusa.installed.world", "");
    await expect(checkLiveWorld(root)).rejects.toThrow("record");
    git(live, "config", "kazusa.installed.world", "1");

    // Taken down, the copy here goes on as it is.
    seen.world = null;
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      latest: null,
      newer: false,
    });
  }, 40_000);

  it("never takes a registry's world for a repository nobody checks", async () => {
    const seen = await registry();
    const { root, live } = kazusa();
    seen.world = {
      id: "1",
      name: "Harbor",
      page: `${seen.origin}/me/harbor`,
      repository: `${seen.origin}/git/harbor`,
      version: 1,
      commit: "a".repeat(40),
    };
    expect((await listWorlds(root)).at(-1)?.id).toBe(seen.world.page);
    // One that leads to another site, or to a repository, isn't shown.
    for (const page of [
      "http://localhost:9/me/harbor",
      `${seen.origin}/git/other.git`,
    ]) {
      seen.world.page = page;
      expect((await listWorlds(root)).map(({ id }) => id)).not.toContain(page);
    }
    // Nor is one's page, while the registry doesn't answer.
    const page = "http://127.0.0.1:9/me/harbor";
    vi.stubEnv("KAZUSA_REGISTRIES", "not an address,http://127.0.0.1:9/");
    await expect(cloneWorld(root, page)).rejects.toThrow("Couldn't reach");
    expect(existsSync(path.join(live, "package.json"))).toBe(false);
  });

  it("refuses a version with what a world may not have", async () => {
    const seen = await registry();
    const bad = published();
    seen.world = {
      id: "1",
      name: "Harbor",
      page: `${seen.origin}/me/harbor`,
      repository: `${seen.origin}/git/harbor`,
      version: 1,
      commit: git(bad, "rev-parse", "HEAD"),
    };
    git(bad, "push", "--quiet", seen.repository, "HEAD:main");
    const { root, live } = kazusa();
    seen.world.id = " ";
    await expect(cloneWorld(root, seen.world.page)).rejects.toThrow(
      "in a way this Kazusa doesn't know",
    );
    seen.world.id = "1";
    await expect(cloneWorld(root, seen.world.page)).rejects.toThrow(
      "This world can't be used",
    );
    expect(existsSync(path.join(live, "package.json"))).toBe(false);
  });
});
