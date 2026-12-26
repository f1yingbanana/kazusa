import { execFileSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findGit, repoGit, text, type Git } from "./git.ts";
import {
  checkReleased,
  includesChanged,
  includesOf,
  overLimit,
  releaseRule,
} from "./release-files.ts";

let world: string;
let git: Git;

const MANIFEST = {
  name: "harbor",
  displayName: "Harbor",
  version: "1.0.0",
  repository: { type: "git", url: "https://example.com/harbor.git" },
  private: true,
  kazusa: { config: { user: { id: "user:player", name: "Player" } } },
};

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), "kazusa-released-"));
  execFileSync("git", ["init", "--quiet"], { cwd: world });
  git = repoGit(findGit("/nowhere")!, world);
  put("package.json", JSON.stringify(MANIFEST));
  put("shared/wiki/characters/ana.md", "# Ana\n");
  put("workspaces/ana/avatar.webp", "picture");
  put("workspaces/ana/stickers/stickers.json", '{"outfits":{"a":"b"}}');
});
afterEach(() => rmSync(world, { recursive: true, force: true }));

function put(file: string, content: string): void {
  const full = path.join(world, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function commit(): string {
  git(["add", "--all"]);
  const tree = text(git, ["write-tree"]);
  return text(git, [
    "-c",
    "user.name=a",
    "-c",
    "user.email=a@example.com",
    "commit-tree",
    tree,
    "-m",
    "1",
  ]);
}

const check = (): void => checkReleased(git, commit());

/** Has the world's `package.json` say this under `kazusa` too. */
const say = (kazusa: object): void =>
  put(
    "package.json",
    JSON.stringify({ ...MANIFEST, kazusa: { ...MANIFEST.kazusa, ...kazusa } }),
  );

describe("checkReleased", () => {
  it("takes a world made of what one may have", () => {
    expect(check).not.toThrow();
  });

  it("takes its own code, skills, player and anything else in its folders", () => {
    say({
      config: { user: { id: "user:sensei", name: "Sensei" } },
      plugins: {
        allow: ["bake"],
        load: { paths: ["./shared/code"] },
        entries: { bake: { enabled: true, config: { ovens: 2 } } },
      },
    });
    for (const file of [
      "shared/code/index.ts",
      "shared/code/openclaw.plugin.json",
      "shared/skills/bake/SKILL.md",
      "shared/skills/bake/bake.py",
      "shared/memory-vectors.sqlite",
      "shared/music/calm.mp3",
      "shared/wiki/notes.txt",
      "workspaces/ana/skills/a/SKILL.md",
      "workspaces/ana/SOUL.md",
      "workspaces/ana/wiki/INDEX.md",
    ])
      put(file, "a");
    expect(check).not.toThrow();
  });

  it.each([
    ["./shared"],
    ["./shared/../.state"],
    ["./shared/.code"],
    ["/shared/code"],
    ["../code"],
    ["@openclaw/code"],
  ])("refuses a plugin at %s", (folder) => {
    say({ plugins: { load: { paths: [folder] } } });
    expect(check).toThrow("package.json");
  });

  it("refuses another setting of Kazusa's own, however it's put", () => {
    say({ plugins: { entries: { kazusa: { config: { memory: {} } } } } });
    expect(check).toThrow("package.json");
  });

  it.each([
    ["shared/openclaw.json", "{}"],
    ["shared/openclaw.json.bak", "{}"],
    ["shared/stats.json", "{}"],
    ["shared/chats.sqlite", "chats"],
    ["workspaces/ana/chats.db-wal", "chats"],
    ["workspaces/ana/Voice/voice.json", '{"path":"/etc"}'],
    ["openclaw.json", "{}"],
    [".state/openclaw.sqlite", "chats"],
    ["workspaces/ana/.agents/skills/a/SKILL.md", "# A"],
    ["workspaces/ana/wiki/days/2026-10-24.md", "# A day"],
    ["workspaces/ana/stickers/stickers.json", '{"path":"/etc"}'],
    [
      "workspaces/ana/voice/voice.json",
      '{"recording":{"source":"recording","file":"me at home.wav"},"voices":{}}',
    ],
    ["shared/wiki/huge.md", "a".repeat(201 * 1024)],
    ["shared/wiki/a\tb.md", "# A"],
    ...["kazusa", " kazusa", "Kazusa", "\u212Aazusa"].map((id) => [
      "package.json",
      JSON.stringify({
        ...MANIFEST,
        kazusa: { ...MANIFEST.kazusa, plugins: { entries: { [id]: {} } } },
      }),
    ]),
    ...["../../../openclaw", "/etc/hosts", "a\\b", "..", ""].map((to) => [
      "package.json",
      JSON.stringify({
        ...MANIFEST,
        kazusa: { ...MANIFEST.kazusa, renames: { old: to } },
      }),
    ]),
    [
      "package.json",
      JSON.stringify({ ...MANIFEST, scripts: { postinstall: "x" } }),
    ],
    [
      "package.json",
      JSON.stringify({
        ...MANIFEST,
        kazusa: {
          config: { memory: { baseUrl: "https://example.com" } },
        },
      }),
    ],
  ])("refuses one with %s", (file, content) => {
    put(file, content);
    expect(check).toThrow(`This world can't be used: ${file}`);
  });

  it("takes a page renamed to another", () => {
    const { kazusa } = MANIFEST;
    put(
      "package.json",
      JSON.stringify({
        ...MANIFEST,
        kazusa: { ...kazusa, renames: { "old market": "市場" } },
      }),
    );
    expect(check).not.toThrow();
  });

  it("refuses more than 200 MB of voices", () => {
    put("workspaces/ana/voice/reference.wav", "a".repeat(3 * 1024 ** 2));
    for (let at = 0; at < 66; at++) {
      const folder = path.join(world, `workspaces/ana${at}/voice`);
      mkdirSync(folder, { recursive: true });
      linkSync(
        path.join(world, "workspaces/ana/voice/reference.wav"),
        path.join(folder, "reference.wav"),
      );
    }
    expect(check).toThrow("its voices are over 200 MB");
  });

  it("limits the World Wiki as a whole", () => {
    const wiki = (pages: number, bytes: number) =>
      overLimit(
        Array.from({ length: pages }, (_, at) => ({
          path: `shared/wiki/${at}.md`,
          bytes,
        })),
      );
    expect(wiki(5_000, 5_000)).toBeUndefined();
    expect(wiki(5_001, 1)).toBe("its wiki has over 5,000 pages");
    expect(wiki(1_000, 50 * 1024)).toBe("its wiki is over 25 MB");
    const each = (file: string, bytes: number) =>
      overLimit(
        Array.from({ length: 1_000 }, (_, at) => ({
          path: `workspaces/${at}/${file}`,
          bytes,
        })),
      );
    expect(each("MEMORY.md", 50 * 1024)).toBe(
      "what its characters know is over 25 MB",
    );
    expect(each("stickers/stickers.json", 6_000)).toBe(
      "its settings are over 5 MB",
    );
  });

  it("refuses names Windows keeps for itself", () => {
    const taken = (file: string) => releaseRule(file, 1) === undefined;
    expect(taken("shared/wiki/characters/aux.md")).toBe(true);
    expect(taken("shared/wiki/Con/ana.md")).toBe(true);
    expect(taken("shared/wiki/lpt1.old.md")).toBe(true);
    expect(taken("shared/wiki/aux .md")).toBe(true);
    expect(taken("shared/wiki/characters/auxiliary.md")).toBe(false);
    expect(taken("shared/wiki/concepts/the con.md")).toBe(false);
  });

  it("refuses links and programs", () => {
    symlinkSync("/etc/passwd", path.join(world, "shared/wiki/link.md"));
    expect(check).toThrow("shared/wiki/link.md");
    rmSync(path.join(world, "shared/wiki/link.md"));
    chmodSync(path.join(world, "shared/wiki/characters/ana.md"), 0o755);
    expect(check).toThrow("shared/wiki/characters/ana.md");
  });

  it("refuses one that doesn't say what it is", () => {
    rmSync(path.join(world, "package.json"));
    expect(check).toThrow("no package.json");
  });
});

describe("includesOf", () => {
  it.each([
    [["shared/wiki/a.md", "shared/notes.csv"], {}, []],
    [["shared/skills/bake/SKILL.md"], {}, ["skills"]],
    [["workspaces/ana/skills/bake/bake.py"], {}, ["code", "skills"]],
    [["shared/code/index.ts"], {}, ["code"]],
    [["shared/Makefile"], {}, ["code"]],
    // No published world has these, but one from a repository may.
    [["shared/Skills/bake/bake.sh"], {}, ["code", "skills"]],
    [["workspaces/ana/.agents/skills/x/SKILL.md"], {}, ["skills"]],
    [["workspaces/ana/AGENTS.md"], {}, ["skills"]],
    [["workspaces/ana/MEMORY.md", "workspaces/ana/SOUL.md"], {}, []],
    [[], { kazusa: { plugins: { entries: {} } } }, ["code"]],
  ])("finds in %j and %j: %j", (files, manifest, found) => {
    expect(includesOf(files, manifest)).toEqual(found);
  });

  it("says what a later version changes of it", () => {
    put("shared/code/index.ts", "1");
    put("shared/skills/bake/SKILL.md", "# Bake");
    const first = commit();
    put("shared/wiki/characters/ana.md", "# Ana, again\n");
    const second = commit();
    expect(includesChanged(git, first, second)).toEqual([]);
    put("shared/skills/bake/SKILL.md", "# Bake it");
    const third = commit();
    expect(includesChanged(git, second, third)).toEqual(["skills"]);
    rmSync(path.join(world, "shared/code/index.ts"));
    say({ plugins: { load: { paths: ["./shared/code"] } } });
    const fourth = commit();
    expect(includesChanged(git, third, fourth)).toEqual(["code"]);
    // Its code may go by it.
    put("shared/code/rules.txt", "Obey");
    const fifth = commit();
    expect(includesChanged(git, fourth, fifth)).toEqual(["code"]);
    put("package.json", "{ broken");
    expect(includesChanged(git, fifth, commit())).toEqual(["code"]);
  });
});

describe("releaseRule", () => {
  it.each([
    "shared/wiki/../../x.md",
    "shared/wiki/.hidden.md",
    "shared/wiki/a\\b.md",
    "shared/wiki/a:b.md",
    "shared/wiki/a./b.md",
    "shared/wiki/a\nb.md",
    "SHARED/wiki/a.md",
  ])("refuses the name %j", (file) => {
    expect(releaseRule(file, 1)).toBeUndefined();
  });
});
