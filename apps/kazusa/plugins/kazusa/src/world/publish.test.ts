import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findGit, repoGit, text, type Git, withConfig } from "./git.ts";
import {
  authoredPage,
  commitRelease,
  readRelease,
  releaseManifest,
  signedIn,
  storeRelease,
  withEarlier,
} from "./publish.ts";

/** Called with each file as it's read. */
let onRead: ((file: unknown) => void) | undefined;
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const readFileSync = (...args: Parameters<typeof fs.readFileSync>) => {
    onRead?.(args[0]);
    return fs.readFileSync(...args);
  };
  return { ...fs, readFileSync };
});

let world: string;
let git: Git;
const put = (file: string, content: string) => {
  const full = path.join(world, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
};
/** A world's `openclaw.json` with Kazusa's own part `config`. */
const by = (config: unknown) =>
  JSON.stringify({ plugins: { entries: { kazusa: { config } } } });
const paths = () => readRelease(world).files.map((file) => file.path);

const VIEW = `---
summary: The best baker in town.
learned: always known
seen: 2026-10-24
---

# Ben

He taught me to bake.

## Notes

- 2026-10-24 (told by user:player, sure): The player told me
  a secret, over two lines.
- 2026-10-01 (always known, sure): He opens at
  six.
- 2026-10-20 (seen it, sure): He burned the bread.
`;

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), "kazusa-publish-"));
  execFileSync("git", ["init", "--quiet"], { cwd: world });
  git = repoGit(findGit("/nowhere")!, world);
  git(["config", "user.name", "Kazusa"]);
  git(["config", "user.email", "kazusa@localhost"]);
  put(
    "package.json",
    JSON.stringify({
      name: "new-world",
      displayName: "Harbor",
      author: "Me <me@example.com>",
      kazusa: {
        systemAgent: "arona",
        cover: "./shared/cover.webp",
        avatar: "shared/art/avatar.webp",
        config: {
          user: { id: "user:me", name: "Me" },
          world: { title: "Harbor", visitorNote: { text: "My own server" } },
          memory: { embedding: { baseUrl: "https://example.com/v1" } },
        },
        plugins: { load: { paths: ["./shared/code"] } },
      },
    }),
  );
  put("shared/wiki/characters/ana.md", "# Ana\n");
  put("shared/wiki/characters/ben.md", "# Ben\n");
  put("workspaces/ana/avatar.webp", "picture");
  put("workspaces/ana/MEMORY.md", "# Ana\n\n## Long-Term Goals\n\n- Bake.\n");
  put("workspaces/ana/wiki/characters/ben.md", VIEW);
});

afterEach(() => rmSync(world, { recursive: true, force: true }));

describe("authoredPage", () => {
  it("keeps what they always knew and drops what play added", () => {
    const page = authoredPage(VIEW)!;
    expect(page).toContain("He taught me to bake.");
    expect(page).toContain("He opens at\n  six.");
    expect(page).not.toMatch(/secret|two lines|burned|seen:/);
  });

  it("drops a page playing made, and plans made in play", () => {
    expect(authoredPage("---\nlearned: been there\n---\n\n# Cafe\n")).toBe(
      undefined,
    );
    expect(
      authoredPage(
        "# Ana\n\n## Plans recorded for 2026-10-25\n\n- Meet the player.\n\n## Long-Term Goals\n\n- Bake.\n",
      ),
    ).toBe("# Ana\n\n## Long-Term Goals\n\n- Bake.\n");
  });

  it("leaves no empty Notes heading behind", () => {
    expect(
      authoredPage("# Ben\n\n## Notes\n\n- 2026-10-20 (seen it, sure): Hi.\n"),
    ).toBe("# Ben\n");
  });
});

const RELEASE = {
  package: "harbor",
  version: "1.0.0",
  repository: "https://example.com/harbor.git",
  files: [{ path: "shared/cover.webp" }],
};
const PLAYER = { id: "user:player", name: "Player" };

describe("readRelease", () => {
  it("takes only a world's own files", () => {
    put(".state/state/openclaw.sqlite", "chats");
    put("openclaw.json", by({ user: { id: "user:me" } }));
    put("shared/stats.json", "{}");
    put("shared/cover.webp", "picture");
    put("shared/code/index.ts", "code");
    put("shared/skills/bake/SKILL.md", "# Bake\n");
    put("shared/music/calm.mp3", "sound");
    put("shared/wiki/notes.txt", "notes");
    put("shared/wiki/concepts/a:b.md", "# A name Windows can't have\n");
    put("workspaces/ana/stickers/wave.gif", "picture");
    put("workspaces/ana/SOUL.md", "old");
    put("workspaces/gone/avatar.webp", "left the cast");
    put("outside.md", "private");
    put("workspaces/ana/wiki/INDEX.md", "# Index\n");
    put("elsewhere/diary.md", "private");
    symlinkSync(
      path.join(world, "elsewhere"),
      path.join(world, "shared/backdrops"),
    );
    symlinkSync(
      path.join(world, "outside.md"),
      path.join(world, "shared/wiki/link.md"),
    );
    expect(paths()).toEqual([
      "shared/cover.webp",
      "shared/wiki/characters/ana.md",
      "shared/wiki/characters/ben.md",
      "workspaces/ana/MEMORY.md",
      "workspaces/ana/avatar.webp",
      "workspaces/ana/wiki/characters/ben.md",
    ]);
    expect(readRelease(world).skipped).toEqual([
      "shared/wiki/concepts/a:b.md",
      "shared/wiki/notes.txt",
      "workspaces/ana/stickers/wave.gif",
    ]);
  });

  it("holds back the page of whoever plays here", () => {
    const page = "shared/wiki/characters/kim.md";
    put(page, "# Kim\n");
    expect(paths()).toContain(page);
    // By their config: a later version puts its own player in the manifest.
    put("openclaw.json", by({ user: { id: "user:kim" } }));
    expect(paths()).not.toContain(page);
    expect(readRelease(world).withheld).toContain(page);
    // OpenClaw reads one with comments, and who plays is in there.
    for (const config of [
      "{ /* mine */ }",
      "{}",
      "[]",
      "null",
      '{ "$include": "./mine.json" }',
      by({ $include: "./mine.json" }),
      by({ user: { name: "Kim" } }),
      by({ user: { id: "${ME}" } }),
      by({ user: { id: "kim" } }),
      by({ user: { id: ["user:kim"] } }),
    ]) {
      put("openclaw.json", config);
      expect(() => readRelease(world)).toThrow("who the player is");
    }
  });

  it("takes only what's known of a settings file", () => {
    const voice = "workspaces/ana/voice/voice.json";
    put(
      voice,
      JSON.stringify({
        style: "soft",
        token: "mine",
        voices: {
          openai: { id: "alloy", source: "preset", extra: 1 },
          elevenlabs: { id: "x", source: "recording" },
        },
      }),
    );
    put("workspaces/ana/stickers/stickers.json", "not json");
    const { files, skipped } = readRelease(world);
    const sent = files.find((file) => file.path === voice)!;
    expect(JSON.parse(String(sent.content))).toEqual({
      style: "soft",
      voices: { openai: { id: "alloy", source: "preset" } },
    });
    expect(skipped).toEqual(["workspaces/ana/stickers/stickers.json"]);
  });

  it("leaves out a page with more front matter than a registry reads", () => {
    const pages = [
      "shared/wiki/characters/ben.md",
      "workspaces/ana/wiki/characters/ben.md",
    ];
    const write = (length: number) => {
      for (const page of pages)
        put(page, `---\nsummary: ${"a".repeat(length)}\n---\n# Ben\n`);
    };
    write(4000);
    expect(readRelease(world).skipped).toEqual([]);
    write(5000);
    expect(readRelease(world).skipped).toEqual(pages);
    // Nor does anything of someone whose own page can't go.
    put(
      "shared/wiki/characters/ana.md",
      `---\nsummary: ${"a".repeat(5000)}\n---\n# Ana\n`,
    );
    expect(readRelease(world).characters).toEqual([]);
    expect(paths()).toEqual([]);
  });

  it("holds back the pages of someone in their first night", () => {
    mkdirSync(path.join(world, "workspaces/ana/wiki/days"));
    expect(readRelease(world).lived).toEqual(["ana"]);
  });

  it("holds them back when that night begins while they are read", () => {
    onRead = (file) => {
      if (String(file).endsWith("workspaces/ana/MEMORY.md"))
        mkdirSync(path.join(world, "workspaces/ana/wiki/days"));
    };
    const { files, lived } = readRelease(world);
    onRead = undefined;
    expect(lived).toEqual(["ana"]);
    expect(files.filter(({ path }) => /ana\/(wiki|MEMORY)/.test(path))).toEqual(
      [],
    );
  });

  it("leaves out the own pages of someone who has slept", () => {
    put("workspaces/ana/wiki/days/2026-10-24.md", "# A day with the player\n");
    expect(readRelease(world).lived).toEqual(["ana"]);
    expect(paths().filter((file) => file.startsWith("workspaces/"))).toEqual([
      "workspaces/ana/avatar.webp",
    ]);
  });

  it("refuses a world with a key in it", () => {
    put("shared/wiki/concepts/notes.md", `sk-${"a".repeat(32)}`);
    expect(() => readRelease(world)).toThrow(/notes\.md holds what looks like/);
  });
});

describe("releaseManifest", () => {
  it("takes who and what the world is, and nothing of this install", () => {
    expect(JSON.parse(releaseManifest(world, RELEASE))).toEqual({
      name: "harbor",
      displayName: "Harbor",
      version: "1.0.0",
      description: "",
      repository: { type: "git", url: RELEASE.repository },
      private: true,
      kazusa: {
        systemAgent: "arona",
        cover: "./shared/cover.webp",
        config: {
          user: PLAYER,
          world: { title: "Harbor" },
        },
      },
    });
  });

  it("leaves the starter's words for an empty world behind", () => {
    const { kazusa } = JSON.parse(releaseManifest(world, RELEASE, world));
    expect(kazusa.config).toEqual({ user: PLAYER });
  });

  it("refuses one with a key in it", () => {
    put(
      "package.json",
      JSON.stringify({ name: "a", description: `sk-${"a".repeat(32)}` }),
    );
    expect(() => releaseManifest(world, RELEASE)).toThrow(
      /package\.json holds/,
    );
  });
});

describe("signedIn", () => {
  it("sends it where the registry says, whatever its owner's git rewrites", () => {
    const repository = "https://example.com/me/harbor";
    git(["config", "url.git@example.com:.insteadOf", "https://example.com/"]);
    git([
      "config",
      "url.ssh://example.com/.pushInsteadOf",
      "https://example.com/",
    ]);
    git(["remote", "add", "origin", repository]);
    const urls = (bin: Parameters<typeof repoGit>[0]) =>
      ["--all", "--push"].map((which) =>
        text(repoGit(bin, world), ["remote", "get-url", which, "origin"]),
      );
    git(["config", "http.https://example.com/.followRedirects", "true"]);
    const own = findGit("/nowhere")!;
    expect(urls(own)).not.toContain(repository);
    const bin = signedIn(own, { repository, key: "k" });
    expect(urls(bin)).toEqual([repository, repository]);
    expect(
      text(repoGit(bin, world), [
        "config",
        "--get-urlmatch",
        "http.followRedirects",
        repository,
      ]),
    ).toBe("false");
  });

  it("gives git the key for that repository alone", () => {
    const repository = "https://example.com/me/harbor.git";
    const bin = signedIn(findGit("/nowhere")!, { repository, key: "k" });
    const header = (url: string) =>
      text(repoGit(bin, world), [
        "config",
        "--get-urlmatch",
        "http.extraHeader",
        url,
      ]);
    expect(header(repository)).toBe(
      `Authorization: Basic ${Buffer.from("x-access-token:k").toString("base64")}`,
    );
    expect(() => header("https://example.com/me/other.git")).toThrow();
    expect(() => header("https://example.org/me/harbor.git")).toThrow();
    // Told more, it still has it.
    const more = withConfig(bin, { "http.lowSpeedTime": "60" });
    const settings = text(repoGit(more, world), ["config", "--list"]);
    expect(settings).toContain(`http.${repository}.extraheader=Authorization:`);
    expect(settings).toContain("credential.helper=\n");
    expect(settings).toContain("http.lowspeedtime=60");
  });
});

describe("commitRelease", () => {
  it("starts a history that holds the release and nothing of the game", () => {
    git(["add", "--all"]);
    git(["commit", "--quiet", "-m", "A game"]);
    const before = text(git, ["status", "--porcelain"]);
    const manifest = releaseManifest(world, RELEASE);
    const release = storeRelease(git, world, readRelease(world));
    // Play goes on while its creator confirms: none of that goes out.
    put("shared/wiki/characters/ana.md", "# Ana\n\nA later secret.\n");
    // Git takes these over `user.email`, here or in the owner's own settings.
    for (const role of ["author", "committer"]) {
      git(["config", `${role}.name`, "My Name"]);
      git(["config", `${role}.email`, "me@example.com"]);
    }
    const first = commitRelease(
      git,
      world,
      release,
      manifest,
      "1.0.0",
      undefined,
    );
    expect(text(git, ["rev-list", "--count", first])).toBe("1");
    // Nor who its creator is, or where they live.
    expect(
      text(git, ["show", "--no-patch", "--format=%an %ae %cn %ce", first]),
    ).toBe("Kazusa kazusa@localhost Kazusa kazusa@localhost");
    expect(
      text(git, ["show", "--no-patch", "--format=%ai %ci", first]),
    ).toMatch(/^\S+ \S+ \+0000 \S+ \S+ \+0000$/);
    expect(
      text(git, ["ls-tree", "-r", "--name-only", first]).split("\n"),
    ).toEqual(["package.json", ...release.map((file) => file.path)]);
    expect(
      text(git, ["show", `${first}:workspaces/ana/wiki/characters/ben.md`]),
    ).not.toContain("secret");
    expect(text(git, ["show", `${first}:shared/wiki/characters/ana.md`])).toBe(
      "# Ana",
    );
    put("shared/wiki/characters/ana.md", "# Ana\n");
    const second = commitRelease(git, world, release, manifest, "1.0.1", first);
    expect(text(git, ["rev-parse", `${second}^`])).toBe(first);
    expect(text(git, ["status", "--porcelain"])).toBe(before);
  });

  it("sends what play wrote in as an earlier version had it", () => {
    const manifest = releaseManifest(world, RELEASE);
    put("shared/wiki/characters/me.md", "# Me\n");
    git(["add", "--all"]);
    git(["commit", "--quiet", "-m", "The starter"]);
    const starter = text(git, ["rev-parse", "HEAD"]);
    put("shared/wiki/characters/me.md", "# Me\n\nMy real name.\n");
    put("workspaces/ana/wiki/days/2026-10-24.md", "# A day with the player\n");
    put("workspaces/ana/wiki/characters/ben.md", "# Ben\n\nA secret.\n");
    const release = storeRelease(
      git,
      world,
      withEarlier(git, readRelease(world), starter),
    );
    const commit = commitRelease(
      git,
      world,
      release,
      manifest,
      "1.0.0",
      undefined,
    );
    const show = (file: string) => text(git, ["show", `${commit}:${file}`]);
    expect(show("shared/wiki/characters/me.md")).toBe("# Me");
    expect(show("workspaces/ana/wiki/characters/ben.md")).not.toContain(
      "A secret",
    );
    expect(text(git, ["ls-tree", "-r", "--name-only", commit])).not.toContain(
      "days/",
    );
    // Without an earlier version, neither goes.
    const alone = readRelease(world).files.map((file) => file.path);
    expect(alone).not.toContain("shared/wiki/characters/me.md");
    expect(alone).not.toContain("workspaces/ana/wiki/characters/ben.md");
  });

  it("leaves out a key an earlier version had", () => {
    put("workspaces/ana/wiki/characters/ben.md", `sk-${"a".repeat(32)}`);
    git(["add", "--all"]);
    git(["commit", "--quiet", "-m", "The starter"]);
    put("workspaces/ana/wiki/days/2026-10-24.md", "# A day with the player\n");
    const { files, skipped } = withEarlier(git, readRelease(world), "HEAD");
    const key = "workspaces/ana/wiki/characters/ben.md";
    expect(files.map((file) => file.path)).not.toContain(key);
    expect(skipped).toContain(key);
  });

  it("won't send a picture other than the one looked at", () => {
    const [file] = readRelease(world).files.filter(({ path }) =>
      path.endsWith(".webp"),
    );
    const files = [{ ...file, seen: "a".repeat(40) }];
    expect(() => storeRelease(git, world, { files })).toThrow("changed");
  });

  it("keeps everyone in the cast, whatever of theirs goes", () => {
    put(
      "shared/wiki/characters/ben.md",
      "---\nname: Ben Ito\n---\n\nA sailor.",
    );
    put("workspaces/ben/MEMORY.md", "# Ben\n\nA secret");
    put("workspaces/ben/wiki/days/2026-10-24.md", "A secret");
    git(["commit", "--quiet", "--allow-empty", "--message", "Starter"]);
    const { files } = withEarlier(git, readRelease(world), "HEAD");
    expect(
      files.filter((file) => file.path.startsWith("workspaces/ben/")),
    ).toMatchObject([
      { path: "workspaces/ben/MEMORY.md", content: "# Ben Ito\n" },
    ]);
  });
});
