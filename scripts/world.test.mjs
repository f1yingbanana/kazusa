import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyUpdate } from "../apps/kazusa/plugins/kazusa/src/world-update/apply.ts";
import { planUpdate } from "../apps/kazusa/plugins/kazusa/src/world-update/plan.ts";
import { commitTree } from "../apps/kazusa/plugins/kazusa/src/world-update/tree.ts";
import {
  PLAY,
  registryEntry,
  standOn,
  worldGit,
} from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import {
  loadGame,
  saveGame,
} from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";
import { createSetup } from "../apps/web/lib/setup/setup.ts";
import {
  checkLiveWorld,
  checkPublish,
  cloneWorld,
  downloadLiveWorld,
  downloadSize,
  isOffered,
  listWorlds,
  liveSaves,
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

  /** Answers for the git repositories in `folder`, as git's own server does. */
  function serveGit(folder, request, response, pathname, search) {
    const backend = path.join(git(folder, "--exec-path"), "git-http-backend");
    const child = spawn(backend, {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: folder,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: pathname.slice("/git".length),
        QUERY_STRING: search.slice(1),
        REQUEST_METHOD: request.method,
        REMOTE_USER: "me",
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "",
        GIT_PROTOCOL: request.headers["git-protocol"] ?? "",
      },
    });
    child.stdin.on("error", () => {});
    request.pipe(child.stdin);
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("close", () => {
      const all = Buffer.concat(chunks);
      const end = all.indexOf("\r\n\r\n");
      for (const line of all.subarray(0, end).toString().split("\r\n")) {
        const [name, value] = line.split(": ");
        if (name === "Status") response.statusCode = Number.parseInt(value);
        else response.setHeader(name, value);
      }
      response.end(all.subarray(end + 4));
    });
  }

  /**
   * A stand-in registry with one world, which nobody finds there until it's
   * `listed`. It loses its first answer to `finish`, and its git isn't there
   * for the first upload. Until then its git wants the upload's key to fetch,
   * and always to push.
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
      listed: false,
    };
    const login = `Basic ${Buffer.from("x-access-token:k").toString("base64")}`;
    server = createServer(async (request, response) => {
      if (request.url.startsWith("/git/")) {
        const { pathname, search } = new URL(request.url, seen.origin);
        const isKeyed = request.headers.authorization === login;
        const isPush = (pathname + search).includes("git-receive-pack");
        if (!isKeyed && (isPush || !seen.listed)) {
          response.writeHead(401, { "WWW-Authenticate": "Basic" });
          return response.end();
        }
        return serveGit(folder, request, response, pathname, search);
      }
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
          seen.world &&
            seen.listed &&
            [null, page].includes(searchParams.get("page"))
            ? [seen.world]
            : [],
        );
      if (pathname === "/worlds/1")
        return seen.world && seen.listed
          ? answer(seen.world)
          : refuse(404, "gone", "Gone.");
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
            version: (seen.world?.version ?? 0) + 1,
            commit: main,
          };
        // Took it, and can't say so.
        if (seen.mute) return refuse(500, "down", "Down.");
        return answer({ status: seen.listed ? "released" : "reviewing", page });
      }
      if (body.code !== "AB12")
        return refuse(403, "kazusa_publish_code_wrong", "Wrong.");
      seen.keys++;
      answer({
        world: seen.answersFor ?? "1",
        repository: `${seen.origin}/git/${seen.keys === 1 || seen.isDown ? "down" : "harbor"}`,
        key: "k",
        package: "harbor",
        version: (seen.world?.version ?? 0) + 1,
        parent: seen.world?.commit ?? null,
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    seen.origin = `http://127.0.0.1:${server.address().port}`;
    vi.stubEnv("KAZUSA_REGISTRIES", seen.origin);
    put(
      path.join(folder, ".gitconfig"),
      [
        // The person's own sign-in, which isn't for here.
        '[credential]\n\thelper = "!f() { echo username=me; echo password=mine; }; f"\n',
        // Asked for while nothing here can answer.
        `[url "${folder}/other.git"]\n\tinsteadOf = ${seen.origin}/git/other.git\n`,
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
    expect((await checkPublish(root)).problem).toBe("unnamed");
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
    await expect(checkPublish(root)).resolves.toMatchObject({
      problem: null,
      page: null,
      version: null,
    });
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
    await expect(checkPublish(root)).resolves.toMatchObject({
      problem: null,
      page,
      version: 1,
    });
    // Someone who has since lived in it goes as they were published.
    put(path.join(live, "workspaces/arona/wiki/days/2026-10-24.md"), "A day");
    put(
      path.join(live, "workspaces/arona/MEMORY.md"),
      "# Arona\n\nA secret.\n",
    );
    // As it is from a file nobody vouched for: the console wears nobody here.
    git(live, "config", "kazusa.untrusted", "true");
    const manifest = path.join(live, "package.json");
    const { kazusa: own, ...rest } = JSON.parse(readFileSync(manifest, "utf8"));
    const { systemAgent, ...others } = own;
    put(manifest, JSON.stringify({ ...rest, kazusa: others }));
    await publishWorld(root, { codes: codes() }, () => {});
    expect(systemAgent).toBe("arona");
    expect(git(seen.repository, "show", "main:package.json")).toContain(
      '"systemAgent": "arona"',
    );
    expect(
      git(seen.repository, "show", "main:workspaces/arona/MEMORY.md"),
    ).toBe("# Arona\n\nI know the harbor.");
    expect(seen.started.map(({ world }) => world)).toEqual([null, "1"]);
    expect(git(seen.repository, "rev-parse", "main^")).toBe(seen.finished[0]);
    // The world stands on it, its game as it was.
    expect(git(live, "rev-parse", PLAY)).toBe(seen.world.commit);
    expect(
      readFileSync(path.join(live, "workspaces/arona/MEMORY.md"), "utf8"),
    ).toContain("A secret.");
    for (seen.listed of [false, true])
      await expect(checkLiveWorld(root)).resolves.toMatchObject({
        current: { version: "2.0.0" },
        newer: false,
      });

    // One that's gone from the registry starts again as a new world.
    git(live, "config", "kazusa.published.world", "gone");
    seen.world = null;
    await publishWorld(root, { codes: codes() }, () => {});
    expect(seen.started.slice(-2).map(({ world }) => world)).toEqual([
      "gone",
      null,
    ]);
    // The old one's versions would be taken for later ones of the new.
    expect(git(live, "tag")).toBe("v1.0.0");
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

  it("marks nothing in a world that took its place while the code is awaited", async () => {
    await registry();
    const { root, live, name } = await started();
    name("Harbor");
    async function* late() {
      renameSync(live, `${live}-before`);
      await cloneWorld(root, "starter");
      git(live, "tag", "v0.5.0");
      yield "AB12";
    }
    await expect(
      publishWorld(root, { codes: late() }, () => {}),
    ).rejects.toThrow("changed meanwhile");
    expect(git(live, "tag")).toBe("v0.5.0");
    expect(registryEntry(worldGit(live), "published")).toBeUndefined();
  }, 40_000);

  it("won't publish a world somebody else made", async () => {
    await registry();
    const { root } = kazusa();
    await cloneWorld(root, "demo");
    expect((await checkPublish(root)).problem).toBe("not-yours");
    await expect(publishWorld(root, {}, () => {})).rejects.toThrow("not-yours");
  });

  const TIDES = "shared/wiki/concepts/tides.md";
  const MOON = "shared/wiki/concepts/moon.md";
  const MEMORY = "workspaces/arona/MEMORY.md";

  /** Two machines with one creator's world: made on `first`, `second` a copy. */
  async function twoMachines() {
    const seen = await registry();
    const first = await started();
    first.name("Harbor");
    put(path.join(first.live, "shared/wiki/characters/arona.md"), "# Arona\n");
    put(path.join(first.live, MEMORY), "# Arona\n\nI know the harbor.\n");
    await publishWorld(first.root, { codes: codes() }, () => {});
    seen.listed = true;
    const second = kazusa();
    await cloneWorld(second.root, seen.world.page);
    return { seen, first, second };
  }

  it("goes on from a fresh copy of its creator's own world", async () => {
    const { seen, first, second } = await twoMachines();
    await expect(checkPublish(second.root)).resolves.toMatchObject({
      problem: null,
      page: seen.world.page,
      version: 1,
    });
    put(path.join(second.live, TIDES), "# Tides\n");
    // Played with there, who knows what they were published knowing.
    put(path.join(second.live, "workspaces/arona/wiki/days/2027-01-01.md"), "");
    put(path.join(second.live, MEMORY), "# Arona\n\nA secret.\n");
    await expect(
      publishWorld(second.root, { codes: codes() }, () => {}),
    ).resolves.toMatchObject({ version: 2 });
    expect(seen.started.at(-1).world).toBe("1");
    expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
    expect(git(seen.repository, "show", `main:${MEMORY}`)).toBe(
      "# Arona\n\nI know the harbor.",
    );
    expect((await checkPublish(second.root)).version).toBe(2);
    await expect(checkLiveWorld(second.root)).resolves.toMatchObject({
      newer: false,
    });

    // The first machine, behind now, would take the tides away again.
    put(path.join(first.live, MOON), "# Moon\n");
    await expect(checkPublish(first.root)).resolves.toMatchObject({
      problem: "behind",
      version: 1,
      behind: { version: 2, commit: seen.world.commit, changed: null },
    });
    await expect(publishWorld(first.root, {}, () => {})).rejects.toThrow(
      "behind",
    );
    await expect(checkLiveWorld(first.root)).resolves.toMatchObject({
      latest: { version: "2.0.0" },
      newer: true,
    });
    await downloadLiveWorld(first.root, () => {});
    // What `world_update` does.
    const repo = worldGit(first.live);
    const theirs = commitTree(repo, seen.world.commit);
    const plan = planUpdate(first.live, theirs, commitTree(repo, PLAY), {
      layout: "keep",
    });
    expect(plan.changes.filter(({ conflicts }) => conflicts?.length)).toEqual(
      [],
    );
    applyUpdate(first.live, theirs, plan);
    standOn(repo, seen.world.commit);
    const report = path.join(
      first.live,
      ".state/kazusa/world-update/report.json",
    );
    put(report, "{}");
    expect((await checkPublish(first.root)).problem).toBe("updating");
    rmSync(report);
    await publishWorld(first.root, { codes: codes() }, () => {});
    expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
    expect(git(seen.repository, "show", `main:${MOON}`)).toBe("# Moon");
    expect(seen.world.version).toBe(3);
  }, 40_000);

  it("finds out it's behind before anything is sent, if not before", async () => {
    const { seen, second } = await twoMachines();
    const newest = { ...seen.world, version: 2, commit: "a".repeat(40) };
    // Out from the other machine while its creator types the code.
    async function* late() {
      seen.world = newest;
      yield "AB12";
    }
    const sent = git(seen.repository, "rev-parse", "main");
    await expect(
      publishWorld(second.root, { codes: late() }, () => {}),
    ).rejects.toThrow("Version 2 was published from elsewhere");
    expect(git(seen.repository, "rev-parse", "main")).toBe(sent);
  }, 40_000);

  it("never makes a new world of somebody else's copy", async () => {
    const { seen, second } = await twoMachines();
    // Whoever isn't its creator gets no code from the registry.
    async function* none() {}
    await expect(
      publishWorld(second.root, { codes: none() }, () => {}),
    ).rejects.toThrow("Cancelled");
    git(second.live, "config", "kazusa.installed.world", "gone");
    const asked = seen.started.length;
    await expect(
      publishWorld(second.root, { codes: codes() }, () => {}),
    ).rejects.toThrow("page is gone");
    expect(seen.started.slice(asked).map(({ world }) => world)).toEqual([
      "gone",
    ]);
    // Nor is it for another registry to take.
    git(
      second.live,
      "config",
      "kazusa.installed.registry",
      "https://b.example",
    );
    expect((await checkPublish(second.root)).problem).toBe("not-yours");
  }, 40_000);

  it("goes on from a version whose answer never came", async () => {
    const { seen, first } = await twoMachines();
    seen.mute = true;
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toThrow("Down.");
    seen.mute = false;
    expect(seen.world.version).toBe(2);
    expect((await checkPublish(first.root)).problem).toBeNull();
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).resolves.toMatchObject({ version: 3 });
  }, 40_000);

  it("goes out without a newer version's changes only when told of that one", async () => {
    const { seen, first, second } = await twoMachines();
    put(path.join(second.live, TIDES), "# Tides\n");
    put(path.join(second.live, MEMORY), "# Arona\n\nI know the tides.\n");
    await publishWorld(second.root, { codes: codes() }, () => {});
    put(path.join(first.live, MOON), "# Moon\n");
    // Played with here, who goes as this world last had them.
    put(path.join(first.live, "workspaces/arona/wiki/days/2027-01-01.md"), "");
    const { behind } = await checkPublish(first.root);
    // Another one comes out while the code is awaited.
    async function* late() {
      put(path.join(second.live, "shared/wiki/concepts/fog.md"), "# Fog\n");
      await publishWorld(second.root, { codes: codes() }, () => {});
      yield "AB12";
    }
    await expect(
      publishWorld(
        first.root,
        { codes: late(), over: behind.commit },
        () => {},
      ),
    ).rejects.toMatchObject({ about: { problem: "behind", version: 3 } });
    const third = seen.world.commit;
    expect(git(seen.repository, "rev-parse", "main")).toBe(third);
    await expect(
      publishWorld(first.root, { over: behind.commit }, () => {}),
    ).rejects.toMatchObject({ about: { problem: "behind", version: 3 } });

    const again = await checkPublish(first.root);
    expect(again.behind).toEqual({ version: 3, commit: third, changed: 3 });
    await expect(
      publishWorld(first.root, { codes: codes(), over: third }, () => {}),
    ).resolves.toMatchObject({ version: 4 });
    expect(git(seen.repository, "rev-parse", "main^")).toBe(third);
    const files = git(seen.repository, "ls-tree", "-r", "--name-only", "main");
    expect(files).toContain(MOON);
    expect(files).not.toMatch(/tides|fog/);
    expect(git(seen.repository, "show", `main:${MEMORY}`)).toBe(
      "# Arona\n\nI know the harbor.",
    );
    expect(await checkPublish(first.root)).toMatchObject({
      problem: null,
      behind: null,
      version: 4,
    });
    expect((await checkLiveWorld(first.root)).newer).toBe(false);
  }, 40_000);

  it("asks again when what went without a newer version never went out", async () => {
    const { seen, first, second } = await twoMachines();
    put(path.join(second.live, TIDES), "# Tides\n");
    put(path.join(second.live, MEMORY), "# Arona\n\nI know the tides.\n");
    await publishWorld(second.root, { codes: codes() }, () => {});
    put(path.join(first.live, "workspaces/arona/wiki/days/2027-01-01.md"), "");
    put(path.join(first.live, "shared/wiki/concepts/fog.md"), "# Fog\n");
    const theirs = seen.world.commit;
    const cancelled = async () => {
      const controller = new AbortController();
      await expect(
        publishWorld(
          first.root,
          { codes: codes(), over: theirs },
          // Before git runs, so it never gets there first.
          ({ stage }) => stage === "sending" && controller.abort(),
          controller.signal,
        ),
      ).rejects.toThrow();
      expect(seen.world.version).toBe(2);
      expect((await checkPublish(first.root)).behind).toMatchObject({
        version: 2,
      });
    };
    await cancelled();
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toMatchObject({ about: { problem: "behind", version: 2 } });
    await cancelled();
    // It did go out this time, though nobody heard.
    seen.mute = true;
    await expect(
      publishWorld(first.root, { codes: codes(), over: theirs }, () => {}),
    ).rejects.toThrow("Down.");
    seen.mute = false;
    expect(seen.world.version).toBe(3);
    expect(git(seen.repository, "show", `main:${MEMORY}`)).toBe(
      "# Arona\n\nI know the harbor.",
    );
    expect((await checkPublish(first.root)).behind).toBeNull();
    // Somebody else's one page on top of it counts as one.
    await update(second);
    put(path.join(second.live, MOON), "# Moon\n");
    await publishWorld(second.root, { codes: codes() }, () => {});
    await downloadLiveWorld(first.root, () => {});
    expect((await checkPublish(first.root)).behind).toMatchObject({
      version: 4,
      changed: 1,
    });
  }, 60_000);

  it("takes a picture changed elsewhere over the original of the one it sent", async () => {
    const seen = await registry();
    const first = await started();
    first.name("Harbor");
    const photo = (background, orientation = 6) =>
      sharp({ create: { width: 8, height: 6, channels: 3, background } })
        .withMetadata({ orientation })
        .withExifMerge({ IFD3: { GPSLatitudeRef: "N" } })
        .jpeg()
        .toBuffer();
    const [cover, avatar] = ["shared/cover.jpg", "shared/avatar.jpg"];
    const own = await photo("red");
    put(path.join(first.live, cover), own);
    put(path.join(first.live, avatar), own);
    await publishWorld(first.root, { codes: codes() }, () => {});
    seen.listed = true;
    const second = kazusa();
    await cloneWorld(second.root, seen.world.page);
    put(path.join(second.live, cover), await photo("blue"));
    await publishWorld(second.root, { codes: codes() }, () => {});

    const repo = worldGit(first.live);
    await downloadLiveWorld(first.root, () => {});
    const theirs = commitTree(repo, seen.world.commit);
    const plan = planUpdate(first.live, theirs, commitTree(repo, PLAY), {
      layout: "keep",
    });
    expect(
      plan.changes
        .filter(({ path: file }) => file.startsWith("shared/"))
        .map(({ path: file, outcome }) => [file, outcome]),
    ).toEqual([[cover, "updated"]]);
    applyUpdate(first.live, theirs, plan);
    const taken = readFileSync(path.join(first.live, cover));
    expect((await sharp(taken).stats()).dominant.b).toBeGreaterThan(200);
    // What nobody changed stays as it was, location and all.
    expect(readFileSync(path.join(first.live, avatar)).equals(own)).toBe(true);
  }, 40_000);

  it("goes out with the character its creator plays, whom others can play", async () => {
    const seen = await registry();
    const { root, live, name } = await started();
    const page = "shared/wiki/characters/sensei.md";
    put(path.join(live, page), "---\nname: Sensei\n---\n\nRuns Schale.\n");
    put(path.join(live, "workspaces/sensei/MEMORY.md"), "# Sensei\n");
    const config = { user: { id: "user:sensei", name: "Sensei" } };
    put(
      path.join(live, "openclaw.json"),
      JSON.stringify({ plugins: { entries: { kazusa: { config } } } }),
    );
    const manifest = path.join(live, "package.json");
    const own = JSON.parse(readFileSync(manifest, "utf8"));
    put(
      manifest,
      JSON.stringify({
        ...own,
        kazusa: { ...own.kazusa, defaultUserCharacter: "sensei", config },
      }),
    );
    name("Harbor");
    await publishWorld(root, { codes: codes() }, () => {});
    seen.listed = true;
    expect(git(seen.repository, "show", `main:${page}`)).toContain(
      "Runs Schale.",
    );
    const copy = kazusa();
    await cloneWorld(copy.root, seen.world.page);
    const setup = createSetup(
      path.join(copy.root, "apps/kazusa"),
      { saved: async () => [], set: async () => {} },
      { list: async () => [], download: async () => {} },
    );
    await expect(setup.prepare(seen.world.page)).resolves.toMatchObject({
      defaultUserCharacter: "sensei",
      characters: [{ id: "arona" }, { id: "sensei", name: "Sensei" }],
    });
    // The next person starts as themselves.
    const { kazusa: sent } = JSON.parse(
      readFileSync(path.join(copy.live, "package.json"), "utf8"),
    );
    expect(sent.config.user).toEqual({ id: "user:player", name: "Player" });
  }, 40_000);

  /** Saves `first`'s game, then adds a page and publishes it as version 2. */
  async function saved({ live }) {
    const repo = worldGit(live);
    const config = { user: { id: "user:me", name: "Me" } };
    put(
      path.join(live, "openclaw.json"),
      JSON.stringify({ plugins: { entries: { kazusa: { config } } } }),
    );
    const ref = "refs/saves/older";
    saveGame(repo, live, ref, { kind: "save" });
    return {
      load: () => loadGame(repo, live, ref),
      page: () => put(path.join(live, TIDES), "# Tides\n"),
    };
  }

  /** Takes the newest version as `world_update` does, and finishes. */
  async function update({ root, live }) {
    const repo = worldGit(live);
    const { latest } = await checkLiveWorld(root);
    await downloadLiveWorld(root, () => {});
    const theirs = commitTree(repo, latest.commit);
    applyUpdate(
      live,
      theirs,
      planUpdate(live, theirs, commitTree(repo, PLAY), { layout: "keep" }),
    );
    standOn(repo, latest.commit);
  }

  it.each([
    ["the code is awaited", ({ wrong }) => wrong],
    ["the files are gathered", ({ stage }) => stage === "sending"],
    ["it is sent", ({ stage, percent }) => stage === "sending" && percent],
    ["the registry takes it", ({ stage }) => stage === "checking"],
  ])(
    "undoes nothing when an older save is loaded while %s",
    async (_, isThen) => {
      const { seen, first } = await twoMachines();
      const save = await saved(first);
      save.page();
      const stood = git(first.live, "rev-parse", PLAY);
      let loaded = false;
      let sent = false;
      const load = (at) => {
        sent ||= at.percent > 0;
        if (loaded || !isThen(at)) return;
        loaded = true;
        save.load();
      };
      const publish = publishWorld(first.root, { codes: codes() }, load);
      await publish.catch(({ message }) =>
        expect(message).toContain("changed meanwhile"),
      );
      expect(loaded).toBe(true);
      // Before anything was sent, nothing is; after that, it's out.
      expect(seen.world.version).toBe(sent ? 2 : 1);
      if (!sent) return;
      // It has none of what went out, so it doesn't stand on it.
      expect(git(first.live, "rev-parse", PLAY)).toBe(stood);
      expect((await checkPublish(first.root)).problem).toBe("behind");
      await update(first);
      await publishWorld(first.root, { codes: codes() }, () => {});
      expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
    },
    40_000,
  );

  it("isn't stopped by locks a power cut left", async () => {
    const { first } = await twoMachines();
    const save = await saved(first);
    const old = new Date(Date.now() - 11 * 60_000);
    const lock = (name, at) => {
      const file = path.join(first.live, ".git", `${name}.lock`);
      put(file, "");
      if (at) utimesSync(file, at, at);
      return file;
    };
    const left = [
      ...["refs/kazusa/sent", "refs/kazusa/publishing", "refs/heads/play"],
      ...["refs/saves/older", "refs/tags/v2.0.0", "HEAD", "index", "config"],
    ];
    for (const name of left) lock(name, old);
    // Somebody may be running git.
    const held = lock("refs/heads/mine");
    // A folder that git deletes as it's looked through can't be read either.
    const gone = path.join(first.live, ".git/refs/gone");
    mkdirSync(gone, { mode: 0 });
    expect(worldGit(first.live)).toBeDefined();
    rmdirSync(gone);
    save.load();
    expect(existsSync(held)).toBe(true);
    for (const name of left) lock(name, old);
    // A long load has its own, and Saves asks how it's going all the while.
    const index = path.join(first.live, ".git/index.lock");
    const request = (phase) =>
      put(
        path.join(first.live, ".state/kazusa/save-request.json"),
        JSON.stringify({ op: "load", phase }),
      );
    request("loading");
    liveSaves(first.root);
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toThrow();
    expect(existsSync(index)).toBe(true);
    request("done");
    liveSaves(first.root);
    expect(existsSync(index)).toBe(true);
    first.name("Harbor");
    await publishWorld(first.root, { codes: codes() }, () => {});
    expect((await checkPublish(first.root)).version).toBe(2);
  }, 40_000);

  it("undoes nothing when one is loaded after an answer that never came", async () => {
    const { seen, first } = await twoMachines();
    const save = await saved(first);
    save.page();
    seen.mute = true;
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toThrow("Down.");
    seen.mute = false;
    expect((await checkPublish(first.root)).problem).toBeNull();
    save.load();
    expect((await checkPublish(first.root)).problem).toBe("behind");
    await update(first);
    expect(readFileSync(path.join(first.live, TIDES), "utf8")).toBe(
      "# Tides\n",
    );
  }, 40_000);

  it("undoes nothing when an update is taken while the code is awaited", async () => {
    const { seen, first, second } = await twoMachines();
    async function* late() {
      put(path.join(second.live, TIDES), "# Tides\n");
      await publishWorld(second.root, { codes: codes() }, () => {});
      await update(first);
      yield "AB12";
    }
    await expect(
      publishWorld(first.root, { codes: late() }, () => {}),
    ).rejects.toThrow("changed meanwhile");
    expect(seen.world.version).toBe(2);
    // Nothing is left in the way of the next try.
    await publishWorld(first.root, { codes: codes() }, () => {});
    expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
  }, 40_000);

  it("can be updated to a version nobody is shown yet", async () => {
    const seen = await registry();
    const first = await started();
    first.name("Harbor");
    git(first.live, "tag", "v3.0.0", PLAY);
    const save = await saved(first);
    save.page();
    seen.mute = true;
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toThrow("Down.");
    seen.mute = false;
    save.load();
    first.name("Harbor");
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toMatchObject({ about: { problem: "behind", version: 1 } });
    await expect(checkPublish(first.root)).resolves.toMatchObject({
      problem: "behind",
      behind: { version: 1 },
    });
    await expect(checkLiveWorld(first.root)).resolves.toMatchObject({
      latest: { version: "1.0.0" },
      newer: true,
      downloaded: true,
    });
    await update(first);
    await publishWorld(first.root, { codes: codes() }, () => {});
    expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
  }, 40_000);

  it("can be updated to one from elsewhere that nobody is shown", async () => {
    const { seen, first, second } = await twoMachines();
    put(path.join(second.live, TIDES), "# Tides\n");
    await publishWorld(second.root, { codes: codes() }, () => {});
    seen.listed = false;
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toMatchObject({ about: { problem: "behind", version: 2 } });
    await update(first);
    await publishWorld(first.root, { codes: codes() }, () => {});
    expect(git(seen.repository, "show", `main:${TIDES}`)).toBe("# Tides");
  }, 40_000);

  it("offers no tag of its creator's as an update after a failed upload", async () => {
    const seen = await registry();
    const { root, live, name } = await started();
    name("Harbor");
    const later = git(live, "commit-tree", `${PLAY}^{tree}`, "-m", "Later");
    git(live, "tag", "v3.0.0", later);
    seen.isDown = true;
    await expect(
      publishWorld(root, { codes: codes() }, () => {}),
    ).rejects.toThrow();
    expect(seen.world).toBeNull();
    await expect(checkLiveWorld(root)).resolves.toMatchObject({ latest: null });
    expect((await checkPublish(root)).problem).toBeNull();
    expect(git(live, "rev-parse", `refs/kazusa/own/tags/v3.0.0/${later}`)).toBe(
      later,
    );
  }, 40_000);

  it("takes no answer for another world", async () => {
    const { seen, first } = await twoMachines();
    seen.answersFor = "2";
    await expect(
      publishWorld(first.root, { codes: codes() }, () => {}),
    ).rejects.toThrow("taken for another world");
    expect(git(first.live, "config", "kazusa.published.world")).toBe("1");
  }, 40_000);

  it("keeps the history its creator made by hand", async () => {
    const seen = await registry();
    const { root, live, name } = await started();
    name("Harbor");
    git(live, "commit", "--quiet", "--all", "--message", "By hand");
    git(live, "tag", "v0.5.0");
    const own = git(live, "rev-parse", PLAY);
    await publishWorld(root, { codes: codes() }, () => {});
    expect(git(live, "rev-parse", PLAY)).toBe(seen.world.commit);
    expect(git(live, "tag")).toBe("v1.0.0");
    const kept = git(live, "for-each-ref", "--format=%(objectname)");
    expect(kept.split("\n").filter((id) => id === own)).toHaveLength(2);
  }, 40_000);

  it("keeps a tag its creator made when its world starts again as new", async () => {
    const seen = await registry();
    const { root, live, name } = await started();
    name("Harbor");
    const made = git(live, "commit-tree", `${PLAY}^{tree}`, "-m", "By hand");
    git(live, "tag", "v1.0.0", made);
    await publishWorld(root, { codes: codes() }, () => {});
    const sent = git(live, "rev-parse", "v1.0.0");
    expect(sent).not.toBe(made);
    // The world is gone there, and its v1.0.0 is set aside as well.
    git(live, "config", "kazusa.published.world", "gone");
    seen.world = null;
    await publishWorld(root, { codes: codes() }, () => {});
    const aside = git(
      live,
      "for-each-ref",
      "--format=%(objectname)",
      "refs/kazusa/own/tags/v1.0.0/",
    );
    expect(aside.split("\n").toSorted()).toEqual([made, sent].toSorted());
  }, 40_000);

  it("gives a world to start and later versions of it", async () => {
    const seen = await registry();
    const creator = await started();
    creator.name("Harbor");
    await publishWorld(creator.root, { codes: codes() }, () => {});

    const { root, live } = kazusa();
    expect((await listWorlds(root)).map(({ id }) => id)).not.toContain(
      seen.world.page,
    );
    seen.listed = true;
    const page = `${seen.origin}/me/harbor`;
    expect((await listWorlds(root)).at(-1)).toMatchObject({
      id: page,
      downloaded: false,
      package: { displayName: "Harbor" },
    });
    await expect(cloneWorld(root, `${page}/lore`)).rejects.toThrow(
      "There's no world at",
    );
    await expect(
      cloneWorld(root, `${seen.origin}/git/other.git`),
    ).rejects.not.toThrow("no world at");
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

    // Taken down, the copy here goes on with what it has.
    seen.listed = false;
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      latest: { version: "2.0.0", url: null },
      downloaded: true,
    });
    await downloadLiveWorld(root, () => {});
    git(live, "tag", "--delete", "v2.0.0");
    await expect(checkLiveWorld(root)).resolves.toMatchObject({
      latest: null,
      newer: false,
    });
  }, 40_000);

  it("never takes a registry's world for a repository nobody checks", async () => {
    const seen = await registry();
    const { root, live } = kazusa();
    seen.listed = true;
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
    seen.listed = true;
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
