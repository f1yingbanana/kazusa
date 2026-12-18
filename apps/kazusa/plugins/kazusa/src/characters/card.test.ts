import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { describe, expect, it, vi } from "vitest";
import {
  characterPagePath,
  readCharacterCard,
  registerCharacterCard,
} from "./card.ts";

type Handler = (event: { context: Record<string, unknown> }) => void;

function setup() {
  const wiki = mkdtempSync(path.join(tmpdir(), "card-"));
  mkdirSync(path.join(wiki, "entities", "characters"), { recursive: true });
  writeFileSync(
    path.join(wiki, "entities", "characters", "yuuka.md"),
    "---\nname: Yuuka\n---\n\n# Yuuka\n\nThe treasurer.\n",
  );
  let handler: Handler | undefined;
  const config = {
    agents: { defaults: { systemAgent: { agentId: "arona" } } },
  };
  const api = {
    pluginConfig: { memory: { wikiDir: wiki } },
    config,
    runtime: { config: { current: () => config } },
    registerHook: vi.fn((_event: string, next: Handler) => {
      handler = next;
    }),
  } as unknown as OpenClawPluginApi;
  registerCharacterCard(api);
  const files = (cards = false) => [
    { name: "AGENTS.md", path: "/w/AGENTS.md", content: "a", missing: false },
    {
      name: "SOUL.md",
      path: "/w/SOUL.md",
      content: "old soul",
      missing: !cards,
    },
    {
      name: "IDENTITY.md",
      path: "/w/IDENTITY.md",
      content: "old",
      missing: !cards,
    },
    {
      name: "MEMORY.md",
      path: "/w/MEMORY.md",
      content: "plans",
      missing: false,
    },
  ];
  const run = (agentId: string, cards = false) => {
    const context: Record<string, unknown> = {
      agentId,
      workspaceDir: "/w",
      bootstrapFiles: files(cards),
    };
    handler?.({ context });
    return context.bootstrapFiles as ReturnType<typeof files>;
  };
  return { api, run };
}

describe("a world character's card", () => {
  it("is their World Wiki page in place of IDENTITY.md and SOUL.md, once gone", () => {
    const { run } = setup();
    const files = run("yuuka");
    expect(files.map(({ name }) => name)).toEqual([
      "IDENTITY.md",
      "AGENTS.md",
      "MEMORY.md",
    ]);
    expect(files[0].content).toContain("The treasurer.");
  });

  it("leaves a character without a page with neither old file", () => {
    const { run } = setup();
    expect(run("nobody").map(({ name }) => name)).toEqual([
      "AGENTS.md",
      "MEMORY.md",
    ]);
  });

  it("keeps a world's cards as they are until it updates", () => {
    const { run } = setup();
    expect(run("yuuka", true).map(({ name }) => name)).toEqual([
      "AGENTS.md",
      "SOUL.md",
      "IDENTITY.md",
      "MEMORY.md",
    ]);
  });

  it("leaves the system agent's own files alone", () => {
    const { run } = setup();
    expect(run("arona", true).map(({ name }) => name)).toEqual([
      "AGENTS.md",
      "SOUL.md",
      "IDENTITY.md",
      "MEMORY.md",
    ]);
  });
});

describe("readCharacterCard", () => {
  it("parses a page once, and again only when the file changes or goes", () => {
    const wiki = mkdtempSync(path.join(tmpdir(), "card-cache-"));
    const file = characterPagePath(wiki, "yuuka");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "---\nname: Yuuka\n---\n\n# Yuuka\n\nThe treasurer.\n");
    const first = readCharacterCard(wiki, "yuuka");
    expect(first?.page.name).toBe("Yuuka");
    // Unchanged: the same card, not read again.
    expect(readCharacterCard(wiki, "yuuka")).toBe(first);
    // Edited (a later time, a new size): read again.
    writeFileSync(
      file,
      "---\nname: Yuuka Hayase\n---\n\n# Yuuka Hayase\n\nThe treasurer.\n",
    );
    const later = new Date(Date.now() + 5_000);
    utimesSync(file, later, later);
    expect(readCharacterCard(wiki, "yuuka")?.page.name).toBe("Yuuka Hayase");
    // Gone: nothing.
    rmSync(file);
    expect(readCharacterCard(wiki, "yuuka")).toBeUndefined();
  });
});
