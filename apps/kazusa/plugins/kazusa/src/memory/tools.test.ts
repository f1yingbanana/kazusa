import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { materialize, WORLDS } from "./fixtures/worlds.ts";
import { registerMemory, resetQueryVectors } from "./register.ts";

vi.mock("../ledger.ts", () => ({ appendLedgerEntry: vi.fn(async () => {}) }));
vi.mock("../current-config.ts", () => ({ currentConfig: () => ({}) }));
import { appendLedgerEntry } from "../ledger.ts";

const NOW = Date.parse(WORLDS.saltmere.now);
let root: string;
type Tool = {
  name: string;
  execute: (
    id: string,
    input: unknown,
  ) => Promise<{ content: Array<{ text: string }> }>;
};
let factories: Map<string, unknown>;
let api: unknown;
const call = async (
  name: string,
  agentId: string,
  input: unknown,
): Promise<string> => {
  const factory = factories.get(name) as
    Tool | ((context: { agentId: string }) => Tool);
  const tool = typeof factory === "function" ? factory({ agentId }) : factory;
  return (await tool.execute("id", input)).content[0].text;
};
const page = (agent: string, relative: string): string =>
  readFileSync(path.join(root, "agents", agent, "wiki", relative), "utf8");

beforeEach(() => {
  vi.mocked(appendLedgerEntry).mockClear();
  // Each test gets its own world, not the process-wide index.
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("kazusa.memory")];
  root = materialize(WORLDS.saltmere);
  factories = new Map();
  api = {
    id: "kazusa",
    rootDir: fileURLToPath(new URL("../..", import.meta.url)),
    pluginConfig: {
      memory: {
        wikiDir: path.join(root, "world"),
        embedding: {
          provider: "kazusa-no-key",
          model: "m",
        },
      },
    },
    logger: { warn: () => {} },
    registerHttpRoute: () => {},
    registerTool: (tool: Tool | ((context: unknown) => Tool)) => {
      const shape = typeof tool === "function" ? tool({ agentId: "x" }) : tool;
      factories.set(shape.name, tool);
    },
    runtime: {
      agent: {
        resolveAgentWorkspaceDir: (_config: unknown, id: string) =>
          path.join(root, "agents", id),
      },
      state: {
        openKeyedStore: () => ({
          lookup: async () => undefined,
          register: async () => {},
        }),
      },
      config: { current: () => ({}) },
      modelAuth: {
        isProviderApiKeyConfigured: () => false,
        resolveApiKeyForProvider: async () => ({
          source: "none",
          mode: "api-key",
        }),
      },
    },
  };
  registerMemory(api as never, { clock: { time: () => NOW } });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("recall", () => {
  it("finds their own memory and labels it", async () => {
    const text = await call("recall", "mara-vell", {
      query: "who is stealing the oil?",
    });
    expect(text).toContain("You remember: My night ledger");
  });

  it("labels what anyone would know", async () => {
    const text = await call("recall", "hope-marrow", {
      query: "the Founding of Saltmere",
    });
    expect(text).toContain("Everyone knows: Founding of Saltmere");
  });

  it("admits when nothing comes", async () => {
    expect(
      await call("recall", "hope-marrow", { query: "zeppelin hangar" }),
    ).toBe("Nothing comes to mind.");
  });

  it("brings up what was said after the wiki, as the chat tail reads", async () => {
    const asked: unknown[] = [];
    const at = Date.parse("2026-11-20T09:00:00Z");
    registerMemory(api as never, {
      clock: { time: () => NOW },
      episodes: (agentId, query) => {
        asked.push({ agentId, query });
        return [
          {
            chatId: "group:dock",
            score: 1,
            lines: [
              {
                id: "m1",
                sessionKey: "agent:mara-vell:chat:group:dock",
                sender: "hope-marrow",
                senderName: "Hope",
                timestamp: at,
                text: "Who keeps the night ledger now?",
              },
              {
                id: "m2",
                sessionKey: "agent:mara-vell:chat:group:dock",
                sender: "mara-vell",
                senderName: "Mara",
                timestamp: at + 60_000,
                text: "I do. I promise to bring it Friday.",
              },
            ],
          },
        ];
      },
    });
    const text = await call("recall", "mara-vell", {
      query: "what did I promise Hope about the night ledger?",
    });
    expect(text).toContain("You remember: My night ledger");
    expect(text.indexOf("You remember: My night ledger")).toBeLessThan(
      text.indexOf("What was said, from your chats:"),
    );
    expect(text).toContain(
      [
        "What was said, from your chats:",
        "### chat:group:dock",
        "# Fri 2026-11-20",
        "[hope-marrow 09:00] Who keeps the night ledger now?",
        "[you 09:01] I do. I promise to bring it Friday.",
      ].join("\n"),
    );
    // The person it names comes with it, to match who spoke.
    expect(asked).toEqual([
      {
        agentId: "mara-vell",
        query: expect.objectContaining({
          entities: expect.arrayContaining([
            expect.objectContaining({ id: "hope-marrow" }),
          ]),
        }),
      },
    ]);
  });

  it("searches chats as passive recall does: pages they see, no fading", async () => {
    const asked: Array<{ query: Record<string, unknown> }> = [];
    registerMemory(api as never, {
      clock: { time: () => NOW },
      episodes: (_agentId, query) => {
        asked.push({ query: query as Record<string, unknown> });
        return [];
      },
    });
    await call("recall", "mara-vell", {
      query: "who was at Highgate Square about the Tide Tax?",
    });
    const [{ query }] = asked;
    const ids = (key: string) =>
      (query[key] as { id: string }[]).map((entry) => entry.id);
    // Highgate Square is the hill's: only the ward its name holds is hers.
    for (const key of ["entities", "pages"]) {
      expect(ids(key)).toEqual(
        expect.arrayContaining(["highgate", "tide_tax"]),
      );
      expect(ids(key)).not.toContain("highgate_square");
    }
    // Her chat history is hers to scroll: nothing fades.
    expect(query.recency).toBeUndefined();
  });

  it("does not reach secrets or others' minds", async () => {
    const text = await call("recall", "hope-marrow", {
      query: "crates on stilts, night ledger",
    });
    expect(text).not.toContain("black water");
    expect(text).not.toContain("every lamp that fails");
  });
});

describe("passive recall", () => {
  it("searches their chats on the wiki's concerns, alongside the wiki", async () => {
    const asked: unknown[] = [];
    const episode = {
      chatId: "group:dock",
      score: 1,
      lines: [
        {
          id: "m1",
          sessionKey: "agent:mara-vell:chat:group:dock",
          sender: "hope-marrow",
          senderName: "Hope",
          timestamp: NOW - 3_600_000,
          text: "The tide tax doubles next week.",
        },
      ],
    };
    const service = registerMemory(api as never, {
      clock: { time: () => NOW },
      episodes: (agentId, query, options) => {
        asked.push({ agentId, query, options });
        return [episode];
      },
    });
    const request = {
      agentId: "mara-vell",
      stimulus: [
        "- [Hope `hope-marrow` 09:00] (chat:group:dock): What about the Tide Tax, Saltmere? Highgate Square?",
        "- [Oswin `oswin-hale` 09:01] (chat:direct:oswin-hale): Crates at noon.",
        "- [Hope `hope-marrow` 09:02] (chat:group:dock): And the bell?",
      ].join("\n"),
      background: "Counting crates at the dock",
      seeds: ["hope-marrow", "user:alex", "oswin-hale"],
      now: NOW,
    };
    const found = await service.prefetch(request, {
      episodes: { count: 3, tokens: 900, hours: 72, halfLifeHours: 24 },
    });
    expect(found.episodes).toEqual([episode]);
    expect(asked).toEqual([
      {
        agentId: "mara-vell",
        query: {
          // Each chat's lines, newest first, and what they are doing, each
          // on its own: a long chat can't take the words of a short one.
          texts: [
            "And the bell?\nWhat about the Tide Tax, Saltmere? Highgate Square?",
            "Crates at noon.",
            "Counting crates at the dock",
          ],
          // Who is here keeps their own id; what was named, matched by name.
          seeds: [
            expect.objectContaining({ id: "hope-marrow" }),
            { id: "user:alex", names: [] },
            expect.objectContaining({ id: "oswin-hale" }),
          ],
          // What it names, of what they can see, followed to their chats
          // too (§5).
          entities: expect.arrayContaining([
            expect.objectContaining({
              id: "saltmere",
              names: expect.arrayContaining(["Saltmere"]),
            }),
            expect.objectContaining({ id: "tide_tax" }),
          ]),
          pages: expect.arrayContaining([
            expect.objectContaining({ id: "saltmere" }),
            expect.objectContaining({ id: "tide_tax" }),
          ]),
          recency: {
            now: NOW,
            since: NOW - 72 * 3_600_000,
            halfLifeMs: 24 * 3_600_000,
          },
          limits: { maxEpisodes: 3 },
        },
        options: { budget: 900 },
      },
    ]);
    // Highgate Square is the hill's: she knows only of the ward its name
    // holds, so the square's name never searches her chats.
    const { query } = asked[0] as {
      query: { entities: { id: string }[]; pages: { id: string }[] };
    };
    for (const named of [query.entities, query.pages]) {
      expect(named.map((page) => page.id)).toContain("highgate");
      expect(named.map((page) => page.id)).not.toContain("highgate_square");
    }
    // Only a brain turn asks: no option, no search.
    asked.length = 0;
    expect((await service.prefetch(request)).episodes).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe("a turn's query embeddings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetQueryVectors();
  });

  it("are one request at handoff and one for the moment in its context", async () => {
    resetQueryVectors();
    const asked: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const { input } = JSON.parse(init.body) as { input: string[] };
        asked.push(input);
        return new Response(
          JSON.stringify({
            data: input.map((text, index) => ({
              index,
              embedding: [text.length, 1],
            })),
          }),
        );
      }),
    );
    const searched: unknown[] = [];
    const runtime = (api as { runtime: Record<string, unknown> }).runtime;
    const service = registerMemory(
      {
        ...(api as object),
        runtime: {
          ...runtime,
          modelAuth: {
            isProviderApiKeyConfigured: () => true,
            resolveApiKeyForProvider: async () => ({ apiKey: "test-key" }),
          },
        },
      } as never,
      {
        clock: { time: () => NOW },
        episodes: (_agentId, query) => {
          searched.push(query.vectors);
          return [];
        },
      },
    );
    const request = {
      agentId: "mara-vell",
      stimulus: [
        "- [Hope `hope-marrow` 09:00] (chat:group:dock): What about the Tide Tax?",
        "- [Oswin `oswin-hale` 09:01] (chat:direct:oswin-hale): Crates at noon.",
      ].join("\n"),
      background: "Counting crates at the dock",
      now: NOW,
    };
    const spoken = [
      "Hope: What about the Tide Tax?",
      "Oswin: Crates at noon.",
      "Counting crates at the dock",
    ];
    const isQuery = (input: string[]) =>
      input.some((text) => text.includes("Tide Tax") || text.includes("noon"));
    service.warm(request);
    await vi.waitFor(() => expect(asked.filter(isQuery)).toHaveLength(1));
    // Each concern as chat chunks are embedded, and as words alone for the
    // wiki (the same text asked once).
    const handoff = [...spoken, "What about the Tide Tax?", "Crates at noon."];
    expect(asked.filter(isQuery)).toEqual([handoff]);
    await service.prefetch(request, {
      episodes: {
        count: 3,
        tokens: 900,
        hours: 72,
        halfLifeHours: 24,
        context: ["Mara: The bell rang twice."],
      },
    });
    // The turn asks only for what warm couldn't know: the moment in context.
    const moment = "Mara: The bell rang twice.\nHope: What about the Tide Tax?";
    expect(asked.filter(isQuery)).toEqual([handoff, [moment]]);
    // And the chats search by the named lines warm started.
    expect(searched).toEqual([
      {
        model: "m",
        byText: spoken.map((text) => Float32Array.from([text.length, 1])),
        extra: [Float32Array.from([moment.length, 1])],
      },
    ]);
  });
});

describe("look_up", () => {
  it("finds public pages, as much as everyone knows, and records that they looked", async () => {
    const text = await call("look_up", "hope-marrow", {
      topic: "Drowned Bell",
    });
    // Everyone has only heard of it: its summary, not its opening.
    expect(text).toContain("A legend that a bell rings");
    expect(text).not.toContain("Fishermen swear");
    expect(vi.mocked(appendLedgerEntry).mock.calls[0][1]).toMatchObject({
      agentId: "hope-marrow",
      stream: "tasks",
      timestamp: NOW,
    });
  });

  it("does not find secrets, private or local pages", async () => {
    for (const topic of ["The Undertow", "Mara's Loft"]) {
      expect(await call("look_up", "hope-marrow", { topic })).toBe(
        "Nothing public turns up.",
      );
    }
    expect(
      await call("look_up", "hope-marrow", { topic: "Lamp Oath" }),
    ).not.toContain("swears");
  });

  it("only reads the public layers", async () => {
    const text = await call("look_up", "hope-marrow", {
      topic: "Lamplighters guild accounts",
    });
    expect(text).not.toContain("widows");
  });
});

describe("remember", () => {
  it("adds a note to an existing page, resolved by name", async () => {
    await call("remember", "mara-vell", {
      about: "Tobin",
      note: "He looks thin.",
    });
    const notes = page("mara-vell", "characters/tobin-vell.md");
    expect(notes).toMatch(
      /- 2026-03-10 · seen it · sure — He looks thin\.\n- 2026-03-08/,
    );
  });

  it("starts a page for someone in the world, in the right place", async () => {
    await call("remember", "tobin-vell", {
      about: "Bram Stokes",
      note: "Paid in new coin.",
      source: "told by Oswin Hale",
      certainty: "suspect",
    });
    expect(page("tobin-vell", "characters/bram-stokes.md")).toContain(
      "- 2026-03-10 · told by oswin-hale · suspect — Paid in new coin.",
    );
  });

  it("starts a concept for something new, once they have seen their closest pages", async () => {
    const file = path.join(
      root,
      "agents/mara-vell/wiki/concepts/oil_prices.md",
    );
    // `new` on a first try proves nothing: models send it unprompted.
    const first = await call("remember", "mara-vell", {
      about: "Oil Prices!",
      note: "Up again.",
      new: true,
    });
    expect(first).toContain("Nothing kept under Oil Prices! yet.");
    expect(first).toMatch(/\(`[a-z_-]+`\)/);
    expect(existsSync(file)).toBe(false);
    await call("remember", "mara-vell", {
      about: "Oil Prices!",
      note: "Up again.",
      new: true,
    });
    expect(page("mara-vell", "concepts/oil_prices.md")).toContain("Up again.");
  });

  it("files plans under the day they happen", async () => {
    await call("remember", "mara-vell", {
      about: "me",
      note: "[HARD_BLOCK] 09:00 Meet Ilse.",
      on: "2026-03-12",
    });
    expect(
      readFileSync(path.join(root, "agents/mara-vell/MEMORY.md"), "utf8"),
    ).toContain(
      "## Plans recorded for 2026-03-12\n\n- [HARD_BLOCK] 09:00 Meet Ilse.",
    );
  });

  it("refuses a made-up source or teller", async () => {
    await expect(
      call("remember", "mara-vell", {
        about: "Tobin",
        note: "x",
        source: "the stars",
      }),
    ).rejects.toThrow(/source must be/);
    await expect(
      call("remember", "mara-vell", {
        about: "Tobin",
        note: "x",
        source: "told by Nobody Real",
      }),
    ).rejects.toThrow(/don't know anyone/);
  });

  it("what it writes comes back in the next recall", async () => {
    await call("remember", "mara-vell", {
      about: "Tobin",
      note: "Keeps a hidden flask.",
    });
    expect(
      await call("recall", "mara-vell", { query: "hidden flask" }),
    ).toContain("Keeps a hidden flask.");
  });
});

describe("the manifest", () => {
  it("declares every tool, or the host refuses it", () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../openclaw.plugin.json", import.meta.url),
        "utf8",
      ),
    ) as { contracts: { tools: string[] } };
    expect(manifest.contracts.tools).toEqual(
      expect.arrayContaining([...factories.keys()]),
    );
  });
});

describe("admin tools", () => {
  it("lint and explain are available", async () => {
    expect(JSON.parse(await call("wiki_lint", "arona", {}))).toEqual(
      expect.any(Array),
    );
    expect(
      JSON.parse(
        await call("knowledge_explain", "arona", {
          agent: "mara-vell",
          page: "lamp_hall",
        }),
      ),
    ).toMatchObject({ depth: "intimate" });
  });
});
