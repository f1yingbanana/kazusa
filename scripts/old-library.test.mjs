import { execFileSync } from "node:child_process";
import {
  chmodSync,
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
import {
  findGit,
  repoGit,
} from "../apps/kazusa/plugins/kazusa/src/world/git.ts";
import { cloneRelease } from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import { saveGame } from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";
import { setAside } from "../apps/kazusa/plugins/kazusa/src/world/old-worlds.ts";
import { clearLibrary } from "./old-library.mjs";

/** Makes `old-worlds/` a disk of its own, with so much free. */
const disk = vi.hoisted(() => ({
  isAnother: false,
  isFull: false,
  /** A name nothing is renamed to. */
  refuses: undefined,
}));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original();
  const isIn = (file) => String(file).includes("old-worlds");
  return {
    ...fs,
    rename: (from, to) =>
      disk.refuses && String(to).endsWith(disk.refuses)
        ? Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" }))
        : disk.isAnother && isIn(from) !== isIn(to)
          ? Promise.reject(Object.assign(new Error("EXDEV"), { code: "EXDEV" }))
          : fs.rename(from, to),
  };
});
vi.mock("node:fs", async (original) => {
  const fs = await original();
  return {
    ...fs,
    statfsSync: (dir) =>
      disk.isFull ? { bavail: 1, bsize: 1 } : fs.statfsSync(dir),
  };
});

const git = (dir, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const put = (file, content) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
};

const SOUL = "workspaces/ami/SOUL.md";
let root;
let app;
let library;
let demo;

beforeEach(async () => {
  disk.isAnother = false;
  disk.isFull = false;
  disk.refuses = undefined;
  root = mkdtempSync(path.join(tmpdir(), "kazusa-library-"));
  app = path.join(root, "apps/kazusa");
  library = path.join(app, "library");
  demo = path.join(library, "demo");
  mkdirSync(library, { recursive: true });
  put(path.join(app, "install.json"), "{}");
  const source = path.join(root, "source");
  put(path.join(source, "package.json"), '{"name":"demo","kazusa":{}}');
  put(path.join(source, SOUL), "Ami.\n");
  git(source, "init", "--quiet", "--initial-branch=main");
  git(source, "add", "-A");
  git(source, "commit", "--quiet", "-m", "Release");
  git(source, "tag", "-a", "v1.0.0", "-m", "Notes");
  await cloneRelease(findGit(root), source, "v1.0.0", demo);
});

const kept = () => {
  const dir = path.join(app, "old-worlds");
  return existsSync(dir) ? readdirSync(dir) : [];
};

describe("clearLibrary", () => {
  it("deletes a world nobody had picked, and one it hadn't finished with", async () => {
    // Finder's, and a file that went missing: neither is anybody's work.
    put(path.join(demo, "shared/.DS_Store"), "");
    put(path.join(library, ".DS_Store"), "");
    rmSync(path.join(demo, SOUL));
    put(path.join(library, ".deleting/shared/a.webp"), "a");
    expect(await clearLibrary(root)).toEqual([]);
    expect(readdirSync(app)).toEqual([]);
    expect(await clearLibrary(root)).toEqual([]);
  });

  it.each([
    [
      "played and saved",
      () => {
        const world = path.join(app, "world");
        renameSync(demo, world);
        put(path.join(world, "openclaw.json"), "{}");
        saveGame(repoGit(findGit(root), world), world, "refs/saves/one", {
          kind: "save",
        });
        rmSync(path.join(world, "openclaw.json"));
        renameSync(world, demo);
      },
    ],
    ["edited", () => put(path.join(demo, SOUL), "Ami, my way.\n")],
    ["added to", () => put(path.join(demo, "shared/new.md"), "Mine.\n")],
    ["added to where git doesn't look", () => put(path.join(demo, "a"), "")],
    [
      "staged",
      () => {
        put(path.join(demo, SOUL), "Ami, my way.\n");
        git(demo, "add", "-A");
      },
    ],
    [
      "staged, then changed back",
      () => {
        put(path.join(demo, SOUL), "Ami, my way.\n");
        git(demo, "add", "-A");
        put(path.join(demo, SOUL), "Ami.\n");
      },
    ],
    ...["--assume-unchanged", "--skip-worktree"].map((hidden) => [
      `edited, but ${hidden}`,
      () => {
        git(demo, "update-index", hidden, SOUL);
        put(path.join(demo, SOUL), "Ami, my way.\n");
      },
    ]),
    [
      "edited outside a sparse checkout",
      () => {
        git(demo, "sparse-checkout", "set", "shared");
        put(path.join(demo, SOUL), "Ami, my way.\n");
      },
    ],
    [
      "stashed",
      () => {
        put(path.join(demo, SOUL), "Ami, my way.\n");
        git(demo, "stash", "--quiet");
      },
    ],
    [
      "committed to",
      () => git(demo, "commit", "--quiet", "--allow-empty", "-m", "Mine"),
    ],
    [
      "committed to, then put back",
      () => {
        git(demo, "commit", "--quiet", "--allow-empty", "-m", "Mine");
        git(demo, "reset", "--quiet", "--hard", "HEAD^");
      },
    ],
    [
      "committed to on no branch",
      () => {
        git(demo, "checkout", "--quiet", "--detach");
        git(demo, "commit", "--quiet", "--allow-empty", "-m", "Mine");
      },
    ],
    [
      "broken",
      () => {
        put(path.join(demo, SOUL), "Ami, my way.\n");
        writeFileSync(path.join(demo, ".git/HEAD"), "");
      },
    ],
    [
      "without its git",
      () => rmSync(path.join(demo, ".git"), { recursive: true }),
    ],
  ])("keeps a world that was %s", async (_, change) => {
    change();
    const soul = readFileSync(path.join(demo, SOUL), "utf8");
    const had = readdirSync(demo, { recursive: true }).length;
    // One set aside the same minute stays as it is.
    put(path.join(library, "other/notes.md"), "Theirs.");
    const now = await clearLibrary(root);
    expect(now).toHaveLength(2);
    expect(now.map((dir) => path.basename(dir)).toSorted()).toEqual(
      kept().toSorted(),
    );
    const [here] = now.filter((dir) => existsSync(path.join(dir, SOUL)));
    expect(readFileSync(path.join(here, SOUL), "utf8")).toBe(soul);
    expect(readdirSync(here, { recursive: true })).toHaveLength(had);
    expect(existsSync(library)).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "keeps a world with a folder it can't read",
    async () => {
      put(path.join(demo, "shared/mine/notes.md"), "Mine.");
      chmodSync(path.join(demo, "shared/mine"), 0);
      const [into] = await clearLibrary(root);
      chmodSync(path.join(into, "shared/mine"), 0o700);
      expect(
        readFileSync(path.join(into, "shared/mine/notes.md"), "utf8"),
      ).toBe("Mine.");
    },
  );

  it("runs nothing that a world's own git asks for", async () => {
    const ran = path.join(root, "ran");
    const hook = path.join(demo, ".git/hooks/post-index-change");
    put(hook, `#!/bin/sh\ntouch "${ran}"\n`);
    chmodSync(hook, 0o755);
    git(demo, "config", "core.fsmonitor", hook);
    expect(await clearLibrary(root)).toEqual([]);
    expect(existsSync(ran)).toBe(false);
  });

  it("copies worlds to another disk whole, two at a time too", async () => {
    disk.isAnother = true;
    const other = path.join(library, "other");
    for (const dir of [demo, other])
      for (let n = 0; n < 40; n++) put(path.join(dir, `shared/${n}`), dir);
    const made = await Promise.all(
      [demo, other].map((dir) => setAside(app, dir, readdirSync(dir))),
    );
    expect([demo, other].map((dir) => existsSync(dir))).toEqual([false, false]);
    for (const [at, dir] of [demo, other].entries())
      for (let n = 0; n < 40; n++)
        expect(readFileSync(path.join(made[at], `shared/${n}`), "utf8")).toBe(
          dir,
        );
    expect(kept().toSorted()).toEqual(
      made.map((dir) => path.basename(dir)).toSorted(),
    );
  });

  it("leaves a world whole when a copy can't be put in its place", async () => {
    disk.refuses = "package.json";
    const names = readdirSync(demo).toSorted();
    await expect(
      setAside(app, demo, [".git"], ["package.json"]),
    ).rejects.toThrow("EIO");
    expect(readdirSync(demo).toSorted()).toEqual(names);
    expect(kept()).toEqual([]);
  });

  it("fills no disk with a world that has no room there", async () => {
    disk.isAnother = true;
    disk.isFull = true;
    put(path.join(demo, SOUL), "Ami, my way.\n");
    expect(await clearLibrary(root)).toEqual([]);
    expect(kept()).toEqual([]);
    expect(git(demo, "status", "--porcelain")).toBe(`M ${SOUL}`);
  });

  it("clears what a copy cut short left", async () => {
    put(path.join(app, "old-worlds/.DS_Store"), "");
    mkdirSync(path.join(app, "old-worlds/world-1"));
    put(path.join(app, "old-worlds/world-1.copying/a"), "a");
    // Somebody's own folder of that name stays.
    put(path.join(app, "old-worlds/world-2/.copying/a"), "a");
    await clearLibrary(root);
    expect(kept()).toEqual([".DS_Store", "world-2"]);
    expect(readdirSync(path.join(app, "old-worlds/world-2"))).toEqual([
      ".copying",
    ]);
  });

  it("keeps every world when there is no git to ask", async () => {
    // One beside Kazusa that can't run. Which git a folder has is asked once.
    const elsewhere = `${root}-without-git`;
    renameSync(root, elsewhere);
    mkdirSync(path.join(elsewhere, "git"));
    const now = await clearLibrary(elsewhere);
    expect(now).toHaveLength(1);
    expect(readFileSync(path.join(now[0], SOUL), "utf8")).toBe("Ami.\n");
    expect(existsSync(path.join(elsewhere, "apps/kazusa/library"))).toBe(false);
  });

  it("leaves a world where it is when it can't be moved", async () => {
    put(path.join(demo, SOUL), "Ami, my way.\n");
    put(path.join(app, "old-worlds"), "In the way.");
    expect(await clearLibrary(root)).toEqual([]);
    expect(readFileSync(path.join(demo, SOUL), "utf8")).toBe("Ami, my way.\n");
  });
});
