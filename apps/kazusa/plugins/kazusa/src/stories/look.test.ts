import { describe, expect, it } from "vitest";
import { openMessageDatabase } from "../messaging/message-database.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import { bundledSkillText } from "../skill-text.ts";
import { due, lookBack, type LookDeps, setAside } from "./look.ts";
import { askModel, createPasses, registerStories } from "./register.ts";
import { openStoryDatabase } from "./story-database.ts";
import type { PersonChange } from "./stories.ts";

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
  const pages: Parameters<LookDeps["keepPage"]>[1][] = [];
  const people = new Map<string, PersonChange>();
  let now = START;
  let sequence = 0;
  const cast = new Set(["mara"]);
  const deps: LookDeps = {
    store,
    messages,
    config: {
      lookAfterChars: 20_000,
      lookAfterHours: 1,
      pageFrom: 70,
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
      if (reply instanceof Error) throw reply;
      return typeof reply === "string" ? reply : JSON.stringify(reply);
    },
    keepPage: (_agentId, story) => {
      pages.push(story);
      return story.page ?? `page-${story.n}`;
    },
    people: {
      namedIn: (_agentId, texts) => [
        {
          person: { id: "tobi", name: "Tobi Lund" },
          texts: texts.flatMap((text, i) => (text.includes("Tobi") ? [i] : [])),
        },
      ],
      view: (_agentId, { id }) => {
        const page = people.get(id);
        return (
          page && {
            relation: "",
            lead: "",
            lately: "",
            openThreads: [],
            theyThinkOfMe: "",
            ...page,
          }
        );
      },
      keep: (_agentId, { id }, change) => {
        people.set(id, { ...people.get(id), ...change });
      },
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
      placeId = "roof",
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
    await messages.register(delivery.id, delivery, { placeId });
  };
  /** Time passes, and what was said is set aside. */
  const pass = (ms = HOUR) => {
    now += ms;
    setAside(deps);
  };
  /** They say three things in a chat of its own, and hours pass. */
  const lived = async (chatId: string, placeId = "roof") => {
    for (let i = 0; i < 3; i += 1)
      await say("mara", `${chatId} ${i}`, {
        chatId: `huddle:${chatId}`,
        placeId,
      });
    pass(2 * HOUR);
  };
  return {
    deps,
    store,
    cast,
    prompts,
    replies,
    pages,
    people,
    say,
    pass,
    lived,
  };
}

/** A note for each of these, all of block 1 unless it says another. */
const notes = (...whats: (string | [string, string])[]) => ({
  notes: whats.map((what) =>
    typeof what === "string"
      ? { blocks: "1", what }
      : { blocks: what[0], what: what[1] },
  ),
});
const goes = (story: string, numbers: string, more: object = {}) => ({
  story,
  wanted: "the key",
  notes: numbers,
  over: "yes",
  cameFrom: "",
  ...more,
});
const placed = (...stories: object[]) => ({ stories, rest: "" });
/** Answers that come to 75 with three lines of theirs, or 15. */
const scored = (title: string, big = true, more: object = {}) => ({
  title,
  what: `${title}, and how it came out.`,
  part: 3,
  body: big ? 4 : 1,
  stake: 2,
  hurt: 1,
  rare: big ? 4 : 0,
  known: 2,
  tell: big ? 4 : 0,
  ...more,
});
const titles = (stories: readonly { title: string }[]) =>
  stories.map(({ title }) => title);

describe("setting lines aside", () => {
  it("keeps what they said and took in, as they'd know it", async () => {
    const { store, say, pass } = world();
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
  it("comes when enough was said, or after a while", async () => {
    const { deps, say, pass } = world({
      lookAfterChars: 1_000,
      lookAfterHours: 24,
    });
    await say("mara", "Morning.");
    pass();
    expect(due(deps)).toEqual([]);
    pass(24 * HOUR);
    expect(due(deps)).toEqual(["mara"]);

    const busy = world({ lookAfterChars: 1_000, lookAfterHours: 24 });
    for (let i = 0; i < 12; i += 1) await busy.say("mara", "la ".repeat(40));
    busy.pass();
    expect(due(busy.deps)).toEqual(["mara"]);
  });

  it("makes notes, puts them in stories, and tells the big ones", async () => {
    const { deps, store, prompts, replies, pages, lived } = world();
    await lived("key");
    replies.push(
      notes("I saw it.", "I ran.", "I got it.", "Tea.", "Hot.", "Done.", "Hm."),
      placed(goes("N1", "1-3"), goes("N2", "4-6")),
      scored("The key"),
      scored("Tea", false),
      "I saw it.\n\nThen I ran.",
    );
    await lookBack(deps, "mara");
    expect(prompts[0]).toContain("you: key 0");
    expect(prompts[0]).not.toMatch(/\{me\}/);
    expect(prompts[1]).toContain("1. Jan 5 08:01 [The Roof] I saw it.");
    expect(prompts[2]).toContain("3. Jan 5 08:01 [The Roof] I got it.");
    expect(prompts[2]).not.toContain("Tea.");
    // Told from the lines, and not what is told elsewhere.
    expect(prompts[4]).toContain("== 1. 08:01 to 08:03, in person, The Roof");
    expect(prompts[4]).toContain("- Tea\n");
    expect(prompts).toHaveLength(5);
    expect(pages).toEqual([
      {
        n: 1,
        title: "The key",
        what: "The key, and how it came out.",
        strength: 75,
        date: "2026-01-05",
        seen: "2026-01-05",
        sections: [{ date: "2026-01-05", text: "I saw it.\n\nThen I ran." }],
        cast: [],
        places: ["roof"],
        to: [],
      },
    ]);
    // The small one is kept too, only not told.
    expect(store.stories("mara", 9)).toMatchObject([
      { title: "Tea", strength: 15, over: true },
      { title: "The key", strength: 75, page: "page-1" },
    ]);
    expect(store.stories("mara", 9)[0]).not.toHaveProperty("page");
    expect(store.lines("mara", 9_999)).toEqual([]);
    expect(due(deps)).toEqual([]);
    expect(store.loose("mara", 9)).toMatchObject([{ what: "Hm." }]);
  });

  it("scores a story again as a whole when it goes on, and tells it from its start", async () => {
    const { deps, store, prompts, replies, pages, lived } = world();
    await lived("box");
    replies.push(
      notes("I lost it.", "I looked.", "Nothing."),
      placed(goes("N1", "1-3", { over: "no" })),
      scored("The box", false),
    );
    await lookBack(deps, "mara");
    expect(pages).toEqual([]);

    await lived("chase");
    replies.push(
      notes("I saw the thief."),
      placed(goes("K1", "1")),
      scored("The box thief"),
      "I lost it, and then I saw the thief.",
    );
    await lookBack(deps, "mara");
    expect(prompts[4]).toMatch(
      /K1\. The box \(still going, last Jan 5 08:01\): The box, and/,
    );
    expect(prompts[5]).toMatch(
      /1\. .*I lost it\.\n[^]*4\. .*I saw the thief\./,
    );
    expect(prompts[6]).toContain("you: box 0");
    expect(prompts[6]).toContain("you: chase 0");
    expect(pages).toHaveLength(1);

    // On its page now: called that for good, and only what is new is told. A
    // dull end takes nothing away.
    await lived("end");
    replies.push(
      notes("I gave up."),
      placed(goes("K1", "1")),
      scored("Giving up", false),
      "Then I gave up.",
    );
    await lookBack(deps, "mara");
    const last = prompts.at(-1)!;
    expect(last).toContain("I lost it, and then I saw the thief.");
    expect(last).toContain("you: end 0");
    expect(last).not.toContain("you: box 0");
    expect(pages[1]).toMatchObject({
      page: "page-1",
      title: "The box thief",
      sections: [{}, { text: "Then I gave up." }],
    });
    expect(store.stories("mara", 9)).toHaveLength(1);
    expect(store.stories("mara", 9)[0].strength).toBeGreaterThanOrEqual(75);
  });

  it("puts a note left over in a story once it belongs in one", async () => {
    const { deps, store, prompts, replies, lived } = world();
    await lived("offer");
    replies.push(notes("Tobi offered a boat."), placed());
    await lookBack(deps, "mara");
    expect(store.stories("mara", 9)).toEqual([]);
    await lived("boat");
    replies.push(
      notes("We took it.", "It sank."),
      placed(goes("N1", "1-3")),
      scored("The boat", false),
    );
    await lookBack(deps, "mara");
    expect(prompts[3]).toMatch(
      /Left over from before[^]*1\. .*Tobi offered a boat\.[^]*2\. .*We took it\./,
    );
    expect(store.notes(1)).toHaveLength(3);
  });

  it("makes two of a story in which they set out for something else", async () => {
    const { deps, store, replies, pages, lived } = world();
    await lived("key");
    await lived("boat", "pier");
    const all = ["K1.", "K2.", "K3."].concat(["B1.", "B2.", "B3."]);
    replies.push(
      notes(
        ...all.map((what, i): [string, string] => [i < 3 ? "1" : "2", what]),
      ),
      placed(goes("N1", "1-6")),
      scored("Key and boat"),
      ...Array.from({ length: 3 }, () => ({
        first: "the key",
        ends: 3,
        next: "the boat",
      })),
      { how: 2, from: 4 },
      { how: 1, from: 4 },
      { how: 2, from: 4 },
      scored("The key"),
      scored("The boat"),
      "Key told.",
      "Boat told.",
    );
    await lookBack(deps, "mara");
    expect(titles(store.stories("mara", 9))).toEqual(["The boat", "The key"]);
    expect(store.stories("mara", 9)[0]).toMatchObject({ cameFrom: 1 });
    expect(
      pages.map(({ title, from, sections }) => [title, from, sections[0].text]),
    ).toEqual([
      ["The key", undefined, "Key told."],
      ["The boat", "page-1", "Boat told."],
    ]);
    expect(replies).toEqual([]);
  });

  it("tells a moment of two stories in one of them only", async () => {
    const { deps, prompts, replies, pages, lived } = world();
    await lived("both");
    await lived("boat", "pier");
    replies.push(
      notes("K1.", "K2.", "K3.", "B1.", ["2", "B2."], ["2", "B3."]),
      placed(goes("N1", "1-3"), goes("N2", "4-6")),
      scored("The key"),
      scored("The boat"),
      "Key told.",
      "Boat told.",
    );
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(2);
    expect(prompts.at(-2)).toContain("you: both 0");
    expect(prompts.at(-1)).not.toContain("you: both 0");
    expect(prompts.at(-1)).toContain("you: boat 0");
  });

  it("gives a big story of other people's no page", async () => {
    const { deps, store, replies, pages, lived } = world();
    await lived("crane");
    replies.push(
      notes("Tobi climbed.", "Tobi fell.", "I clapped."),
      placed(goes("N1", "1-3")),
      scored("Tobi's crane", true, { part: 1 }),
    );
    await lookBack(deps, "mara");
    expect(pages).toEqual([]);
    expect(store.stories("mara", 1)[0].strength).toBe(75);
  });

  it("asks no one about a day they only watched", async () => {
    const { deps, store, prompts, say, pass } = world();
    await say("tobi", "I'm off.");
    pass(2 * HOUR);
    await lookBack(deps, "mara");
    expect(prompts).toEqual([]);
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("goes on where it stopped when the model can't be reached", async () => {
    const { deps, store, prompts, replies, pages, lived } = world();
    const offline = new Error("offline");
    await lived("key");
    for (const step of [
      notes("I saw it.", "I ran.", "I got it."),
      placed(goes("N1", "1-3")),
      scored("The key"),
    ]) {
      // Each step is kept, whatever becomes of the next.
      replies.push(step, offline);
      await expect(lookBack(deps, "mara")).rejects.toThrow("offline");
      expect(due(deps)).toEqual(["mara"]);
    }
    replies.push("Told.");
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(1);
    expect(prompts.filter((one) => one.includes("List what"))).toHaveLength(1);
    expect(store.stories("mara", 9)).toHaveLength(1);
  });

  it("asks about each half of lines nobody will answer about", async () => {
    const { deps, store, replies, lived } = world();
    await lived("fine");
    await lived("rude");
    const no = "I'd rather not.";
    replies.push(no, no, no, notes("Fine."), no, no, no, placed());
    await lookBack(deps, "mara");
    expect(store.loose("mara", 9)).toMatchObject([{ what: "Fine." }]);
    expect(store.lines("mara", 9_999)).toEqual([]);
    expect(replies).toEqual([]);
  });

  it("lets be what gets no answer, and nothing is lost of it", async () => {
    const { deps, store, replies, pages, lived } = world();
    const no = Array<string>(3).fill("I'd rather not.");
    await lived("key");
    replies.push(
      notes("I saw it.", "I ran.", "I got it."),
      placed(goes("N1", "1-3")),
      ...no,
    );
    await lookBack(deps, "mara");
    expect(due(deps)).toEqual([]);
    expect(store.stories("mara", 9)).toMatchObject([{ title: "the key" }]);
    await lived("more");
    replies.push(
      notes("They found me."),
      placed(goes("K1", "1")),
      scored("The key"),
      "All of it.",
    );
    await lookBack(deps, "mara");
    expect(pages).toMatchObject([{ title: "The key" }]);
  });
});

describe("the people in it", () => {
  it("changes their page once the day is over, by all that happened", async () => {
    const { deps, prompts, replies, people, lived, pass } = world();
    await lived("race");
    replies.push(
      notes("Tobi ran.", "I beat Tobi.", "I slept."),
      placed(goes("N1", "1-3")),
      scored("The race", false),
    );
    await lookBack(deps, "mara");
    expect(people.size).toBe(0);
    pass(24 * HOUR);
    const answer = {
      new: 1,
      relation: "rival",
      lately: "We race.",
      open: ["a rematch"],
      think: "He finds me fast.",
      lead: "Someone slow.",
    };
    replies.push(answer);
    await lookBack(deps, "mara");
    // Also from a story too small for a page.
    expect(prompts.at(-1)).toContain("no page about Tobi Lund yet");
    expect(prompts.at(-1)).toContain("The race\n- Tobi ran.\n- I beat Tobi.");
    expect(prompts.at(-1)).not.toContain("I slept.");
    expect(people.get("tobi")).toEqual({
      relation: "rival",
      lately: "We race.",
      openThreads: ["a rematch"],
      theyThinkOfMe: "He finds me fast.",
      lead: "Someone slow.",
    });
    // Once.
    await lookBack(deps, "mara");
    expect(replies).toEqual([]);

    // The next time, from the page as it is; "nothing new" leaves it so.
    await lived("again");
    replies.push(
      notes("Tobi ran.", "I beat Tobi.", "I slept."),
      placed(goes("K1", "1-3")),
      scored("The race", false),
    );
    await lookBack(deps, "mara");
    pass(24 * HOUR);
    replies.push({ ...answer, new: 0, lately: "Other." });
    await lookBack(deps, "mara");
    expect(prompts.at(-1)).toContain("Lately: We race.");
    expect(people.get("tobi")?.lately).toBe("We race.");
  });
});

it("tries again later what failed, and goes on with the rest", async () => {
  const { deps, cast, store, prompts, say } = world({ lookAfterChars: 1 });
  cast.add("tobi");
  await say("mara", "Hey.");
  await say("tobi", "Ho.");
  const warnings: string[] = [];
  const pass = createPasses(
    {
      ...deps,
      now: () => deps.now() + HOUR,
      ask: (prompt) => {
        prompts.push(prompt);
        return prompt.startsWith("You are Mara")
          ? Promise.reject(new Error("offline"))
          : Promise.resolve('{"notes": []}');
      },
    },
    (message) => warnings.push(message),
  );
  for (let i = 0; i < 3; i += 1) {
    pass();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // Not begun twice, by this registration of the plugin or another.
  store.looking.add("tobi");
  await say("tobi", "More.");
  pass();
  expect(prompts).toHaveLength(2);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("mara's look back failed");
  expect(prompts).toHaveLength(2);
  expect(store.lines("mara", 9_999)).toHaveLength(3);
  expect(store.lines("tobi", 9_999)).toHaveLength(1);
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
