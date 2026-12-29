import { describe, expect, it } from "vitest";
import { openMessageDatabase } from "../messaging/message-database.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import { bundledSkillText } from "../skill-text.ts";
import { due, lookBack, type LookDeps, rate, setAside } from "./look.ts";
import { askModel, createPasses, registerStories } from "./register.ts";
import { openStoryDatabase } from "./story-database.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 0, 5, 8);
const NAMES: Record<string, string> = {
  mara: "Mara Vell",
  tobi: "Tobi Lund",
  roof: "The Roof",
};

/** A small world: what is said, what the model answers, and the clock. */
function world(config: Partial<LookDeps["config"]> = {}) {
  const messages = openMessageDatabase({ path: ":memory:" });
  const store = openStoryDatabase({ path: ":memory:" });
  const prompts: string[] = [];
  const replies: unknown[] = [];
  const pages: Parameters<LookDeps["keepPage"]>[] = [];
  let now = START;
  let sequence = 0;
  const cast = new Set(["mara"]);
  const deps: LookDeps = {
    store,
    messages,
    config: {
      lookAfterChars: 18_000,
      lookAfterHours: 24,
      patience: 4,
      pageFrom: 40,
      ...config,
    },
    characters: () => cast,
    nameOf: (id) => NAMES[id] ?? id,
    namesOf: (id) => [id, ...(NAMES[id]?.split(" ") ?? [])],
    placeName: (id) => NAMES[id] ?? id,
    text: bundledSkillText(),
    ask: async (prompt) => {
      prompts.push(prompt);
      const reply = replies.shift();
      return typeof reply === "string" ? reply : JSON.stringify(reply);
    },
    keepPage: (...page) => {
      pages.push(page);
      return `page-${pages.length}`;
    },
    now: () => now,
  };
  setAside(deps);
  const say = async (
    sender: string,
    text: string,
    {
      chatId = "huddle:a",
      audience = ["mara", "tobi"],
      unread = [] as readonly string[],
      after = MINUTE,
      name = NAMES[sender] ?? sender,
    } = {},
  ) => {
    now += after;
    sequence += 1;
    const delivery: MessageDelivery = {
      id: `m${sequence}`,
      sequence,
      sender,
      senderName: name,
      chatId,
      audience,
      params: { text, requestId: `r${sequence}` },
      timestamp: now,
      copies: audience.map((agentId) => ({
        agentId,
        sessionKey: `agent:${agentId}:chat:${chatId}`,
        role: agentId === sender ? "assistant" : "user",
        messageId: `${sequence}:${agentId}`,
        published: true,
        notified: true,
        ...(agentId === sender || unread.includes(agentId)
          ? {}
          : { readAt: now }),
      })),
    };
    await messages.register(delivery.id, delivery, { placeId: "roof" });
  };
  /** Time passes, and what was said is set aside. */
  const pass = (ms = HOUR) => {
    now += ms;
    setAside(deps);
  };
  const story = (
    after: string,
    blocks: number[],
    over: "yes" | "no" = "yes",
  ) => ({
    after,
    blocks,
    ended: over === "yes" ? "got it" : "still going",
    over,
    telling: `I was after it: ${after}.`,
  });
  return { deps, store, cast, prompts, replies, pages, say, pass, story };
}

/** Answers about a story, and the least that tells it. */
const told = (answers: object) => `${JSON.stringify(answers)}\n\nIt was.`;

const about = (stories: readonly { about: string }[]) =>
  stories.map((one) => one.about);

describe("setting lines aside", () => {
  it("keeps what they said and took in, as they'd know it", async () => {
    const { deps, store, say, pass } = world();
    await say("mara", "Give me  the\nkey!");
    await say("tobi", "Never.");
    await say("tobi", "Psst.", { unread: ["mara"] });
    await say("guest:1", "Hello", { name: "Ann" });
    pass();
    expect(store.lines("mara", 9_999)).toMatchObject([
      { text: "you: Give me the key!", own: true, place: "The Roof" },
      { text: "Tobi Lund: Never.", own: false, company: ["Tobi Lund"] },
      { text: "Ann (visitor): Hello" },
    ]);
    // Only for those whose stories are kept.
    expect(store.lines("tobi", 9_999)).toEqual([]);
    expect(due(deps)).toEqual([]);
  });

  it("lets a crowd pass by, but for their own lines and those naming them", async () => {
    const { store, say, pass } = world();
    const crowd = {
      chatId: "group:all",
      audience: ["mara", ...Array.from({ length: 30 }, (_, i) => `p${i}`)],
    };
    await say("p1", "Lunch?", crowd);
    await say("p2", "Ask Mara.", crowd);
    await say("p3", "Maraschino, please.", crowd);
    await say("mara", "Me?", crowd);
    pass();
    expect(store.lines("mara", 9_999).map((line) => line.text)).toEqual([
      "p2: Ask Mara.",
      "you: Me?",
    ]);
  });

  it("waits until a line had time to be read", async () => {
    const { store, say, pass } = world();
    await say("mara", "Hm.");
    pass(MINUTE);
    expect(store.lines("mara", 9_999)).toEqual([]);
    pass();
    expect(store.lines("mara", 9_999)).toHaveLength(1);
  });

  it("begins at the present, also after days switched off", async () => {
    const { store, say, pass } = world();
    await say("mara", "Long ago.");
    pass(72 * HOUR);
    await say("mara", "Now.");
    pass();
    expect(store.lines("mara", 9_999).map((line) => line.text)).toEqual([
      "you: Now.",
    ]);
  });
});

describe("looking back", () => {
  it("comes when enough was said, or after a day", async () => {
    const { deps, say, pass } = world({ lookAfterChars: 1_000 });
    await say("mara", "Morning.");
    pass();
    expect(due(deps)).toEqual([]);
    pass(24 * HOUR);
    expect(due(deps)).toEqual(["mara"]);

    const busy = world({ lookAfterChars: 1_000 });
    for (let i = 0; i < 12; i += 1) await busy.say("mara", "la ".repeat(40));
    busy.pass();
    expect(due(busy.deps)).toEqual(["mara"]);
  });

  it("tells a story once, whole, when it ends after a look", async () => {
    const { deps, store, prompts, replies, say, pass, story } = world();
    for (const line of ["Tea first.", "Hot!", "Done."])
      await say("mara", line, { chatId: "huddle:tea" });
    await say("mara", "Give me the key!");
    await say("tobi", "Catch me!");
    pass();
    replies.push({
      stories: [story("Mara after tea", [1]), story("the key", [2], "no")],
    });
    await lookBack(deps, "mara");
    expect(about(store.stories("mara", 9))).toEqual(["Mara after tea"]);
    // Only the open story's lines wait.
    expect(store.lines("mara", 9_999).map((line) => line.text)).toEqual([
      "you: Give me the key!",
      "Tobi Lund: Catch me!",
    ]);

    await say("mara", "Got you.", { chatId: "huddle:b" });
    await say("mara", "And the key.", { chatId: "huddle:b" });
    pass();
    replies.push({ stories: [story("Mara after the key", [1, 2])] });
    await lookBack(deps, "mara");
    expect(prompts[1]).toContain("you: Give me the key!");
    expect(prompts[1]).toContain("you: And the key.");
    expect(prompts[1]).not.toContain("Hot!");
    const [kept] = store.stories("mara", 9);
    expect(kept).toMatchObject({
      about: "Mara after the key",
      over: true,
      ownLines: 3,
    });
    expect(kept.from).toBeLessThan(kept.to);
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("is reminded of what they kept where its lines are read again", async () => {
    const { deps, prompts, replies, say, pass, story } = world();
    const crowd = {
      chatId: "group:all",
      audience: ["mara", ...Array.from({ length: 30 }, (_, i) => `p${i}`)],
    };
    await say("mara", "Tea!", crowd);
    for (const line of ["Hot!", "Done."])
      await say("mara", line, { chatId: "huddle:tea" });
    for (const line of ["Give me the key!", "Now!"]) await say("mara", line);
    pass();
    replies.push({
      stories: [
        story("Mara after tea", [1, 2]),
        story("Mara after the key", [1, 3], "no"),
      ],
    });
    await lookBack(deps, "mara");
    expect(prompts[0]).not.toContain("You already keep these");
    // The crowd's lines wait for the key, and hold the tea as well.
    replies.push({ stories: [] });
    await lookBack(deps, "mara");
    expect(prompts[1]).toContain("you: Tea!");
    expect(prompts[1]).toContain(
      "You already keep these stories:\n\nK1 (08:03): Mara after tea -> got it",
    );
  });

  it.each([
    ["not for a few words more", 3, []],
    ["but goes on with it by what is new", 6, [["a drink", 1, 6]]],
  ])("doesn't keep a told story again, %s", async (_, times, more) => {
    const { deps, store, replies, say, pass, story } = world();
    const crowd = {
      chatId: "group:all",
      audience: ["mara", ...Array.from({ length: 30 }, (_, i) => `p${i}`)],
    };
    for (const [times, chat] of [
      [10, crowd],
      [12, { chatId: "huddle:b" }],
      [12, { chatId: "huddle:c" }],
    ] as const)
      for (let i = 0; i < times; i += 1) await say("mara", "Mine!", chat);
    pass();
    const key = (blocks: number[]) => story("Mara after the key", blocks, "no");
    replies.push({
      stories: [story("Mara after the soda", [1, 2]), key([1, 3])],
    });
    await lookBack(deps, "mara");
    // The crowd's lines wait for the key, and hold the soda as well.
    expect(
      store.lines("mara", 9_999).map(({ told }) => told ?? "not yet"),
    ).toEqual([...Array(10).fill(1), ...Array(12).fill("not yet")]);
    replies.push({ stories: [story("a drink", [1]), key([1, 2])] });
    await lookBack(deps, "mara");
    expect(about(store.stories("mara", 9))).toEqual(["Mara after the soda"]);

    for (let i = 0; i < times; i += 1)
      await say("mara", "Ha!", { chatId: "huddle:d" });
    pass();
    replies.push({ stories: [story("a drink", [1, 3])] });
    await lookBack(deps, "mara");
    expect(
      store
        .stories("mara", 9)
        .slice(0, -1)
        .map(({ about, partOf, ownLines }) => [about, partOf, ownLines]),
    ).toEqual(more);
  });

  it("goes on with a story it kept, and only with what is new of it", async () => {
    const { deps, store, prompts, replies, say, pass, story } = world();
    const three = async (text: string) => {
      for (let i = 0; i < 3; i += 1) await say("mara", text);
      pass();
    };
    const parts = () =>
      store
        .stories("mara", 9)
        .map(({ n, about, ownLines, partOf }) => [n, about, ownLines, partOf]);
    await three("Mine!");
    replies.push({ stories: [story("Mara after the key", [1])] });
    await lookBack(deps, "mara");

    // The model says so, by the id it was shown.
    await three("Thief!");
    replies.push({
      stories: [{ ...story("the key thief", [1]), partOf: "K1" }],
    });
    await lookBack(deps, "mara");
    expect(parts()[0]).toEqual([2, "the key thief", 3, 1]);

    // Or its words do, when it goes on soon after.
    await three("The box!");
    replies.push({ stories: [story("Mara after the music box", [1])] });
    await lookBack(deps, "mara");
    await three("The box again!");
    replies.push({ stories: [story("the lost music box", [1])] });
    await lookBack(deps, "mara");
    expect(parts().slice(0, 2)).toEqual([
      [4, "the lost music box", 3, 3],
      [3, "Mara after the music box", 3, undefined],
    ]);
    // Shown as one, as it stands, the last to move at the end.
    expect(prompts[3]).toMatch(
      /K1 \(\d\d:\d\d\): Mara after the key -> got it\nK2 .*Mara after the music box -> got it\n/,
    );
  });

  it("links a story with the one it grew out of", async () => {
    const { deps, store, replies, say, pass, story } = world();
    for (const chatId of ["huddle:a", "huddle:b", "huddle:c"])
      for (let i = 0; i < 3; i += 1) await say("mara", "Mine!", { chatId });
    pass();
    replies.push({
      stories: [
        { ...story("the key", [1]), id: "S1", cameFrom: "S3" },
        { ...story("the boat", [2]), id: "S2", cameFrom: "S1" },
        { ...story("the storm", [3], "no"), id: "S3", cameFrom: "K7" },
      ],
    });
    await lookBack(deps, "mara");
    const links = () =>
      store
        .stories("mara", 9)
        .map(({ about, cameFrom }) => [about, cameFrom])
        .toReversed();
    // Never with what comes later, or with what there is none of.
    expect(links()).toEqual([
      ["the key", undefined],
      ["the boat", 1],
    ]);
    replies.push({
      stories: [{ ...story("the storm", [1]), id: "S1", cameFrom: "K2" }],
    });
    await lookBack(deps, "mara");
    expect(links().at(-1)).toEqual(["the storm", 2]);

    // Nor does it go on with one it has no word in common with, as is said.
    for (let i = 0; i < 3; i += 1) await say("mara", "Cake!");
    pass();
    replies.push({ stories: [{ ...story("the cake", [1]), partOf: "K3" }] });
    await lookBack(deps, "mara");
    expect(store.stories("mara", 1)).toMatchObject([
      { about: "the cake", cameFrom: 3 },
    ]);
    expect(store.stories("mara", 1)[0].partOf).toBeUndefined();
  });

  it("keeps a story that never ends as it stands, after enough looks", async () => {
    const { deps, store, replies, say, pass, story } = world({ patience: 3 });
    for (let i = 0; i < 3; i += 1) await say("mara", "Where is it?");
    pass();
    for (let look = 0; look < 3; look += 1) {
      expect(store.stories("mara", 9)).toEqual([]);
      replies.push({ stories: [story("the lost key", [1], "no")] });
      await lookBack(deps, "mara");
      pass(24 * HOUR);
      // With nothing new said, a story still waiting is looked at daily.
      expect(due(deps)).toEqual(look < 2 ? ["mara"] : []);
    }
    expect(store.stories("mara", 9)).toMatchObject([
      { about: "the lost key", over: false },
    ]);
  });

  it("asks no one about a day they only watched, and keeps no story of others", async () => {
    const { deps, store, prompts, replies, say, pass, story } = world();
    await say("tobi", "I'm off.");
    pass();
    await lookBack(deps, "mara");
    expect(prompts).toEqual([]);
    expect(store.lines("mara", 9_999)).toEqual([]);

    await say("tobi", "My bike is gone!");
    await say("mara", "Oh no.");
    pass();
    replies.push({ stories: [story("Tobi after the bike", [1])] });
    await lookBack(deps, "mara");
    expect(store.stories("mara", 9)).toEqual([]);
  });

  it("tries lines again that got no answer, but not forever", async () => {
    const { deps, store, replies, say, pass } = world({ patience: 2 });
    for (let i = 0; i < 3; i += 1) await say("mara", "Hey.");
    pass();
    replies.push("I'd rather not.", "Still no.");
    await expect(lookBack(deps, "mara")).rejects.toThrow("no JSON");
    expect(store.lines("mara", 9_999)).toHaveLength(3);
    await expect(lookBack(deps, "mara")).rejects.toThrow("no JSON");
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("loses nothing when the model can't be reached", async () => {
    const { deps, store, say, pass } = world({ patience: 0 });
    for (let i = 0; i < 3; i += 1) await say("mara", "Hey.");
    pass();
    const ask = () => Promise.reject(new Error("offline"));
    await expect(lookBack({ ...deps, ask }, "mara")).rejects.toThrow("offline");
    expect(store.lines("mara", 9_999)).toHaveLength(3);
    expect(store.fresh().get("mara")?.chars).toBeGreaterThan(0);
  });
});

it("adds up plain answers about a story, and gives a strong one a page", async () => {
  const { deps, store, prompts, replies, pages, say, pass, story } = world();
  for (let i = 0; i < 3; i += 1) await say("mara", "Mine!");
  await say("guest:1", "Run!", { name: "Ann" });
  pass();
  replies.push({ stories: [story("Mara after the key", [1])] });
  await lookBack(deps, "mara");
  const [unrated] = store.unrated(["mara"], 4, 9);
  const answers = {
    part: 3,
    body: 3,
    stake: 2,
    hurt: 1,
    rare: 2,
    known: 2,
    tell: 3,
  };
  replies.push(
    `${JSON.stringify(answers)}\n\nThe key\n\nI got it.\n\nI saw it.\n\nThen I ran.`,
  );
  await rate(deps, unrated);
  expect(prompts[1]).toContain("about: Mara after the key\n");
  // Not how a first look said it ended: the lines tell.
  expect(prompts[1]).not.toContain("got it");
  expect(prompts[1]).toContain("you: Mine!");
  expect(prompts[1]).not.toMatch(/\{me\}/);
  // 7·2 + 5·3 + 4·(3 + 2 + 1 + 2) − 14, and two doublings of their lines.
  expect(store.stories("mara", 9)).toMatchObject([
    {
      answers,
      title: "The key",
      telling: "I got it.",
      account: "I saw it.\n\nThen I ran.",
      strength: 52,
      page: "page-1",
    },
  ]);
  expect(pages).toMatchObject([
    [
      "mara",
      {
        strength: 52,
        parts: [
          {
            about: "Mara after the key",
            ended: "got it",
            title: "The key",
            telling: "I got it.",
            account: "I saw it.\n\nThen I ran.",
            date: "2026-01-05",
            told: false,
            cast: [{ id: "guest:1", name: "Ann" }],
            places: ["roof"],
          },
        ],
        to: [],
      },
    ],
  ]);
  expect(store.unrated(["mara"], 4, 9)).toEqual([]);

  // One whose page can't be written isn't asked about forever.
  for (let i = 0; i < 3; i += 1) await say("mara", "Mine again!");
  pass();
  replies.push({ stories: [story("Mara after the lock", [1])] });
  await lookBack(deps, "mara");
  replies.push(told(answers));
  const [stuck] = store.unrated(["mara"], 1, 9);
  const full = {
    ...deps,
    keepPage: () => {
      throw new Error("disk full");
    },
  };
  await expect(rate(full, stuck)).rejects.toThrow("disk full");
  expect(store.unrated(["mara"], 1, 9)).toEqual([]);
  replies.push(told(answers));
  await rate(deps, store.unrated(["mara"], 4, 9)[0]);
  expect(pages.splice(1)).toHaveLength(1);

  // A small one is only counted.
  for (let i = 0; i < 3; i += 1) await say("mara", "Tea.");
  pass();
  replies.push({ stories: [story("Mara after tea", [1])] });
  await lookBack(deps, "mara");
  replies.push(told({ ...answers, body: 0, stake: 0, rare: 0, tell: 0 }));
  await rate(deps, store.unrated(["mara"], 4, 9)[0]);
  expect(store.stories("mara", 1)[0]).not.toHaveProperty("page");

  // So is a big one that was other people's.
  for (let i = 0; i < 3; i += 1) await say("mara", "Go, Tobi!");
  pass();
  replies.push({ stories: [story("Tobi after the crane", [1])] });
  await lookBack(deps, "mara");
  replies.push(told({ ...answers, part: 1, rare: 4 }));
  await rate(deps, store.unrated(["mara"], 4, 9)[0]);
  expect(store.stories("mara", 1)[0]).toMatchObject({
    strength: 66,
    title: "Tobi after the crane",
  });
  expect(pages).toHaveLength(1);
});

it("adds up a story over its parts, in order, and puts what is new on its page", async () => {
  const { deps, store, prompts, replies, pages, say, pass, story } = world();
  const kept = async (told: object) => {
    for (let i = 0; i < 3; i += 1) await say("mara", "Mine!");
    pass();
    replies.push({ stories: [told] });
    await lookBack(deps, "mara");
  };
  const answers = {
    part: 2,
    body: 0,
    stake: 0,
    hurt: 0,
    rare: 0,
    known: 0,
    tell: 0,
  };
  const strong = { ...answers, body: 4, rare: 4, tell: 4 };
  const next = () => store.unrated(["mara"], 4, 9);
  await kept(story("the key", [1]));
  await kept({ ...story("the key thief", [1]), partOf: "K1" });
  await kept({ ...story("the boat", [1]), cameFrom: "K1" });
  await kept({ ...story("the broken key", [1]), partOf: "K1" });

  // The second and fourth wait for the first.
  expect(next().map(({ story: { n } }) => n)).toEqual([1, 3]);
  replies.push(told(answers));
  await rate(deps, next()[0]);
  expect(pages).toEqual([]);
  replies.push(told(strong));
  await rate(
    deps,
    next().find(({ story: { n } }) => n === 2)!,
  );
  // Told on from what was written down before it.
  expect(prompts.at(-1)).toContain("already:\n\n- It was.");
  // Weak at first, it has a page now, with how it began.
  expect(pages[0][1]).toMatchObject({
    n: 1,
    strength: 57,
    parts: [
      { about: "the key", told: false },
      { about: "the key thief", told: false },
    ],
    to: [],
  });
  replies.push(told(strong));
  await rate(
    deps,
    next().find(({ story: { n } }) => n === 3)!,
  );
  expect(pages[1][1]).toMatchObject({ n: 3, from: "page-1" });
  // A dull end takes nothing away.
  replies.push(told(answers));
  await rate(deps, next()[0]);
  expect(pages[2][1]).toMatchObject({
    page: "page-1",
    strength: 58,
    parts: [
      { told: true },
      { told: true },
      { about: "the broken key", told: false },
    ],
    to: ["page-2"],
  });
  expect(next()).toEqual([]);
  expect(store.whole(4).parts.map(({ page }) => page)).toEqual(
    // The page's id here is whatever keeping it last returned.
    ["page-3", "page-3", "page-3"],
  );
});

it("tries again later what failed, and goes on with the rest", async () => {
  const { deps, cast, store, prompts, replies, say } = world({
    lookAfterChars: 1,
  });
  cast.add("tobi");
  for (let i = 0; i < 3; i += 1) await say("mara", "Hey.");
  for (let i = 0; i < 3; i += 1) await say("tobi", "Ho.");
  const later = { ...deps, now: () => deps.now() + HOUR };
  const warnings: string[] = [];
  const pass = createPasses(later, (message) => warnings.push(message));
  replies.push("no", { stories: [] });
  pass();
  await new Promise((resolve) => setTimeout(resolve, 0));
  pass();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(prompts).toHaveLength(2);
  expect(warnings).toHaveLength(1);
  // One was gone over; the other's lines are still there for the next try.
  expect(
    ["mara", "tobi"].map((id) => store.lines(id, 9_999).length).sort(),
  ).toEqual([0, 6]);
});

it("does nothing at all while nobody's stories are kept", () => {
  // Nothing of the plugin or the world is there to be touched.
  registerStories({ pluginConfig: {} } as never, {} as never);
  expect(() =>
    registerStories(
      { pluginConfig: { stories: { characters: 1 } } } as never,
      {} as never,
    ),
  ).toThrow();
});

it("never lets stories without answers hold up the rest", async () => {
  const { deps, store, replies, say, pass, story } = world();
  for (const chatId of ["huddle:a", "huddle:b"])
    for (let i = 0; i < 3; i += 1) await say("mara", "Mine!", { chatId });
  pass();
  replies.push({ stories: [story("one", [1]), story("two", [2])] });
  await lookBack(deps, "mara");
  const next = () =>
    store.unrated(["mara"], 2, 1).map((one) => one.story.about);
  for (const asked of ["one", "two", "one", "two"]) {
    expect(next()).toEqual([asked]);
    replies.push("I can't talk about that.");
    const [one] = store.unrated(["mara"], 2, 1);
    await expect(rate(deps, one)).rejects.toThrow("no JSON");
  }
  // Asked often enough: kept, without a strength.
  expect(next()).toEqual([]);
  expect(store.stories("mara", 9)).toHaveLength(2);
  // And nothing is asked for someone whose stories aren't kept any more.
  expect(store.unrated(["tobi"], 9, 9)).toEqual([]);
});

it("asks the model without naming an agent, which OpenClaw refuses", async () => {
  const calls: object[] = [];
  const reply = await askModel(
    ((call: object) => {
      calls.push(call);
      return Promise.resolve({ text: "{}" });
    }) as never,
    { model: "some/model", prompt: "What happened?", maxTokens: 9 },
  );
  expect(reply).toBe("{}");
  expect(calls).toMatchObject([
    {
      model: "some/model",
      messages: [{ role: "user", content: "What happened?" }],
      reasoning: "off",
      maxTokens: 9,
      execution: { mode: "isolated-agent-runtime" },
    },
  ]);
  expect(calls[0]).not.toHaveProperty("agentId");
});
