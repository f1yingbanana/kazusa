import { readFileSync } from "node:fs";
import path from "node:path";
import type { DecisionBatch } from "openclaw/plugin-sdk/decisions";
import { describe, expect, it } from "vitest";
import {
  kazusaSkillsDir,
  parseSkillMarkdown,
} from "../context-engine/skill-loader.ts";
import { openMessageDatabase } from "../messaging/message-database.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import { bundledSkillText } from "../skill-text.ts";
import { due, lookBack, type LookDeps, setAside } from "./look.ts";
import {
  askDecision,
  askModel,
  createPasses,
  registerStories,
} from "./register.ts";
import { openStoryDatabase } from "./story-database.ts";
import type { Answers, PersonChange } from "./stories.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 0, 5, 8);
const NAMES: Record<string, string> = {
  mara: "Mara Vell",
  tobi: "Tobi Lund",
  roof: "The Roof",
};

const RUBRIC = parseSkillMarkdown(
  readFileSync(
    path.join(kazusaSkillsDir(), "story-judgment", "SKILL.md"),
    "utf8",
  ),
);

/** What is thought of one story, and the note a second one begins at. */
type Verdict = Answers & { readonly second?: number };
/** Comes to 80 with three lines of theirs, or 10. */
const big = (more: Partial<Verdict> = {}): Verdict => ({
  part: 3,
  body: 4,
  stake: 2,
  hurt: 1,
  rare: 4,
  known: 2,
  tell: 4,
  ...more,
});
const small = big({ body: 1, rare: 0, tell: 0 });

/** What the decision model answers: a verdict for each story, in order. */
const verdictsOn = (
  { questions }: DecisionBatch,
  verdicts: readonly Verdict[],
) =>
  Object.fromEntries(
    Object.keys(questions).map((id) => {
      const [of, story] = id.split("_");
      const { second, ...answers } = verdicts[story.charCodeAt(0) - 97];
      if (of === "two")
        return [
          id,
          { type: "boolean" as const, probabilityTrue: second ? 0.9 : 0.6 },
        ];
      if (of === "from")
        return [
          id,
          {
            type: "choice" as const,
            choice: "ONE",
            probabilities: { ONE: 0.5, N4: 0.1, [`N${second}`]: 0.3 },
          },
        ];
      return [
        id,
        {
          type: "score" as const,
          score: answers[of as keyof Answers],
          probabilities: [],
        },
      ];
    }),
  );

/** A small world: what is said, what the model answers, and the clock. */
function world(config: Partial<LookDeps["config"]> = {}) {
  const messages = openMessageDatabase({ path: ":memory:" });
  const store = openStoryDatabase({ path: ":memory:" });
  const prompts: string[] = [];
  const replies: unknown[] = [];
  const batches: DecisionBatch[] = [];
  const verdicts: (readonly Verdict[] | Error | undefined)[] = [];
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
    decide: (_agentId, batch) => {
      batches.push(batch);
      const next = verdicts.shift();
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next && verdictsOn(batch, next));
    },
    rubric: () => Promise.resolve(RUBRIC),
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
    batches,
    verdicts,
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
const goes = (
  story: string,
  numbers: string,
  title: string,
  more: object = {},
) => ({
  story,
  wanted: "something",
  notes: numbers,
  over: "yes",
  cameFrom: "",
  title,
  what: `${title}, and how it came out.`,
  ...more,
});
const placed = (...stories: object[]) => ({ stories, rest: "" });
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
    const { deps, store, prompts, replies, batches, verdicts, pages, lived } =
      world();
    await lived("key");
    replies.push(
      notes("I saw it.", "I ran.", "I got it.", "Tea.", "Hot.", "Done.", "Hm."),
      placed(goes("N1", "1-3", "A key"), goes("N2", "4-6", "Tea")),
      "Title: The key\nIn short: I ran and got it.\n\nI saw it.\n\nThen I ran.",
    );
    verdicts.push([big(), small]);
    await lookBack(deps, "mara");
    expect(prompts[0]).toContain("you: key 0");
    expect(prompts[1]).toContain("1. Jan 5 08:01 [The Roof] I saw it.");
    // Both are judged in one call, by all of their notes.
    expect(batches).toHaveLength(1);
    expect(batches[0].state).toEqual({
      stories: {
        a: expect.stringMatching(/I saw it\.\n[^]*3\. .*I got it\.$/),
        b: expect.stringMatching(/^1\. .*Tea\./),
      },
    });
    expect(Object.keys(batches[0].questions)).toHaveLength(14);
    expect(JSON.stringify([prompts, batches])).not.toMatch(
      /\{(me|story|note|name|number)\}/,
    );
    // Told from the lines, and not what is told elsewhere.
    expect(prompts[2]).toContain("== 1. 08:01 to 08:03, in person, The Roof");
    expect(prompts[2]).toContain("- Tea\n");
    expect(prompts).toHaveLength(3);
    expect(pages).toEqual([
      {
        n: 1,
        title: "The key",
        what: "I ran and got it.",
        strength: 80,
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
      { title: "Tea", strength: 10, over: true },
      { title: "The key", strength: 80, page: "page-1" },
    ]);
    expect(store.stories("mara", 9)[0]).not.toHaveProperty("page");
    expect(store.lines("mara", 9_999)).toEqual([]);
    expect(due(deps)).toEqual([]);
    expect(store.loose("mara", 9)).toMatchObject([{ what: "Hm." }]);
  });

  it("judges a story again as a whole when it goes on, and tells it from its start", async () => {
    const { deps, store, prompts, replies, batches, verdicts, pages, lived } =
      world();
    await lived("box");
    replies.push(
      notes("I lost it.", "I looked.", "Nothing."),
      placed(goes("N1", "1-3", "The box", { over: "no" })),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    expect(pages).toEqual([]);

    await lived("chase");
    replies.push(
      notes("I saw the thief."),
      placed(goes("K1", "1", "The box thief")),
      "I lost it, and then I saw the thief.",
    );
    verdicts.push([big()]);
    await lookBack(deps, "mara");
    expect(prompts[3]).toMatch(
      /K1\. The box \(still going, last Jan 5 08:01\): The box, and/,
    );
    expect(JSON.stringify(batches[1].state)).toMatch(
      /1\. .*I lost it\..*4\. .*I saw the thief\./,
    );
    expect(prompts[4]).toContain("you: box 0");
    expect(prompts[4]).toContain("you: chase 0");
    expect(pages).toHaveLength(1);

    // On its page now: called that for good, and only what is new is told. A
    // dull end takes nothing away.
    await lived("end");
    replies.push(
      notes("I gave up."),
      placed(goes("K1", "1", "Giving up")),
      "Then I gave up.",
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    const last = prompts.at(-1)!;
    expect(last).toContain("I lost it, and then I saw the thief.");
    expect(last).toContain("you: end 0");
    expect(last).not.toContain("you: box 0");
    expect(pages[1]).toMatchObject({
      page: "page-1",
      title: "The box thief",
      what: "Giving up, and how it came out.",
      sections: [{}, { text: "Then I gave up." }],
    });
    expect(store.stories("mara", 9)).toHaveLength(1);
    expect(store.stories("mara", 9)[0].strength).toBeGreaterThanOrEqual(80);
  });

  it("puts a note left over in a story once it belongs in one", async () => {
    const { deps, store, prompts, replies, batches, verdicts, lived } = world();
    await lived("offer");
    replies.push(notes("Tobi offered a boat."), placed());
    await lookBack(deps, "mara");
    expect(store.stories("mara", 9)).toEqual([]);
    expect(batches).toEqual([]);
    await lived("boat");
    replies.push(
      notes("We took it.", "It sank."),
      placed(goes("N1", "1-3", "The boat")),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    expect(prompts[3]).toMatch(
      /Left over from before[^]*1\. .*Tobi offered a boat\.[^]*2\. .*We took it\./,
    );
    expect(store.notes(1)).toHaveLength(3);
  });

  it("makes two of a story in which they set out for something else", async () => {
    const { deps, store, replies, batches, verdicts, pages, lived } = world();
    await lived("key");
    await lived("boat", "pier");
    const all = ["K1.", "K2.", "K3."].concat(["B1.", "B2.", "B3."]);
    replies.push(
      notes(
        ...all.map((what, i): [string, string] => [i < 3 ? "1" : "2", what]),
      ),
      placed(goes("N1", "1-6", "Key and boat")),
      "Title: The key\nKey told.",
      "Boat told.",
    );
    verdicts.push([big({ second: 4 })], [big(), big()]);
    await lookBack(deps, "mara");
    expect(batches[0].questions.from_a).toMatchObject({
      criteria: { ONE: expect.any(String), N4: expect.any(String) },
    });
    // Both are judged again, and not looked at for another one.
    expect(Object.keys(batches[1].questions)).toHaveLength(14);
    expect(store.stories("mara", 9)).toMatchObject([
      { title: "B1.", what: "B1. B3.", cameFrom: 1 },
      { title: "The key", what: "K1. K3." },
    ]);
    expect(
      pages.map(({ title, from, sections }) => [title, from, sections[0].text]),
    ).toEqual([
      ["The key", undefined, "Key told."],
      ["B1.", "page-1", "Boat told."],
    ]);
    expect(replies).toEqual([]);
  });

  it("tells a moment of two stories in one of them only", async () => {
    const { deps, prompts, replies, verdicts, pages, lived } = world();
    await lived("both");
    await lived("boat", "pier");
    replies.push(
      notes("K1.", "K2.", "K3.", "B1.", ["2", "B2."], ["2", "B3."]),
      placed(goes("N1", "1-3", "The key"), goes("N2", "4-6", "The boat")),
      "Key told.",
      "Boat told.",
    );
    verdicts.push([big(), big()]);
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(2);
    expect(prompts.at(-2)).toContain("you: both 0");
    expect(prompts.at(-1)).not.toContain("you: both 0");
    expect(prompts.at(-1)).toContain("you: boat 0");
  });

  it("gives a big story of other people's no page", async () => {
    const { deps, store, replies, verdicts, pages, lived } = world();
    await lived("crane");
    replies.push(
      notes("Tobi climbed.", "Tobi fell.", "I clapped."),
      placed(goes("N1", "1-3", "Tobi's crane")),
    );
    verdicts.push([big({ part: 1 })]);
    await lookBack(deps, "mara");
    expect(pages).toEqual([]);
    expect(store.stories("mara", 1)[0].strength).toBe(80);
  });

  it("judges many stories in as few calls as hold them", async () => {
    const { deps, store, replies, batches, verdicts, lived } = world();
    await lived("busy");
    replies.push(
      notes(...Array.from({ length: 27 }, (_, i) => `Turn ${i}.`)),
      placed(
        ...Array.from({ length: 9 }, (_, i) =>
          goes(`N${i + 1}`, `${3 * i + 1}-${3 * i + 3}`, `Story ${i}`),
        ),
      ),
    );
    verdicts.push(Array<Verdict>(8).fill(small), [small]);
    await lookBack(deps, "mara");
    expect(batches).toHaveLength(2);
    expect(store.stories("mara", 99).map(({ strength }) => strength)).toEqual(
      Array(9).fill(10),
    );
  });

  it("asks no one about a day they only watched", async () => {
    const { deps, store, prompts, say, pass } = world();
    await say("tobi", "I'm off.");
    pass(2 * HOUR);
    await lookBack(deps, "mara");
    expect(prompts).toEqual([]);
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("goes on where it stopped when a model can't be reached", async () => {
    const { deps, store, prompts, replies, batches, verdicts, pages, lived } =
      world();
    const offline = new Error("offline");
    await lived("key");
    const stops = async () => {
      await expect(lookBack(deps, "mara")).rejects.toThrow("offline");
      expect(due(deps)).toEqual(["mara"]);
    };
    // Each step is kept, whatever becomes of the next.
    replies.push(notes("I saw it.", "I ran.", "I got it."), offline);
    await stops();
    replies.push(placed(goes("N1", "1-3", "The key")));
    verdicts.push(offline);
    await stops();
    verdicts.push([big()]);
    replies.push(offline);
    await stops();
    replies.push("Told.");
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(1);
    expect(prompts.filter((one) => one.includes("List what"))).toHaveLength(1);
    expect(batches).toHaveLength(2);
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
    const { deps, store, replies, verdicts, pages, lived } = world();
    await lived("key");
    replies.push(
      notes("I saw it.", "I ran.", "I got it."),
      placed(goes("N1", "1-3", "The key")),
    );
    verdicts.push(undefined);
    await lookBack(deps, "mara");
    expect(due(deps)).toEqual([]);
    expect(store.stories("mara", 9)[0]).not.toHaveProperty("strength");
    await lived("more");
    replies.push(
      notes("They found me."),
      placed(goes("K1", "1", "The key")),
      "All of it.",
    );
    verdicts.push([big()]);
    await lookBack(deps, "mara");
    expect(pages).toMatchObject([{ title: "The key" }]);
  });
});

describe("the people in it", () => {
  it("changes their page once the day is over, by all that happened", async () => {
    const { deps, prompts, replies, verdicts, people, lived, pass } = world();
    await lived("race");
    replies.push(
      notes("Tobi ran.", "I beat Tobi.", "I slept."),
      placed(goes("N1", "1-3", "The race")),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    expect(people.size).toBe(0);
    pass(24 * HOUR);
    const answer = {
      person: "P1",
      new: 1,
      relation: "rival",
      lately: "We race.",
      open: ["a rematch"],
      think: "He finds me fast.",
      lead: "Someone slow.",
    };
    replies.push({ people: [answer] });
    await lookBack(deps, "mara");
    // Also from a story too small for a page.
    expect(prompts.at(-1)).toContain(
      "== P1. Tobi Lund. You have no page about them yet.",
    );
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
      placed(goes("K1", "1-3", "The race")),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    pass(24 * HOUR);
    replies.push({ people: [{ ...answer, new: 0, lately: "Other." }] });
    await lookBack(deps, "mara");
    expect(prompts.at(-1)).toContain("Lately: We race.");
    expect(people.get("tobi")?.lately).toBe("We race.");
  });
});

it("goes over the pages of several people in one question", async () => {
  const { deps, prompts, replies, verdicts, lived, pass } = world();
  const names = ["Ann", "Bo", "Cy", "Di", "Ed", "Flo", "Gus"];
  const kept: string[] = [];
  const met: LookDeps = {
    ...deps,
    people: {
      ...deps.people,
      namedIn: () =>
        names.map((name) => ({ person: { id: name, name }, texts: [0, 1] })),
      keep: (_agentId, { id }) => kept.push(id),
    },
  };
  await lived("party");
  replies.push(
    notes("All came.", "All left.", "I slept."),
    placed(goes("N1", "1-3", "The party")),
  );
  verdicts.push([small]);
  await lookBack(met, "mara");
  pass(24 * HOUR);
  replies.push(
    { people: [1, 3].map((n) => ({ person: `P${n}`, new: 1 })) },
    { people: [{ person: "P1", new: 1 }] },
  );
  await lookBack(met, "mara");
  expect(prompts).toHaveLength(4);
  expect(prompts[2]).toMatch(/== P1\. Ann\.[^]*== P6\. Flo\./);
  expect(prompts[3]).toContain("== P1. Gus.");
  expect(kept).toEqual(["Ann", "Cy", "Gus"]);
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

it("waits for a decision model it can't reach, not for one that can't answer", async () => {
  const batch = { state: null, questions: {} };
  const ask = (outcome: object) =>
    askDecision(() => Promise.resolve(outcome as never))("mara", batch, "1");
  const answers = { body_a: { type: "score", score: 1, probabilities: [] } };
  expect(await ask({ status: "ok", result: { answers } })).toBe(answers);
  expect(
    await ask({ status: "unavailable", reason: "invalid-response" }),
  ).toBeUndefined();
  await expect(
    ask({ status: "unavailable", reason: "transport" }),
  ).rejects.toThrow("transport");
  await expect(askDecision(undefined)("mara", batch, "1")).rejects.toThrow();
});
