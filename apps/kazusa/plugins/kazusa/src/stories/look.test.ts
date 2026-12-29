import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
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
import type { KnownLesson, MemoryService } from "../memory/register.ts";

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

/** Comes to 80 with three lines of theirs, or 10. */
const big = (more: Partial<Answers> = {}): Answers => ({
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

/** What is thought of one story, and which it came out of. */
type Verdict = Answers & { readonly from?: number };
/** What the decision model answers: a verdict for each story, in order. */
const verdictsOn = (
  { questions }: DecisionBatch,
  verdicts: readonly Verdict[],
) =>
  Object.fromEntries(
    Object.keys(questions).map((id) => {
      const [of, story] = id.split("_");
      const { from, ...answers } = verdicts[story.charCodeAt(0) - 97];
      if (of === "from") {
        const choice = from ? `K${from}` : "NONE";
        const probabilities = { [choice]: 0.6 };
        return [id, { type: "choice" as const, choice, probabilities }];
      }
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
function world(config: Partial<LookDeps["config"]> = {}, file = ":memory:") {
  const messages = openMessageDatabase({ path: ":memory:" });
  const store = openStoryDatabase({ path: file });
  const prompts: string[] = [];
  const replies: unknown[] = [];
  const batches: DecisionBatch[] = [];
  const verdicts: (readonly Verdict[] | Error | undefined)[] = [];
  const pages: Parameters<LookDeps["keepPage"]>[1][] = [];
  const people = new Map<string, PersonChange>();
  /** What a day taught, asked last of all; nothing unless a test says so. */
  const lessons = {
    asked: [] as string[],
    replies: [] as unknown[],
    known: [] as KnownLesson[],
    learned: [] as Parameters<MemoryService["learning"]["learn"]>[1][],
  };
  let now = START;
  let sequence = 0;
  const cast = new Set(["mara"]);
  const deps: LookDeps = {
    store,
    messages,
    config: {
      lookAfterChars: 20_000,
      restHours: 0,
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
      if (prompt.includes('{"learned":')) {
        lessons.asked.push(prompt);
        const taught = lessons.replies.shift() ?? { learned: [] };
        if (taught instanceof Error) throw taught;
        return JSON.stringify(taught);
      }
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
    learning: {
      lessons: () => lessons.known,
      learn: (_agentId, day) => {
        lessons.learned.push(day);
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
    lessons,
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
const look = (made: object, ...stories: object[]) => ({ ...made, stories });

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

    // However much is said, not again before they had a rest.
    const rested = world({
      lookAfterChars: 1_000,
      restHours: 3,
      lookAfterHours: 24,
    });
    for (let i = 0; i < 12; i += 1) await rested.say("mara", "la ".repeat(40));
    rested.pass();
    expect(due(rested.deps)).toEqual([]);
    rested.pass(2 * HOUR);
    expect(due(rested.deps)).toEqual(["mara"]);
  });

  it("reads all that waits at once, but for texts they took no part in when it is too much", async () => {
    const { deps, store, prompts, replies, say, pass } = world({
      lookAfterHours: 24,
    });
    const chatter = { chatId: "chat:direct:x", after: 1_000 };
    await say("tobi", "Before.", chatter);
    for (let i = 0; i < 450; i += 1)
      await say("tobi", `${i} ${"la ".repeat(50)}`, {
        ...chatter,
        ...(i % 200 ? {} : { after: HOUR }),
      });
    pass();
    await say("mara", "I'll go.");
    pass();
    pass();
    pass();
    pass(24 * HOUR);
    replies.push(look(notes("I went.")));
    await lookBack(deps, "mara");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("you: I'll go.");
    expect(prompts[0]).not.toContain("la la");
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("makes notes, puts them in stories, and tells the big ones", async () => {
    const { deps, store, prompts, replies, batches, verdicts, pages, lived } =
      world();
    await lived("key");
    replies.push(
      look(
        notes(
          "I saw it.",
          "I ran.",
          "I got it.",
          "Tea.",
          "Hot.",
          "Done.",
          "Hm.",
        ),
        goes("N1", "1-3", "A key"),
        goes("N2", "4-6", "Tea"),
      ),
      "Title: The key\nIn short: I ran and got it.\n\nI saw it.\n\nThen I ran.",
    );
    verdicts.push([big(), small]);
    await lookBack(deps, "mara");
    expect(prompts[0]).toContain("you: key 0");
    // Both are judged in one call, by all of their notes.
    expect(batches).toHaveLength(1);
    expect(batches[0].state).toEqual({
      stories: {
        a: expect.stringMatching(
          /^1\. Jan 5 08:01 \[The Roof\] I saw it\.\n[^]*3\. .*I got it\.$/,
        ),
        b: expect.stringMatching(/^1\. .*Tea\./),
      },
    });
    expect(Object.keys(batches[0].questions)).toHaveLength(14);
    expect(JSON.stringify([prompts, batches])).not.toMatch(
      /\{(me|story|note|name|number|count)\}/,
    );
    // Told from the lines. What has no page isn't told elsewhere.
    expect(prompts[1]).toContain("== 1. 08:01 to 08:03, in person, The Roof");
    expect(prompts[1]).not.toContain("Tea");
    expect(prompts).toHaveLength(2);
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
        said: [{ chatId: "huddle:key", from: 1, to: 3 }],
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
      look(
        notes("I lost it.", "I looked.", "Nothing."),
        goes("N1", "1-3", "The box", { over: "no" }),
      ),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    expect(pages).toEqual([]);

    await lived("chase");
    replies.push(
      look(notes("I saw the thief."), goes("K1", "1", "The box thief")),
      "I lost it, and then I saw the thief.",
    );
    verdicts.push([big()]);
    await lookBack(deps, "mara");
    expect(prompts[1]).toMatch(
      /K1\. The box \(still going, last Jan 5 08:01\): The box, and/,
    );
    expect(JSON.stringify(batches[1].state)).toMatch(
      /1\. .*I lost it\..*4\. .*I saw the thief\./,
    );
    expect(prompts[2]).toContain("you: box 0");
    expect(prompts[2]).toContain("you: chase 0");
    expect(pages).toHaveLength(1);

    // On its page now: called that for good, and only what is new is told. A
    // dull end takes nothing away.
    await lived("end");
    replies.push(
      look(notes("I gave up."), goes("K1", "1", "Giving up")),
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
    replies.push(look(notes("Tobi offered a boat.")));
    await lookBack(deps, "mara");
    expect(store.stories("mara", 9)).toEqual([]);
    expect(batches).toEqual([]);
    await lived("boat");
    replies.push(
      look(
        notes("We took it.", "It sank."),
        goes("N1", "1-2", "The boat", { before: "L1" }),
      ),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    expect(prompts[1]).toMatch(
      /left over from before[^]*L1\. .*Tobi offered a boat\./,
    );
    expect(store.notes(1)).toHaveLength(3);
  });

  it("tells a moment of two stories in one of them only", async () => {
    const { deps, prompts, replies, verdicts, pages, lived } = world();
    await lived("both");
    await lived("boat", "pier");
    replies.push(
      look(
        notes("K1.", "K2.", "K3.", "B1.", ["2", "B2."], ["2", "B3."]),
        goes("N1", "1-3", "The key"),
        goes("N2", "4-6", "The boat"),
      ),
      "Key told.",
      "Boat told.",
    );
    verdicts.push([big(), big()]);
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(2);
    expect(prompts.at(-2)).toContain("you: both 0");
    expect(prompts.at(-1)).not.toContain("you: both 0");
    expect(prompts.at(-1)).toContain("you: boat 0");
    expect(prompts.at(-1)).toContain("told somewhere else.");
    expect(prompts.at(-1)).toContain("- The key\n");
  });

  it("tells a moment itself that another story has but will never tell", async () => {
    const { deps, replies, verdicts, pages, lived } = world();
    await lived("both");
    replies.push(
      look(
        notes(
          "Tobi climbed.",
          "Tobi fell.",
          "I clapped.",
          "I fell.",
          "I ran.",
          "I hid.",
        ),
        goes("N1", "1-3", "Tobi's crane"),
        goes("N2", "4-6", "My fall"),
      ),
      "All of it.",
    );
    verdicts.push([big({ part: 1 }), big()]);
    await lookBack(deps, "mara");
    expect(pages).toMatchObject([{ title: "My fall" }]);
  });

  it("links stories by way of a weak one, which the next page begins with", async () => {
    const { deps, store, prompts, replies, batches, verdicts, pages, lived } =
      world();
    const happened = async (n: number, title: string, verdict: Verdict) => {
      await lived(title);
      replies.push(
        look(
          notes(`${title} began.`, `${title} went on.`, `${title} ended.`),
          goes("N1", "1-3", title),
        ),
        ...(verdict.rare ? [`${title} told.`] : []),
      );
      verdicts.push([verdict]);
      await lookBack(deps, "mara");
      expect(store.stories("mara", 1)[0].n).toBe(n);
    };
    await happened(1, "Heist", big());
    await happened(2, "Cell", { ...small, from: 1 });
    await happened(3, "Escape", { ...big(), from: 2 });
    // Nothing before the first; then those that mostly happened before.
    expect(batches[0].questions).not.toHaveProperty("from_a");
    expect(batches[2].questions.from_a).toMatchObject({
      criteria: { K1: "Heist", K2: "Cell" },
    });
    expect(pages).toMatchObject([
      { title: "Heist" },
      { title: "Escape", from: "page-1" },
    ]);
    expect(store.linked(1).to).toEqual(["page-3"]);
    const last = prompts.at(-1)!;
    expect(last).toContain("told nowhere else:\n\n- Cell began.");
    expect(last).toContain('Before that was "Heist"');
  });

  it("tells what a weak story has in the middle of it, where it happened", async () => {
    const { deps, store, prompts, replies, verdicts, pages, lived } = world();
    await lived("hunt");
    await lived("theft");
    await lived("chase");
    replies.push(
      look(
        notes(
          "I hid.",
          ["2", "I went in."],
          ["2", "I took it."],
          ["2", "I left."],
          ["3", "I ran."],
          ["3", "I was caught."],
        ),
        goes("N1", "1, 5, 6", "The chase"),
        goes("N2", "2-4", "The theft"),
      ),
      "All of it.",
    );
    verdicts.push([{ ...big(), from: 2 }, small]);
    await lookBack(deps, "mara");
    expect(pages).toMatchObject([{ title: "The chase" }]);
    const last = prompts.at(-1)!;
    expect(last).toContain("- I hid.\n- I went in.\n- I took it.\n- I left.\n");
    expect(last).toMatch(/you: hunt 0[^]*you: theft 0[^]*you: chase 0/);
    expect(last).not.toContain("told nowhere else");
    // So never again, should that one become strong.
    expect(store.notes(2).every(({ told }) => told)).toBe(true);
  });

  it("gives a big story of other people's no page", async () => {
    const { deps, store, replies, verdicts, pages, lived } = world();
    await lived("crane");
    replies.push(
      look(
        notes("Tobi climbed.", "Tobi fell.", "I clapped."),
        goes("N1", "1-3", "Tobi's crane"),
      ),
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
      look(
        notes(...Array.from({ length: 27 }, (_, i) => `Turn ${i}.`)),
        ...Array.from({ length: 9 }, (_, i) =>
          goes(`N${i + 1}`, `${3 * i + 1}-${3 * i + 3}`, `Story ${i}`),
        ),
      ),
    );
    verdicts.push(Array<Answers>(8).fill(small), [small]);
    await lookBack(deps, "mara");
    expect(batches).toHaveLength(2);
    expect(store.stories("mara", 99).map(({ strength }) => strength)).toEqual(
      Array(9).fill(10),
    );
  });

  it("asks about each story alone where an answer about several can't be used", async () => {
    const { deps, store, replies, batches, verdicts, lived } = world();
    await lived("busy");
    replies.push(
      look(
        notes(...Array.from({ length: 6 }, (_, i) => `Turn ${i}.`)),
        goes("N1", "1-3", "One"),
        goes("N2", "4-6", "Two"),
      ),
    );
    verdicts.push(undefined, [small], [small]);
    await lookBack(deps, "mara");
    expect(batches).toHaveLength(3);
    expect(store.stories("mara", 9).map(({ strength }) => strength)).toEqual([
      10, 10,
    ]);
  });

  it("asks no one about a day they only watched", async () => {
    const { deps, store, prompts, say, pass } = world();
    await say("tobi", "I'm off.");
    pass(2 * HOUR);
    await lookBack(deps, "mara");
    expect(prompts).toEqual([]);
    expect(store.lines("mara", 9_999)).toEqual([]);
  });

  it("tells a story once it pauses, all of it at once", async () => {
    const { deps, store, prompts, replies, verdicts, pages, lived, pass } =
      world({ lookAfterChars: 1, restHours: 2, lookAfterHours: 24 });
    const part = (story: string, title: string) => [
      look(notes("I ran.", "I hid.", "I ran."), goes(story, "1-3", title)),
    ];
    // Each part is two hours after the one before: it never pauses for three.
    for (let i = 0; i < 3; i += 1) {
      await lived(`part${i}`);
      replies.push(...part(i ? "K1" : "N1", `Run ${i}`));
      verdicts.push([big()]);
      await lookBack(deps, "mara");
      expect(store.stories("mara", 9)).toMatchObject([{ step: "write" }]);
      expect(due(deps)).toEqual([]);
    }
    expect(prompts).toHaveLength(3);
    expect(pages).toEqual([]);
    // Nobody says a word, and it is told all the same.
    pass(HOUR);
    expect(due(deps)).toEqual(["mara"]);
    replies.push("All of it.");
    await lookBack(deps, "mara");
    expect(prompts).toHaveLength(4);
    for (const i of [0, 1, 2]) expect(prompts[3]).toContain(`you: part${i} 0`);
    expect(pages).toMatchObject([{ sections: [{ text: "All of it." }] }]);
    expect(due(deps)).toEqual([]);
  });

  it("reads what waits before it tells a story that paused", async () => {
    const { deps, prompts, replies, verdicts, pages, lived } = world({
      restHours: 2,
      lookAfterHours: 24,
    });
    await lived("start");
    replies.push(
      look(notes("I ran.", "I hid.", "I fell."), goes("N1", "1-3", "A run")),
    );
    verdicts.push([big()]);
    await lookBack(
      { ...deps, config: { ...deps.config, lookAfterChars: 1 } },
      "mara",
    );
    // Too little for a look of its own.
    await lived("end");
    expect(due(deps)).toEqual(["mara"]);
    replies.push(look(notes("I got up."), goes("K1", "1", "A run")));
    verdicts.push([big()]);
    await lookBack(deps, "mara");
    expect(prompts).toHaveLength(2);
    expect(pages).toEqual([]);
    await lived("other");
    replies.push(look(notes()), "All of it.");
    await lookBack(deps, "mara");
    expect(prompts[3]).toContain("you: start 0");
    expect(prompts[3]).toContain("you: end 0");
    expect(pages).toHaveLength(1);
  });

  it("doesn't wait for a pause forever", async () => {
    const { deps, replies, verdicts, pages, lived } = world({
      lookAfterChars: 1,
      restHours: 2,
      lookAfterHours: 5,
    });
    for (let i = 0; i < 3; i += 1) {
      await lived(`part${i}`);
      replies.push(
        look(notes("A.", "B.", "C."), goes(i ? "K1" : "N1", "1-3", "Run")),
      );
      verdicts.push([big()]);
      if (i === 2) replies.push("So far.");
      await lookBack(deps, "mara");
      expect(pages).toHaveLength(i === 2 ? 1 : 0);
    }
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
    replies.push(offline);
    await stops();
    replies.push(
      look(
        notes("I saw it.", "I ran.", "I got it."),
        goes("N1", "1-3", "The key"),
      ),
    );
    verdicts.push(offline);
    await stops();
    verdicts.push([big()]);
    replies.push(offline);
    await stops();
    replies.push("Told.");
    await lookBack(deps, "mara");
    expect(pages).toHaveLength(1);
    expect(prompts).toHaveLength(4);
    expect(batches).toHaveLength(2);
    expect(store.stories("mara", 9)).toHaveLength(1);
  });

  it("asks about less where nobody will answer, and lets go of the least", async () => {
    const { deps, store, prompts, replies, say, pass } = world();
    for (let i = 0; i < 24; i += 1)
      await say("mara", `${i < 12 ? "fine" : "rude"} ${"la ".repeat(45)}`);
    pass(2 * HOUR);
    const no = "I'd rather not.";
    replies.push(no, no, no, look(notes("Fine.")));
    await lookBack(deps, "mara");
    expect(prompts[3]).not.toContain("rude");
    expect(store.loose("mara", 9)).toMatchObject([{ what: "Fine." }]);
    expect(store.lines("mara", 9_999)).toHaveLength(12);
    // The rest is next, and one small enough is given up on.
    expect(due(deps)).toEqual(["mara"]);
    replies.push(no, no, no);
    // It says so, so that a model which never answers is asked less and less.
    await expect(lookBack(deps, "mara")).rejects.toThrow("12 lines let go");
    expect(store.lines("mara", 9_999)).toEqual([]);
    expect(replies).toEqual([]);
  });

  it("asks again for an answer that was cut off before its stories", async () => {
    const { deps, store, replies, lived } = world();
    await lived("key");
    replies.push(
      '{"notes": [{"n": 1, "blocks": "1", "what": "I ran."}, {"n": 2, "bl',
      look(notes("I ran.")),
    );
    await lookBack(deps, "mara");
    expect(store.loose("mara", 9)).toHaveLength(1);
    expect(replies).toEqual([]);
  });

  it("comes to the same wherever the Gateway stops and starts again", async () => {
    /** Two days, with a restart at the `at`th thing that happens outside. */
    const live = async (at: number) => {
      const folder = mkdtempSync(path.join(tmpdir(), "stories-"));
      const file = path.join(folder, "stories.sqlite");
      const { deps, people, lessons, lived, pass } = world({}, file);
      const pages = new Map<string, readonly string[]>();
      let happened = 0;
      let asks = 0;
      const happens = () => {
        happened += 1;
        if (happened === at) throw new Error("stopped");
      };
      let running: LookDeps = {
        ...deps,
        ask: (prompt) =>
          Promise.resolve().then(() => {
            happens();
            asks += 1;
            const seen = /you: (key|chase|boat) 0/.exec(prompt)?.[1];
            const reply = prompt.includes('{"learned":')
              ? JSON.stringify({
                  learned: [
                    { stories: "S1", about: "Tobi", learned: "Tobi tires." },
                  ],
                })
              : prompt.includes("writing your diary")
                ? // Never called the same twice.
                  `${prompt.includes("Title:") ? `Title: The ${seen} ${asks}\n` : ""}Told: ${seen}.`
                : prompt.includes("private wiki")
                  ? JSON.stringify({
                      people: [{ person: "P1", new: 1, lately: "We race." }],
                    })
                  : JSON.stringify(
                      seen
                        ? look(
                            notes("Tobi came.", "I beat Tobi.", "It ended."),
                            goes(
                              seen === "chase" ? "K1" : "N1",
                              "1-3",
                              "A run",
                            ),
                          )
                        : look(notes()),
                    );
            happens();
            return reply;
          }),
        decide: (_agentId, batch) =>
          Promise.resolve().then(() => {
            happens();
            asks += 1;
            return verdictsOn(batch, [big()]);
          }),
        keepPage: (_agentId, { n, title, sections, page }) => {
          happens();
          const id = page ?? `${title}-${n}`;
          pages.set(
            id,
            sections.map(({ text }) => text),
          );
          happens();
          return id;
        },
        learning: {
          ...deps.learning,
          learn: (...day) => {
            deps.learning.learn(...day);
            happens();
          },
        },
        people: {
          ...deps.people,
          keep: (...change) => {
            deps.people.keep(...change);
            happens();
          },
        },
      };
      const goOn = async () => {
        while (due(running).length)
          try {
            await lookBack(running, "mara");
          } catch (error) {
            if (!String(error).includes("stopped")) throw error;
            // All that was in memory is gone.
            delete (globalThis as Record<symbol, unknown>)[
              Symbol.for("kazusa.storyDatabases")
            ];
            const store = openStoryDatabase({ path: file });
            Object.assign(deps, { store });
            running = { ...running, store };
          }
      };
      for (const chat of ["key", "chase", "boat"]) {
        await lived(chat);
        await goOn();
      }
      pass(24 * HOUR);
      await lived("after");
      await goOn();
      const stories = running.store
        .stories("mara", 9)
        .map(({ title, sections, step, ...story }) => ({
          step,
          title: title.replace(/ \d+$/, ""),
          sections: sections.map(({ text }) => text),
          strength: story.strength,
          notes: running.store.notes(story.n).map(({ told }) => told),
        }));
      rmSync(folder, { recursive: true, force: true });
      return {
        happened,
        asks,
        came: { stories, pages: [...pages.values()], people: [...people] },
        // Cut off as it is written down, a day may be written down again.
        learned: lessons.learned.at(-1)?.lessons.map(({ from, ...lesson }) => ({
          ...lesson,
          from: from.map((page) => page.replace(/ \d+/, "")),
        })),
      };
    };
    const whole = await live(0);
    expect(whole.came.pages).toEqual([
      ["Told: key.", "Told: chase."],
      ["Told: boat."],
    ]);
    expect(whole.came.stories).toHaveLength(2);
    expect(whole.learned).toMatchObject([{ text: "Tobi tires." }]);
    expect(whole.happened).toBeGreaterThan(20);
    for (let at = 1; at <= whole.happened; at += 1) {
      const { came, asks, learned } = await live(at);
      expect(learned).toEqual(whole.learned);
      expect(came, `stopped at ${at}`).toEqual(whole.came);
      // At most the answer that was on its way is asked for again.
      expect(asks).toBeLessThanOrEqual(whole.asks + 1);
    }
    // Lives two days again for each stop: over 5 s on a busy machine.
  }, 20_000);

  it("lets be what gets no answer, and nothing is lost of it", async () => {
    const { deps, store, replies, verdicts, pages, lived } = world();
    await lived("key");
    replies.push(
      look(
        notes("I saw it.", "I ran.", "I got it."),
        goes("N1", "1-3", "The key"),
      ),
    );
    verdicts.push(undefined);
    await expect(lookBack(deps, "mara")).rejects.toThrow("no usable judgment");
    expect(due(deps)).toEqual([]);
    expect(store.stories("mara", 9)[0]).not.toHaveProperty("strength");
    await lived("more");
    replies.push(
      look(notes("They found me."), goes("K1", "1", "The key")),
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
      look(
        notes("Tobi ran.", "I beat Tobi.", "I slept."),
        goes("N1", "1-3", "The race"),
      ),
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
      look(
        notes("Tobi ran.", "I beat Tobi.", "I slept."),
        goes("K1", "1-3", "The race"),
      ),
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

describe("what a day teaches", () => {
  /** They raced twice, a night apart; the second came out of the first. */
  const raced = async () => {
    const it = world();
    await it.lived("race");
    it.replies.push(
      look(
        notes("Tobi ran.", "I won.", "I rested."),
        goes("N1", "1-3", "The race"),
      ),
      "Title: The race\nIn short: The race, and how it came out.\n\nI won.",
    );
    it.verdicts.push([big()]);
    await lookBack(it.deps, "mara");
    it.pass(3 * HOUR);
    await lookBack(it.deps, "mara");
    it.pass(12 * HOUR);
    await lookBack(it.deps, "mara");
    await it.lived("again");
    it.replies.push(
      look(
        notes("Tobi cheated.", "I lost.", "I sulked."),
        goes("N1", "1-3", "The rematch"),
      ),
    );
    it.verdicts.push([{ ...small, from: 1 }]);
    await lookBack(it.deps, "mara");
    return it;
  };

  it("is asked once the day is over, by its stories and what they came out of", async () => {
    const { deps, pass, lessons } = await raced();
    expect(lessons.asked).toHaveLength(1);
    lessons.known.push({
      date: "2026-01-05",
      text: "I always win.",
      about: "me",
    });
    pass(24 * HOUR);
    const lesson = {
      stories: "S1, E1, E9",
      expected: "to win",
      came: "I lost",
      about: "Tobi Lund",
      learned: "He cheats when he is behind, so I will watch his feet.",
      instead: "L1",
    };
    lessons.replies.push({
      learned: [lesson, { ...lesson, about: "" }],
      lately: "Sore.",
    });
    await lookBack(deps, "mara");
    expect(lessons.asked).toHaveLength(2);
    const asked = lessons.asked[1];
    expect(asked).toContain(
      "S1. The rematch: The rematch, and how it came out.\n- Tobi cheated.\n- I lost.\n- I sulked.",
    );
    expect(asked).toContain("E1. The race: ");
    expect(asked).toContain("L1. (about me) I always win.");
    expect(lessons.learned.at(-1)).toEqual({
      date: "2026-01-06",
      lately: "Sore.",
      cast: [],
      lessons: [
        {
          about: "Tobi Lund",
          text: lesson.learned,
          // Only the first has a page to link to.
          from: ["page-1"],
          // The very lines the notes were made of.
          said: [{ chatId: "huddle:again", from: 4, to: 6 }],
          instead: lessons.known[0],
        },
      ],
    });
    // Once.
    await lookBack(deps, "mara");
    expect(lessons.asked).toHaveLength(2);
  });

  it("asks once, also when the states can't be moved", async () => {
    const { deps, pass, lessons } = await raced();
    pass(24 * HOUR);
    lessons.replies.push({ learned: [], states: { own: { nerve: "+1" } } });
    const states: LookDeps["states"] = {
      text: async () => "nerve: 5",
      apply: async () => {
        throw new Error("full");
      },
    };
    await expect(lookBack({ ...deps, states }, "mara")).rejects.toThrow("full");
    await lookBack({ ...deps, states }, "mara");
    expect(lessons.asked).toHaveLength(2);
  });

  it("waits for a model it can't reach, and lets be what can't be read", async () => {
    const { deps, pass, lessons } = await raced();
    pass(24 * HOUR);
    lessons.replies.push(new Error("offline"));
    await expect(lookBack(deps, "mara")).rejects.toThrow("offline");
    lessons.replies.push("no", "no", "no");
    await lookBack(deps, "mara");
    expect(lessons.asked).toHaveLength(5);
    expect(lessons.learned).toHaveLength(1);
    await lookBack(deps, "mara");
    expect(lessons.asked).toHaveLength(5);
  });

  it("moves the world's states, toward those of the day by any name", async () => {
    const applied: unknown[] = [];
    const { deps, lived, replies, verdicts, pass, lessons } = world();
    const states: LookDeps["states"] = {
      text: async (_agentId, people) => `Toward ${people.join()}: trust: 5`,
      apply: async (...change) => {
        applied.push(change);
        return { moved: [], left: [] };
      },
    };
    await lived("race");
    replies.push(
      look(
        notes("Tobi ran.", "I beat Tobi.", "I rested."),
        goes("N1", "1-3", "The race"),
      ),
    );
    verdicts.push([small]);
    await lookBack(deps, "mara");
    pass(24 * HOUR);
    replies.push({ people: [] });
    lessons.replies.push({
      learned: [],
      lately: "",
      states: {
        own: { nerve: "+1" },
        toward: { "Tobi Lund `tobi`": { trust: 3 }, nobody: { trust: 1 } },
      },
    });
    await lookBack({ ...deps, states }, "mara");
    expect(lessons.asked[0]).toContain("Toward tobi,user:tobi: trust: 5");
    expect(applied).toEqual([
      [
        "mara",
        ["tobi", "user:tobi"],
        {
          own: { nerve: "+1" },
          toward: { tobi: { trust: 3 }, "user:tobi": { trust: 3 } },
        },
      ],
    ]);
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
    look(
      notes("All came.", "All left.", "I slept."),
      goes("N1", "1-3", "The party"),
    ),
  );
  verdicts.push([small]);
  await lookBack(met, "mara");
  pass(24 * HOUR);
  replies.push(
    { people: [1, 3].map((n) => ({ person: `P${n}`, new: 1 })) },
    { people: [{ person: "P1", new: 1 }] },
  );
  await lookBack(met, "mara");
  expect(prompts).toHaveLength(3);
  expect(prompts[1]).toMatch(/== P1\. Ann\.[^]*== P6\. Flo\./);
  expect(prompts[2]).toContain("== P1. Gus.");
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
  registerStories(
    { pluginConfig: { stories: { characters: [] } } } as never,
    {} as never,
  );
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
  // A world without one: no story is strong, and the rest goes on.
  expect(await askDecision(undefined)("mara", batch, "1")).toBeUndefined();
});
