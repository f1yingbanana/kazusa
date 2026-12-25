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
  publishedConsole,
  readRelease,
  releaseManifest,
  SECRET,
  signedIn,
  storeRelease,
  withEarlier,
} from "./publish.ts";
import { setUntrusted } from "./repo.ts";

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

describe("SECRET", () => {
  const key = (length: number) => "a1B2".repeat(20).slice(0, length);
  it.each([
    `sk-${key(32)}`,
    `github_pat_${key(40)}`,
    `AKIA${"A1B2".repeat(4)}`,
    `nvapi-${key(64)}`,
    `hf_${key(34)}`,
    `M${key(25)}.G${key(5)}.${key(38)}`,
    `eyJ${key(20)}.eyJ${key(30)}.${key(43)}`,
    `-----BEGIN PRIVATE KEY-----\n${key(64)}\n${key(9)}==\n-----END PRIVATE KEY-----`,
    `-----BEGIN RSA PRIVATE KEY-----\\n${key(64)}\\n-----END RSA PRIVATE KEY-----`,
    // One cut short.
    `-----BEGIN OPENSSH PRIVATE KEY-----\\n${key(64)}\\n`,
  ])("takes all of %s", (secret) => {
    // After a line break or the like, as JSON has it, and as JSON in JSON does.
    for (const before of [" ", "\n", "\\n", "\\t", "\\u000b", "\\\\n"])
      expect(`{"a":"it is${before}${secret}"}`.replace(SECRET, "")).toBe(
        `{"a":"it is${before}"}`,
      );
  });

  it.each([
    "task-oriented-and-other-long-hyphenated-words",
    "npm_config_registry, hf_home and r8_x",
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI is public",
    "a sha256: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "-----BEGIN PUBLIC KEY-----",
  ])("leaves %s", (text) => {
    expect(SECRET.test(text)).toBe(false);
  });
});

describe("readRelease", () => {
  it("leaves the starter's page of its player behind until somebody writes on it", () => {
    const page = "shared/wiki/characters/player.md";
    const starters =
      "---\nname: Player\nhome: console_room\n---\n\n# Player\n\nThe person this world is being built for.\n";
    put(page, starters);
    // Nor does a workspace go out without its page.
    put("workspaces/player/MEMORY.md", "# Player\n");
    expect(paths().filter((file) => file.includes("player"))).toEqual([]);
    expect(readRelease(world)).toMatchObject({
      characters: ["ana"],
      skipped: [],
    });
    put(page, `${starters}\nThey run the harbor.\n`);
    expect(paths()).toContain(page);
  });

  it("takes only a world's own files", () => {
    put(".state/state/openclaw.sqlite", "chats");
    put("openclaw.json", "{}");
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

  it("says whom the console wears in a world from a file nobody vouched for", () => {
    git(["add", "--all"]);
    git(["commit", "--quiet", "-m", "A version"]);
    const own = (kazusa: object) =>
      put("package.json", JSON.stringify({ name: "harbor", kazusa }));
    const systemAgent = () =>
      (
        JSON.parse(
          releaseManifest(world, {
            ...RELEASE,
            systemAgent: publishedConsole(git, "HEAD"),
          }),
        ) as { kazusa: { systemAgent?: string } }
      ).kazusa.systemAgent;
    own({});
    expect(systemAgent()).toBeUndefined();
    setUntrusted(git, true);
    expect(systemAgent()).toBe("arona");
    // Whom its owner has picked since is who goes out.
    own({ systemAgent: "ana" });
    expect(systemAgent()).toBe("ana");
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
    git(["add", "--all"]);
    git(["commit", "--quiet", "-m", "The starter"]);
    const starter = text(git, ["rev-parse", "HEAD"]);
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
    expect(show("workspaces/ana/wiki/characters/ben.md")).not.toContain(
      "A secret",
    );
    expect(text(git, ["ls-tree", "-r", "--name-only", commit])).not.toContain(
      "days/",
    );
    // Without an earlier version, it doesn't go.
    expect(paths()).not.toContain("workspaces/ana/wiki/characters/ben.md");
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
