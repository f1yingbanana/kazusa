import { execFileSync } from "node:child_process";
import {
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
import { beforeEach, describe, expect, it } from "vitest";
import {
  findGit,
  repoGit,
} from "../apps/kazusa/plugins/kazusa/src/world/git.ts";
import { cloneRelease } from "../apps/kazusa/plugins/kazusa/src/world/repo.ts";
import { saveGame } from "../apps/kazusa/plugins/kazusa/src/world/saves.ts";
import { clearLibrary } from "./old-library.mjs";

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

const setAside = () => {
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
    const kept = await clearLibrary(root);
    expect(kept).toHaveLength(2);
    expect(kept.map((dir) => path.basename(dir)).toSorted()).toEqual(
      setAside().toSorted(),
    );
    const [here] = kept.filter((dir) => existsSync(path.join(dir, SOUL)));
    expect(readFileSync(path.join(here, SOUL), "utf8")).toBe(soul);
    expect(readdirSync(here, { recursive: true })).toHaveLength(had);
    expect(existsSync(library)).toBe(false);
  });

  it("keeps every world when there is no git to ask", async () => {
    // One beside Kazusa that can't run. Which git a folder has is asked once.
    const elsewhere = `${root}-without-git`;
    renameSync(root, elsewhere);
    mkdirSync(path.join(elsewhere, "git"));
    const kept = await clearLibrary(elsewhere);
    expect(kept).toHaveLength(1);
    expect(readFileSync(path.join(kept[0], SOUL), "utf8")).toBe("Ami.\n");
    expect(existsSync(path.join(elsewhere, "apps/kazusa/library"))).toBe(false);
  });

  it("leaves a world where it is when it can't be moved", async () => {
    put(path.join(demo, SOUL), "Ami, my way.\n");
    put(path.join(app, "old-worlds"), "In the way.");
    expect(await clearLibrary(root)).toEqual([]);
    expect(readFileSync(path.join(demo, SOUL), "utf8")).toBe("Ami, my way.\n");
  });
});
