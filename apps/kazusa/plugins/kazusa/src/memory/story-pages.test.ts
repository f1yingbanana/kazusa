import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageLink } from "../messaging/episodes.ts";
import { storyActivation } from "./familiarity.ts";
import { materialize, WORLDS } from "./fixtures/worlds.ts";
import { parsePage } from "./page.ts";
import { registerMemory, type MemoryService } from "./register.ts";
import { storyId, withLinks } from "./story-page.ts";

vi.mock("../current-config.ts", () => ({ currentConfig: () => ({}) }));

const NOW = Date.parse(WORLDS.saltmere.now);
const DAY = 86_400_000;
const VISITOR = { id: "guest:discord-abc123", name: "saltyfan" };

let root: string;
let now: number;
let memory: MemoryService;
let stores: Map<string, Map<string, unknown>>;
type Tool = {
  name: string;
  execute: (
    id: string,
    input: unknown,
  ) => Promise<{ content: Array<{ text: string }> }>;
};
const tools = new Map<string, (context: { agentId: string }) => Tool>();
const call = async (name: string, input: unknown): Promise<string> =>
  (await tools.get(name)!({ agentId: "mara-vell" }).execute("id", input))
    .content[0].text;
const wiki = () => path.join(root, "agents/mara-vell/wiki");
const read = (relative: string) =>
  readFileSync(path.join(wiki(), relative), "utf8");

beforeEach(() => {
  for (const shared of [
    Symbol.for("kazusa.memory"),
    Symbol.for("kazusa.state-caches"),
  ])
    delete (globalThis as Record<symbol, unknown>)[shared];
  root = materialize(WORLDS.saltmere);
  now = NOW;
  visitor = VISITOR;
  tools.clear();
  searched.length = 0;
  stores = new Map();
  memory = registerMemory(
    {
      id: "kazusa",
      rootDir: fileURLToPath(new URL("../..", import.meta.url)),
      pluginConfig: {
        memory: {
          wikiDir: path.join(root, "world"),
          embedding: { provider: "kazusa-no-key", model: "m" },
        },
      },
      logger: { warn: () => {} },
      registerHttpRoute: () => {},
      registerTool: (tool: unknown) => {
        if (typeof tool === "function") {
          const make = tool as (context: { agentId: string }) => Tool;
          tools.set(make({ agentId: "x" }).name, make);
        }
      },
      runtime: {
        agent: {
          resolveAgentWorkspaceDir: (_config: unknown, id: string) =>
            path.join(root, "agents", id),
        },
        state: {
          openKeyedStore: ({ namespace }: { namespace: string }) => {
            const values = stores.get(namespace) ?? new Map<string, unknown>();
            stores.set(namespace, values);
            return {
              lookup: async (key: string) => values.get(key),
              register: async (key: string, value: unknown) => {
                values.set(key, value);
              },
            };
          },
        },
        modelAuth: { isProviderApiKeyConfigured: () => false },
      },
    } as never,
    {
      clock: { time: () => now },
      episodes: (_agentId, query) => {
        searched.push(query);
        return [];
      },
      visitor: (_agentId, name) =>
        [VISITOR.id, VISITOR.name].includes(name.toLowerCase())
          ? visitor
          : undefined,
    },
  );
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

type Kept = Parameters<MemoryService["keepStory"]>[1];
/** Keeps a story, told in one part unless it says otherwise. */
const keep = ({
  text = "saltyfan bet me I'd never catch the thief. I chased him down the pier with Tobin Vell and won the lantern back.",
  ...more
}: Partial<Kept> & { readonly text?: string } = {}) =>
  memory.keepStory("mara-vell", {
    n: 1,
    strength: 80,
    title: "The stolen lantern",
    what: "Somebody stole my lantern, and I won it back on the pier.",
    date: "2026-03-08",
    seen: "2026-03-08",
    sections: [{ date: "2026-03-08", text }],
    cast: [VISITOR, { id: "tobin-vell", name: "Tobin Vell" }],
    places: ["lamp_hall"],
    said: [{ chatId: "huddle:pier", from: 7, to: 9 }],
    to: [],
    ...more,
  });

/** Whoever goes by a visitor's name now. */
let visitor = VISITOR;
/** What was looked for in their chats. */
const searched: { readonly pages?: readonly PageLink[] }[] = [];

const said = (text: string) => ({
  agentId: "mara-vell",
  stimulus: `- [Hope \`hope-marrow\` 09:00] (chat:direct:hope-marrow): ${text}`,
  now,
});

describe("a story's page", () => {
  it("tells it with links, and dates it", () => {
    const id = keep();
    expect(id).toBe("2026-03-08-the-stolen-lantern-1");
    const text = read(`stories/${id}.md`);
    expect(text).toContain("[[discord-abc123|saltyfan]] bet me");
    expect(text).toContain("with [[tobin-vell|Tobin Vell]] and");
    expect(parsePage(text, `stories/${id}.md`)).toMatchObject({
      kind: "story",
      name: "The stolen lantern",
      lead: "Somebody stole my lantern, and I won it back on the pier.",
      date: "2026-03-08",
      strength: 80,
      touched: ["discord-abc123", "tobin-vell", "lamp_hall"],
      sections: [{ title: "Mar 8" }],
      problems: [],
    });
    // Another that day about the same is another page.
    expect(keep({ n: 2 })).toBe(id.replace(/1$/, "2"));
  });

  it("goes on with what came later, and keeps what people wrote", () => {
    const id = keep();
    const file = path.join(wiki(), `stories/${id}.md`);
    writeFileSync(
      file,
      `${readFileSync(file, "utf8").replace("strength: 80", "strength: 90")}\n## Notes\n\n- 2026-03-08 (my guess, think so): He let me win.\n`,
    );
    const first = { date: "2026-03-08", text: "I chased him down the pier." };
    const night = { date: "2026-03-08", text: "I hid it under the bed." };
    const taken = {
      date: "2026-03-10",
      text: "# Hope Marrow took it while I slept.",
    };
    const later = {
      page: id,
      what: "I won my lantern back, and lost it to Hope.",
      seen: "2026-03-10",
      cast: [{ id: "hope-marrow", name: "Hope Marrow" }],
      places: [],
    };
    expect(keep({ ...later, sections: [first, night] })).toBe(id);
    // The same again, as after a restart that came before it was noted down.
    for (let i = 0; i < 2; i += 1)
      expect(keep({ ...later, sections: [first, night, taken] })).toBe(id);
    const text = read(`stories/${id}.md`);
    expect(text.match(/chased him down the pier/g)).toHaveLength(1);
    expect(text.match(/took it while I slept/g)).toHaveLength(1);
    const page = parsePage(text, `stories/${id}.md`);
    expect(page).toMatchObject({
      name: "The stolen lantern",
      date: "2026-03-08",
      seen: "2026-03-10",
      strength: 90,
      touched: ["discord-abc123", "tobin-vell", "lamp_hall", "hope-marrow"],
      notes: [{ text: "He let me win." }],
      problems: [],
    });
    expect(page.lead).toMatch(/^I won my lantern back, and lost it to /);
    // One day is one part, however often it was gone back to.
    expect(page.sections.map(({ title }) => title)).toEqual([
      "Mar 8",
      "Mar 10",
    ]);
    expect(page.sections[0].text).toMatch(/I hid it under the bed\.$/);
    // One whose page was deleted is told whole again.
    rmSync(file);
    keep({ ...later, sections: [first, night, taken] });
    expect(read(`stories/${id}.md`)).toContain("chased him down the pier");
  });

  it("links a story with the one it came out of, on both pages", () => {
    const from = keep();
    const boat = { n: 2, title: "Tobin's [boat]", from };
    const id = keep({ ...boat, to: ["2026-03-01-gone"] });
    keep({ ...boat, page: id });
    expect(
      parsePage(read(`stories/${id}.md`), "stories/x.md").sections.at(-1),
    ).toEqual({
      title: "Linked stories",
      text: `- came out of [[${from}|The stolen lantern]]`,
      knownBy: [],
    });
    expect(
      parsePage(read(`stories/${from}.md`), "stories/x.md").sections.at(-1),
    ).toMatchObject({ text: `- led to [[${id}|Tobin's boat]]` });
  });

  it("makes a page for whoever is in it and had none", () => {
    const before = read("characters/tobin-vell.md");
    const id = keep({
      cast: [
        VISITOR,
        { id: "tobin-vell", name: "Tobin Vell" },
        { id: "guest:discord-zzz", name: "lurker" },
      ],
    });
    expect(
      parsePage(read("characters/discord-abc123.md"), "characters/x.md"),
    ).toMatchObject({
      kind: "person",
      name: "saltyfan",
      personId: VISITOR.id,
      learned: "seen it",
      notes: [{ date: "2026-03-08" }],
      links: [id],
      problems: [],
    });
    expect(read("characters/tobin-vell.md")).toBe(before);
    // Someone the telling leaves out was only around.
    expect(existsSync(path.join(wiki(), "characters/discord-zzz.md"))).toBe(
      false,
    );
    // A visitor has no page in the world, which is no mistake.
    expect(
      memory.lint("mara-vell").filter(({ page }) => page.includes("discord")),
    ).toEqual([]);
  });

  it("knows a visitor by the short of the name they go by", () => {
    const as = (name: string, text: string) => {
      rmSync(path.join(wiki(), "characters/discord-abc123.md"), {
        force: true,
      });
      keep({ text, cast: [{ id: VISITOR.id, name }] });
      return existsSync(path.join(wiki(), "characters/discord-abc123.md"));
    };
    expect(as("ann (night courier) 🌙", "Thanks to Ann-san's key!")).toBe(true);
    expect(as("Ann 🌙 | Chess Club", "Ann laughed.")).toBe(true);
    // Not in another name or word, nor as a character's.
    expect(as("ann (night courier)", "Mary-Ann ran by Annex 2.")).toBe(false);
    expect(as("Safe", "I got home safe.")).toBe(false);
    expect(as("Tobin | fan", "Tobin laughed.")).toBe(false);
  });

  it("never takes a visitor for the character whose name they go by", () => {
    const before = read("characters/tobin-vell.md");
    const id = keep({ cast: [{ id: VISITOR.id, name: "Tobin Vell" }] });
    expect(existsSync(path.join(wiki(), "characters/discord-abc123.md"))).toBe(
      false,
    );
    expect(read("characters/tobin-vell.md")).toBe(before);
    expect(read(`stories/${id}.md`)).not.toContain("discord-abc123");
  });

  it("links whatever a visitor calls themselves", () => {
    expect(
      withLinks("I beat [x]|Ann today.", [{ id: "a", names: ["[x]|Ann"] }]),
    ).toBe("I beat [[a|x Ann]] today.");
  });

  it("goes by its date where its words have no Latin letters", () => {
    expect(storyId("2026-03-08", "盗まれた灯り", 7)).toBe("2026-03-08-7");
  });

  it("never writes over another's page, and tells one tried again once", () => {
    const ids = [
      keep({ n: 1, title: "lantern chase" }),
      keep({ n: 2, title: "lantern chase-3" }),
      keep({ n: 3, title: "lantern chase" }),
    ];
    expect(new Set(ids).size).toBe(3);
    const before = read(`stories/${ids[2]}.md`);
    expect(keep({ n: 3, title: "lantern chase" })).toBe(ids[2]);
    expect(read(`stories/${ids[2]}.md`)).toBe(before);
  });

  it("links whole names only, each once, the longest it goes by", () => {
    expect(
      withLinks("Marathon day. Mara Vell ran, Mara won.", [
        { id: "mara", names: ["Mara", "Mara Vell"] },
        { id: "vell", names: ["Vell"] },
      ]),
    ).toBe("Marathon day. [[mara|Mara Vell]] ran, Mara won.");
    expect(
      withLinks("Ann Lee came. Ann went.", [
        { id: "a", names: ["Ann"] },
        { id: "b", names: ["Ann Lee"] },
      ]),
    ).toBe("[[b|Ann Lee]] came. [[a|Ann]] went.");
  });
});

describe("recalling a story", () => {
  it("comes to mind when what is said is near it, told as they'd tell it", async () => {
    keep();
    const { onYourMind } = await memory.prefetch(
      said("Did anyone catch that lantern thief on the pier?"),
      { turn: true },
    );
    expect(onYourMind).toContain("The stolen lantern (Mar 8)");
    expect(onYourMind).toContain("I won it back on the pier.");
    const other = await memory.prefetch(said("What about the Tide Tax?"));
    expect(other.onYourMind).not.toContain("lantern");
    expect(await call("recall", { query: "stolen lantern" })).toContain(
      "chased him down the pier",
    );
  });

  it("comes to mind in short, and is recalled in full", async () => {
    const id = keep({
      sections: [
        {
          date: "2026-03-08",
          text: "It began at breakfast. Hope Marrow had hidden the oil.\n\nI fell off the crane, twice.",
        },
        { date: "2026-03-10", text: "A gull took the coins at noon." },
      ],
    });
    // Whoever only the full account names is in it too.
    expect(read(`stories/${id}.md`)).toContain(
      "[[hope-marrow|Hope Marrow]] had hidden the oil.\n\n",
    );
    const other = keep({
      n: 5,
      title: "Tobin's boat",
      what: "We took it out.",
      text: "It sank.",
      from: id,
    });
    expect(other).toContain("boat");
    const { onYourMind } = await memory.prefetch(
      said("Did anyone catch that lantern thief on the pier?"),
      { turn: true },
    );
    expect(onYourMind).toContain("I won it back on the pier");
    expect(onYourMind).toContain("led to Tobin's boat");
    expect(onYourMind).not.toMatch(/breakfast|crane|gull/);
    expect(await call("recall", { query: "The stolen lantern" })).toMatch(
      /breakfast[^]*crane, twice[^]*gull/,
    );
    // Also by a turn only the full account has.
    expect(await call("recall", { query: "gull coins noon" })).toContain(
      "stolen lantern",
    );
  });

  it("puts the strong before the weak, and shows two at most", async () => {
    for (const [n, strength] of [40, 95, 41, 70].entries())
      keep({ n, title: `lantern chase number ${n}`, strength });
    const { ids } = await memory.prefetch(
      said("Remember the lantern chase with the thief on the pier?"),
    );
    expect(ids.filter((id) => id.startsWith("2026-"))).toEqual([
      "2026-03-08-lantern-chase-number-1-1",
      "2026-03-08-lantern-chase-number-3-3",
    ]);
  });

  it("brings back first what was recalled since, of two as strong", async () => {
    const dawn = keep({ title: "the lantern in the dawn frost" });
    const dusk = keep({ n: 2, title: "the lantern in the dusk rain" });
    const first = async () =>
      (await memory.prefetch(said("the lantern on the pier?"))).ids.find((id) =>
        [dawn, dusk].includes(id),
      );
    expect(await first()).toBe(dusk);
    for (let day = 1; day <= 3; day += 1) {
      now = NOW + day * DAY;
      const found = await call("recall", { query: "dawn frost" });
      expect(found).toContain("the lantern in the dawn frost (Mar 8)");
      expect(found).not.toContain("dusk");
    }
    expect(await first()).toBe(dawn);
  });

  it("counts what came to mind in a turn, not what was only looked at", async () => {
    const id = keep();
    const cue = said("Did anyone catch that lantern thief on the pier?");
    const counted = () =>
      (
        stores.get("familiarity")?.get("mara-vell") as
          Record<string, { count: number }> | undefined
      )?.[id]?.count;
    expect((await memory.prefetch(cue)).ids).toContain(id);
    expect(counted()).toBeUndefined();
    await memory.prefetch(cue, { turn: true });
    await vi.waitFor(() => expect(counted()).toBe(1));
    // Once a day, however often it comes up.
    now = NOW + 3_600_000;
    await memory.prefetch({ ...cue, now }, { turn: true });
    now = NOW + 2 * DAY;
    await memory.prefetch({ ...cue, now }, { turn: true });
    await vi.waitFor(() => expect(counted()).toBe(2));
  });

  it("fades by how strong it was, and holds when it is thought of again", () => {
    const at = (days: number) => NOW + days * DAY;
    const how = (strength: number, days: number, again?: number) =>
      storyActivation(
        { date: new Date(NOW).toISOString().slice(0, 10), strength },
        again === undefined
          ? undefined
          : {
              recent: [at(again)],
              count: 1,
              first: at(again),
              since: at(again),
            },
        at(days),
        0.5,
      );
    // Counted from the last of it.
    expect(
      storyActivation(
        {
          date: "2026-01-01",
          seen: new Date(NOW).toISOString().slice(0, 10),
          strength: 60,
        },
        undefined,
        NOW,
        0.5,
      ),
    ).toBe(how(60, 0));
    // 25 points more last ten times as long.
    expect(how(65, 100)).toBeCloseTo(how(40, 10), 1);
    expect(how(40, 30, 28)).toBeGreaterThan(how(40, 10));
  });
});

describe("a visitor", () => {
  it("gets a person's page under their id, never someone else's", async () => {
    expect(
      await call("remember", {
        about: "saltyfan",
        note: "Bets on everything.",
        source: "told by saltyfan",
      }),
    ).toBe("Noted, about saltyfan.");
    expect(read("characters/discord-abc123.md")).toContain(
      'peer_id: "guest:discord-abc123"',
    );
    // They come to mind when they write, and are nobody to go looking for.
    const { onYourMind, roster } = await memory.prefetch({
      agentId: "mara-vell",
      stimulus: `- [saltyfan \`${VISITOR.id}\` 09:00] (chat:group:dock): Bets?`,
      seeds: [VISITOR.id],
      now,
    });
    expect(onYourMind).toContain("Bets on everything.");
    expect(onYourMind).toContain(VISITOR.id);
    expect(roster).not.toContain("saltyfan");

    // Someone else goes by that name now.
    visitor = { id: "guest:discord-new", name: "saltyfan" };
    await call("remember", { about: "saltyfan", note: "Hates bets." });
    expect(read("characters/discord-new.md")).toContain("Hates bets.");
    await call("remember", { about: "discord-abc123", note: "Gone quiet." });
    expect(read("characters/discord-abc123.md")).toContain("Gone quiet.");
    expect(read("characters/discord-abc123.md")).not.toContain("Hates bets.");
  });
});

describe("someone's page", () => {
  const ann = { id: "guest:discord-ann", name: "Ann (night courier)" };

  it("knows who is in what happened, by the names they go by", () => {
    const found = memory.people.namedIn(
      "mara-vell",
      ["Ann lent me a key.", "Tobin Vell ran.", "Ann laughed at Tobin Vell."],
      [ann, { id: "tobin-vell", name: "Tobin Vell" }],
    );
    expect(found).toEqual([
      {
        person: { id: "discord-ann", name: ann.name, personId: ann.id },
        texts: [0, 2],
      },
      { person: { id: "tobin-vell", name: "Tobin Vell" }, texts: [1, 2] },
    ]);
  });

  it("changes how things stand and leaves the rest as it was", () => {
    const tobin = { id: "tobin-vell", name: "Tobin Vell" };
    const before = memory.people.view("mara-vell", tobin)!;
    expect(before.lead).not.toBe("");
    memory.people.keep("mara-vell", tobin, {
      lately: "We are not talking.",
      openThreads: ["He owes me a lantern."],
    });
    memory.people.keep("mara-vell", tobin, { lately: "We made up." });
    expect(memory.people.view("mara-vell", tobin)).toEqual({
      ...before,
      lately: "We made up.",
      openThreads: ["He owes me a lantern."],
    });
    // Nothing is open any more.
    memory.people.keep("mara-vell", tobin, { openThreads: [] });
    expect(memory.people.view("mara-vell", tobin)!.openThreads).toEqual([]);
  });

  it("is begun for someone new, and shows when they are there", async () => {
    const person = { id: "discord-ann", name: ann.name, personId: ann.id };
    expect(memory.people.view("mara-vell", person)).toBeUndefined();
    memory.people.keep("mara-vell", person, {
      relation: "courier",
      lead: "She brings me things at night.",
    });
    expect(
      parsePage(read("characters/discord-ann.md"), "characters/x.md"),
    ).toMatchObject({
      personId: ann.id,
      relation: "courier",
      lead: "She brings me things at night.",
      problems: [],
    });
    memory.people.keep(
      "mara-vell",
      { id: "hope-marrow", name: "Hope Marrow" },
      { lately: "She hides from me." },
    );
    expect((await memory.prefetch(said("Hello!"))).onYourMind).toContain(
      "Lately: She hides from me.",
    );
  });
});

describe("what they learned", () => {
  const ann = { id: "guest:discord-ann", name: "Ann (night courier)" };
  const learn = (
    ...lessons: Parameters<MemoryService["learning"]["learn"]>[1]["lessons"]
  ) =>
    memory.learning.learn("mara-vell", {
      date: "2026-03-08",
      lately: "Tired, and glad of it.",
      cast: [ann],
      lessons,
    });
  const own = () =>
    readFileSync(path.join(root, "agents/mara-vell/MEMORY.md"), "utf8");

  it("is on the page of whom it is about, linked to the story behind it", async () => {
    const story = keep();
    learn({
      about: "Hope Marrow",
      text: "She knows who took it, so I will ask her first.",
      from: [story, "gone"],
      said: [{ chatId: "direct:hope", from: 3, to: 4 }],
    });
    const page = parsePage(
      read("characters/hope-marrow.md"),
      "characters/x.md",
    );
    expect(page.problems).toEqual([]);
    expect(page.links).toContain(story);
    expect(page.said).toEqual([{ chatId: "direct:hope", from: 3, to: 4 }]);
    // With them there, it is there to go by.
    expect((await memory.prefetch(said("Hello!"))).onYourMind).toContain(
      "She knows who took it, so I will ask her first. (from The stolen lantern)",
    );
    expect(memory.learning.lessons("mara-vell")).toEqual([
      {
        date: "2026-03-08",
        text: "She knows who took it, so I will ask her first.",
        about: "Hope Marrow",
        page: "hope-marrow",
      },
    ]);
  });

  it("leaves what else is written there, and lets only old lessons go", () => {
    const file = path.join(root, "agents/mara-vell/MEMORY.md");
    writeFileSync(
      file,
      "# Mara\n\n## What I learned\n\nIn my own words:\n\n- Look twice.\n  - Always.\n",
    );
    for (let i = 1; i <= 8; i += 1)
      learn({ about: "me", text: `Lesson ${i}.`, from: [], said: [] });
    expect(own()).toContain("In my own words:\n\n- Look twice.\n  - Always.");
    expect(own()).toContain("# Mara");
    expect(
      memory.learning.lessons("mara-vell").map(({ text }) => text),
    ).toEqual([8, 7, 6, 5, 4, 3].map((i) => `Lesson ${i}.`));
  });

  it("goes in their own memory when it is about nothing with a name", () => {
    const sentence = "the way that everybody ".repeat(20).trim();
    learn(
      { about: "?", text: "Things end.", from: [], said: [] },
      { about: sentence, text: "People talk.", from: [], said: [] },
      { about: "admin key", text: "Everyone wants it.", from: [], said: [] },
    );
    expect(own()).toContain("Things end.");
    expect(own()).toContain("People talk.");
    expect(read("concepts/admin_key.md")).toContain("Everyone wants it.");
  });

  it("begins a page for a thing or a visitor, one for each", () => {
    learn(
      {
        about: "The Admin Key",
        text: "It opens everything.",
        from: [],
        said: [],
      },
      { about: "admin key", text: "Everyone wants it.", from: [], said: [] },
      { about: "Ann", text: "She comes at night.", from: [], said: [] },
    );
    expect(read("concepts/admin_key.md")).toContain(
      "## What I learned\n\n- 2026-03-08: Everyone wants it.\n- 2026-03-08: It opens everything.\n",
    );
    expect(
      parsePage(read("characters/discord-ann.md"), "characters/x.md").personId,
    ).toBe(ann.id);
  });

  it("is theirs to go by when it is about themselves, once, the latest few", () => {
    writeFileSync(
      path.join(root, "agents/mara-vell/MEMORY.md"),
      "# Me\n\n## Plans recorded for 2020-01-01\n\n- Tea.\n",
    );
    const brag = { about: "me", text: "I brag too soon.", from: [], said: [] };
    learn(brag, { ...brag, about: "Mara Vell" });
    expect(own().match(/I brag too soon/g)).toHaveLength(1);
    expect(own()).toContain("## Lately\n\nTired, and glad of it.");
    // Plans of days gone by leave as the day is gone over.
    expect(own()).not.toContain("Tea.");
    for (let i = 0; i < 9; i += 1) learn({ ...brag, text: `Lesson ${i}.` });
    expect(own()).not.toContain("I brag too soon");
    expect(memory.learning.lessons("mara-vell")).toHaveLength(6);
  });

  it("takes the place of what was wrong, wherever that was", () => {
    learn({ about: "admin key", text: "It is a fake.", from: [], said: [] });
    const [instead] = memory.learning.lessons("mara-vell");
    learn({
      about: "me",
      text: "I doubt too much.",
      from: [],
      said: [],
      instead,
    });
    expect(memory.learning.lessons("mara-vell")).toEqual([
      { date: "2026-03-08", text: "I doubt too much.", about: "me" },
    ]);
  });

  it("leaves a copy of how they started, before the first of it", () => {
    const workspace = path.join(root, "agents/mara-vell");
    const start = path.join(workspace, ".start");
    rmSync(path.join(workspace, "wiki/days"), { recursive: true, force: true });
    const before = read("characters/tobin-vell.md");
    memory.people.keep(
      "mara-vell",
      { id: "tobin-vell", name: "Tobin Vell" },
      { lately: "We made up." },
    );
    keep();
    expect(
      readFileSync(path.join(start, "wiki/characters/tobin-vell.md"), "utf8"),
    ).toBe(before);
    expect(existsSync(path.join(start, "wiki/stories"))).toBe(false);
  });
});

it("lists what was said that a page comes from, each stretch once", () => {
  const id = keep();
  const listed = () => parsePage(read(`stories/${id}.md`), "stories/x.md").said;
  expect(listed()).toEqual([{ chatId: "huddle:pier", from: 7, to: 9 }]);
  const later = { chatId: "huddle:pier", from: 20, to: 24 };
  keep({ page: id, said: [later, { chatId: "huddle:pier", from: 7, to: 9 }] });
  expect(listed()).toEqual([{ chatId: "huddle:pier", from: 7, to: 9 }, later]);
  // Someone met every day keeps the latest.
  const tobin = { id: "tobin-vell", name: "Tobin Vell" };
  memory.people.keep(
    "mara-vell",
    tobin,
    { lately: "Always here." },
    Array.from({ length: 50 }, (_, i) => ({ ...later, from: i, to: i })),
  );
  const { said: kept, problems } = parsePage(
    read("characters/tobin-vell.md"),
    "characters/x.md",
  );
  expect(problems).toEqual([]);
  expect(kept).toHaveLength(40);
  expect(kept[0].from).toBe(10);
});

it("brings what was said in a story when they recall it, not in passing", async () => {
  const id = keep();
  const saidIn = () =>
    searched.at(-1)?.pages?.flatMap((page) => page.said ?? []);
  await call("recall", { query: "the stolen lantern" });
  expect(saidIn()).toEqual([{ chatId: "huddle:pier", from: 7, to: 9 }]);
  expect(searched.at(-1)?.pages?.map((page) => page.id)).toContain(id);
  await memory.prefetch(said("Your stolen lantern!"), {
    episodes: { hours: 24, count: 4, tokens: 900 },
  });
  expect(searched).toHaveLength(2);
  expect(saidIn()).toEqual([]);
});
