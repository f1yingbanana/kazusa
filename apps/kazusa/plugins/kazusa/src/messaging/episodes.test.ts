import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { findEpisodes, type PageLink } from "./episodes.ts";
import { openMessageDatabase, type MessageStore } from "./message-database.ts";
import type { MessageDelivery } from "./messaging.ts";
import type { SendMessageParams } from "./conversations.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-11-20T09:00:00Z");

let sequence = 0;

/**
 * One delivered message: every copy written, read by everyone in `audience`
 * unless named in `unread`.
 */
function said(
  sender: string,
  chatId: string,
  audience: readonly string[],
  minute: number,
  text: string | Partial<SendMessageParams>,
  unread: readonly string[] = [],
): MessageDelivery {
  sequence += 1;
  const at = T0 + minute * MINUTE;
  return {
    id: `m${sequence}`,
    sequence,
    sender,
    senderName: sender.toUpperCase(),
    chatId,
    audience,
    params: {
      requestId: `r${sequence}`,
      ...(typeof text === "string" ? { text } : { text: "", ...text }),
    },
    timestamp: at,
    copies: audience.map((agentId) => ({
      agentId,
      sessionKey: chatId.startsWith("direct:")
        ? `agent:${agentId}:chat:direct:${audience.find((other) => other !== agentId)}`
        : `agent:${agentId}:chat:${chatId}`,
      role: agentId === sender ? ("assistant" as const) : ("user" as const),
      messageId: `x${sequence}:${agentId}`,
      published: true,
      notified: true,
      ...(agentId !== sender && !unread.includes(agentId)
        ? { readAt: at + 1 }
        : {}),
    })),
  };
}

async function storeOf(
  messages: readonly MessageDelivery[],
): Promise<MessageStore> {
  const store = openMessageDatabase({ path: ":memory:" });
  for (const message of messages) await store.register(message.id, message);
  return store;
}

const texts = (store: MessageStore, agentId: string, text: string) =>
  findEpisodes(store, agentId, { texts: [text] }).map((episode) =>
    episode.lines.map((line) => line.text),
  );

describe("chat search", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("searches words as they were heard", async () => {
    const store = await storeOf([
      said("bob", "huddle:h", ["alice", "bob"], 0, {
        text: "waves the lantern",
        type: "action",
      }),
      said("bob", "huddle:h", ["alice", "bob"], 1, {
        text: "fine",
        face: { name: "glum", seen: "Bob scowls." },
      }),
    ]);
    expect(store.find("alice", '"lantern"', { limit: 5 })[0]?.message.id).toBe(
      "m1",
    );
    expect(store.find("alice", '"scowl"', { limit: 5 })[0]?.message.id).toBe(
      "m2",
    );
    expect(texts(store, "alice", "the lantern")).toEqual([
      ["*waves the lantern*", "Bob scowls. fine"],
    ]);
  });

  it("indexes what a database already held, once, when search is new", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "kazusa-search-"));
    const file = path.join(dir, "messages.sqlite");
    const holder = globalThis as Record<symbol, Map<string, unknown>>;
    const first = openMessageDatabase({ path: file });
    await first.register("m1", {
      ...said("bob", "group:g", ["alice", "bob"], 0, "the eclipse is tonight"),
      id: "m1",
    });
    // As a database from before search: no table, view or trigger.
    const raw = new DatabaseSync(file);
    raw.exec(
      "DROP TRIGGER message_text_insert; DROP TABLE message_text; DROP VIEW message_words;",
    );
    raw.close();
    holder[Symbol.for("kazusa.messageDatabases")]?.delete(file);
    const reopened = openMessageDatabase({ path: file });
    expect(reopened.find("alice", '"eclipse"', { limit: 5 })).toHaveLength(1);
    holder[Symbol.for("kazusa.messageDatabases")]?.delete(file);
  });

  it("never reaches past the character's own audience or what they read", async () => {
    const before = ["alice", "bob"];
    const after = ["alice", "carol"];
    const store = await storeOf([
      // Bob was in the group, then left; Carol joined after.
      said("alice", "group:g", before, 0, "the vault code is seven"),
      said("bob", "group:g", before, 1, "seven, got it, the vault"),
      said("alice", "group:g", after, 120, "the vault code changed to nine"),
      said("carol", "group:g", after, 121, "nine for the vault, noted"),
      // Alice has not read this one yet.
      said("carol", "group:g", after, 122, "the vault is open now", ["alice"]),
    ]);
    const bob = texts(store, "bob", "vault code").flat();
    expect(bob).toContain("the vault code is seven");
    expect(bob.join(" ")).not.toMatch(/nine|open/);
    const carol = texts(store, "carol", "vault code").flat();
    expect(carol).toContain("nine for the vault, noted");
    expect(carol.join(" ")).not.toMatch(/seven/);
    const alice = texts(store, "alice", "vault open").flat();
    expect(alice).not.toContain("the vault is open now");
    expect(store.find("alice", '"open"', { limit: 5 })).toEqual([]);
    expect(
      store.sentBy("alice", ["carol"], { limit: 5 }).map((m) => m.params.text),
    ).toEqual(["nine for the vault, noted"]);
  });

  it("brings up the chunk a hit is in: a silence ends it, who hears doesn't", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("alice", "huddle:h", pair, 0, "morning, early start"),
      // Forty minutes later: another episode.
      said("bob", "huddle:h", pair, 40, "about the picnic on saturday"),
      said("alice", "huddle:h", pair, 41, "I promise to bring sandwiches"),
      said("bob", "huddle:h", pair, 42, "great"),
      // Carol walks up: the same conversation, so the same chunk.
      said("carol", "huddle:h", ["alice", "bob", "carol"], 43, "hi both"),
    ]);
    expect(texts(store, "alice", "promise sandwiches")).toEqual([
      [
        "about the picnic on saturday",
        "I promise to bring sandwiches",
        "great",
        "hi both",
      ],
    ]);
  });

  it("allows a text an hour to be answered, but not a huddle a quarter hour", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "the ferry timetable changed"),
      said("alice", "huddle:h", pair, 20, "noted"),
      said("bob", "direct:ab", pair, 0, "will you feed the cat on sunday?"),
      // Read and answered after a while.
      said("alice", "direct:ab", pair, 40, "yes, I promise"),
      // Hours later, another conversation.
      said("bob", "direct:ab", pair, 40 + 3 * 60, "good morning"),
    ]);
    expect(texts(store, "alice", "ferry timetable")).toEqual([
      ["the ferry timetable changed"],
    ]);
    expect(texts(store, "alice", "feed the cat on sunday")).toEqual([
      ["will you feed the cat on sunday?", "yes, I promise"],
    ]);
  });

  it("leaves out what the turn already shows", async () => {
    const pair = ["alice", "bob"];
    const lines = [
      said("bob", "direct:ab", pair, 0, "bring the red kite on saturday?"),
      said("alice", "direct:ab", pair, 5, "the red kite, promised"),
      // Hours later: the question being answered, in the turn's tail.
      said("bob", "direct:ab", pair, 600, "what was it, the kite? which one?"),
    ];
    const question = lines[2];
    const store = await storeOf(lines);
    const episodes = findEpisodes(store, "alice", {
      texts: ["the red kite"],
      hidden: { ids: [question.id] },
    });
    expect(episodes.map((episode) => episode.lines.map((l) => l.text))).toEqual(
      [["bring the red kite on saturday?", "the red kite, promised"]],
    );
  });

  it("leaves shown lines out before its candidate limit", async () => {
    const pair = ["alice", "bob"];
    const asked = said(
      "bob",
      "direct:ab",
      pair,
      0,
      "will you mind my kite over the long weekend?",
    );
    // An hour of short lines in the tail, all better matches.
    const tail = Array.from({ length: 50 }, (_, i) =>
      said("bob", "direct:ab", pair, 900 + i, "kite!"),
    );
    const store = await storeOf([asked, ...tail]);
    const found = findEpisodes(store, "alice", {
      texts: ["kite"],
      hidden: { ids: tail.map((message) => message.id) },
    });
    expect(
      found.flatMap((episode) => episode.lines.map((l) => l.text)),
    ).toEqual(["will you mind my kite over the long weekend?"]);
  });

  it("returns episodes until about its budget, however many", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf(
      Array.from({ length: 12 }, (_, i) =>
        said("bob", `group:g${i}`, pair, i, `the harbour lantern, part ${i}`),
      ),
    );
    const episodes = findEpisodes(store, "alice", {
      texts: ["harbour lantern"],
    });
    // Short episodes: more than three fit.
    expect(episodes.length).toBe(12);
    const tight = findEpisodes(
      store,
      "alice",
      { texts: ["harbour lantern"] },
      40,
    );
    expect(tight.length).toBeGreaterThan(0);
    expect(tight.length).toBeLessThan(12);
  });

  it("keeps an episode to the chunk holding the hit", async () => {
    const pair = ["alice", "bob"];
    const filler = "word ".repeat(60).trim();
    const store = await storeOf([
      ...Array.from({ length: 6 }, (_, i) =>
        said("bob", "direct:ab", pair, i, `${filler} ${i}`),
      ),
      said("alice", "direct:ab", pair, 6, "the umbrella is in the hall"),
      ...Array.from({ length: 6 }, (_, i) =>
        said("bob", "direct:ab", pair, 7 + i, `${filler} ${7 + i}`),
      ),
    ]);
    const [episode] = findEpisodes(store, "alice", { texts: ["umbrella"] });
    // The closed chunk that matched, whole, and nothing around it.
    const [{ chunk }] = store.findChunks("alice", '"umbrella"', { limit: 1 });
    expect(episode.lines.map((line) => line.id)).toEqual(chunk.ids);
    expect(episode.lines.length).toBeLessThan(10);
    expect(
      episode.lines.every(
        (line) => line.sessionKey === "agent:alice:chat:direct:bob",
      ),
    ).toBe(true);
  });

  it("shows each line once and ranks the better match first", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "direct:ab", pair, 0, "my room flickers"),
      said(
        "alice",
        "direct:ab",
        pair,
        1,
        "and the old lamp out by the lighthouse door broke",
      ),
      said("bob", "group:g", pair, 300, "the lighthouse lamp"),
      said("alice", "group:g", pair, 301, "lighthouse lamp again"),
      said("bob", "group:g", pair, 302, "a lighthouse lamp keeper"),
    ]);
    const episodes = findEpisodes(store, "alice", {
      texts: ["lighthouse lamp"],
    });
    expect(episodes.map((episode) => episode.chatId)).toEqual([
      "group:g",
      "direct:ab",
    ]);
    // Three hits in one chunk: one episode.
    expect(episodes[0].lines).toHaveLength(3);
    expect(episodes[0].score).toBeGreaterThan(episodes[1].score);
  });

  it("matches a name as a name, so its mentions don't bury what was asked", async () => {
    const pair = ["alice", "noa"];
    const crowd = ["alice", "bob", "carol"];
    const store = await storeOf([
      said(
        "noa",
        "direct:an",
        pair,
        0,
        "Could you promise to bring the green thermos and your spare abacus on Saturday's outing? I will need both for the tally.",
      ),
      // A busy world: promises are common, mentions of her rarer, and the
      // short ones score higher than her long request.
      ...Array.from({ length: 200 }, (_, i) =>
        said("bob", `group:f${i % 9}`, crowd, 60 + i * 40, `lunch ${i}`),
      ),
      ...Array.from({ length: 30 }, (_, i) =>
        said("bob", `group:p${i % 5}`, crowd, 50 + i * 40, "I promise!"),
      ),
      ...Array.from({ length: 40 }, (_, i) =>
        said("carol", `group:m${i % 5}`, crowd, 55 + i * 40, "Noa!"),
      ),
      // Mentioning her and the word: a different query's score scale.
      said("carol", "group:z", crowd, 3000, "Noa, I promise"),
    ]);
    const episodes = findEpisodes(store, "alice", {
      texts: ["what did I promise Noa"],
      entities: [{ id: "noa", names: ["Noa Ushio"] }],
    });
    expect(episodes.slice(0, 2).map((episode) => episode.chatId)).toContain(
      "direct:an",
    );
  });

  it("matches the people a query names: who spoke, or a mention", async () => {
    const trio = ["alice", "bob", "carol"];
    const store = await storeOf([
      said("carol", "group:a", trio, 0, "I will water the plants"),
      said("bob", "group:b", trio, 300, "the plants need water"),
      said("alice", "group:c", trio, 600, "ask Bobby about the plants"),
      // The last thing Bob said, about something else.
      said("bob", "group:d", trio, 900, "see you at the station"),
    ]);
    const bob = [{ id: "bob", names: ["Bobby"] }];
    const episodes = findEpisodes(store, "alice", {
      texts: ["what did bob say about the plants"],
      entities: bob,
    });
    expect(
      episodes
        .map((episode) => episode.chatId)
        .slice(0, 2)
        .sort(),
    ).toEqual(["group:b", "group:c"]);
    // Only the words asked about: what Bob said of other things stays out.
    expect(episodes.map((episode) => episode.chatId)).toEqual([
      expect.any(String),
      expect.any(String),
      "group:a",
    ]);
    // A name alone finds what they said and where they were mentioned.
    expect(
      findEpisodes(store, "alice", { texts: ["Bobby?"], entities: bob })
        .map((episode) => episode.chatId)
        .sort(),
    ).toEqual(["group:b", "group:c", "group:d"]);
  });

  it("floors what a person said and what names them each on its own", async () => {
    const trio = ["alice", "bob", "carol"];
    const filler = Array.from({ length: 150 }, (_, i) => `word${i}`).join(" ");
    const store = await storeOf([
      // What Bob said: the word asked about, once, in a long line, far below
      // the best plain match, so only the search of what he said keeps it.
      said("bob", "group:a", trio, 0, `${filler} plants ${filler}`),
      said("carol", "group:b", trio, 300, "plants plants"),
      // A mention scores the name's words too, far above any of those.
      said("carol", "group:c", trio, 600, "Bobby plants Bobby plants Bobby"),
    ]);
    const chats = findEpisodes(store, "alice", {
      texts: ["the plants"],
      entities: [{ id: "bob", names: ["Bobby"] }],
    }).map((episode) => episode.chatId);
    expect(chats).toContain("group:a");
  });
});

describe("passive recall", () => {
  const HOUR = 60 * MINUTE;
  const recent = (now: number) => ({
    now,
    since: now - 72 * HOUR,
    halfLifeMs: 24 * HOUR,
  });
  const lines = (episodes: ReturnType<typeof findEpisodes>) =>
    episodes.map((episode) => episode.lines.map((line) => line.text));

  it("gives each huddle member only the lines they took in", async () => {
    const four = ["alice", "bob", "carol", "dave"];
    const store = await storeOf([
      // Before Dave arrived, and silences apart, so each is its own episode.
      said(
        "bob",
        "huddle:h",
        ["alice", "bob", "carol"],
        0,
        "the bakery owes us a cake",
      ),
      said(
        "carol",
        "huddle:h",
        four,
        30,
        "the bakery cake is for dave's birthday",
      ),
      // Carol stepped away; Dave missed this one.
      said(
        "alice",
        "huddle:h",
        ["alice", "bob", "dave"],
        60,
        "bakery cake, keep it quiet",
        ["dave"],
      ),
      // Only Bob and Carol, in a text.
      said(
        "bob",
        "direct:bc",
        ["bob", "carol"],
        90,
        "I'll pick up the bakery cake",
      ),
    ]);
    const now = T0 + 120 * MINUTE;
    const recalled = (agentId: string) =>
      lines(
        findEpisodes(store, agentId, {
          texts: ["is the bakery cake ready?"],
          seeds: four
            .filter((id) => id !== agentId)
            .map((id) => ({ id, names: [id] })),
          recency: recent(now),
        }),
      )
        .flat()
        .sort();
    expect(recalled("alice")).toEqual(
      [
        "the bakery owes us a cake",
        "the bakery cake is for dave's birthday",
        "bakery cake, keep it quiet",
      ].sort(),
    );
    expect(recalled("bob")).toEqual(
      [
        "the bakery owes us a cake",
        "the bakery cake is for dave's birthday",
        "bakery cake, keep it quiet",
        "I'll pick up the bakery cake",
      ].sort(),
    );
    expect(recalled("carol")).toEqual(
      [
        "the bakery owes us a cake",
        "the bakery cake is for dave's birthday",
        "I'll pick up the bakery cake",
      ].sort(),
    );
    expect(recalled("dave")).toEqual([
      "the bakery cake is for dave's birthday",
    ]);
  });

  it("reads only the last three days, an older line fainter than a newer one", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "direct:ab", pair, 0, "the ferry timetable changed"),
      said("bob", "group:g1", pair, 30 * 60, "ferry timetable, page two"),
      said("bob", "group:g2", pair, 60 * 60, "ferry timetable, page two"),
    ]);
    const now = T0 + 80 * HOUR;
    const found = findEpisodes(store, "alice", {
      texts: ["ferry timetable"],
      recency: recent(now),
    });
    // Eighty hours back is out; of two equal matches, the newer leads.
    expect(found.map((episode) => episode.chatId)).toEqual([
      "group:g2",
      "group:g1",
    ]);
    // Thirty hours newer: 2^(30/24) as strong, less the one rank between them.
    expect(found[0].score / found[1].score).toBeCloseTo(
      2 ** (30 / 24) * (10 / 11),
      5,
    );
  });

  it("weighs who is here only with words to match", async () => {
    const trio = ["alice", "bob", "carol"];
    const store = await storeOf([
      said("carol", "group:g", trio, 0, "the boat needs paint"),
      said("bob", "group:g", trio, 60, "the boat needs paint too"),
      said("bob", "group:h", trio, 120, "lovely weather"),
    ]);
    const now = T0 + 121 * MINUTE;
    const bob = [{ id: "bob", names: ["Bob"] }];
    // Bob's line about the boat leads; his small talk never comes up.
    expect(
      findEpisodes(store, "alice", {
        texts: ["paint the boat"],
        seeds: bob,
        recency: recent(now),
      })[0]?.lines.map((line) => line.text),
    ).toContain("the boat needs paint too");
    expect(
      findEpisodes(store, "alice", {
        texts: ["hello"],
        seeds: bob,
        recency: recent(now),
      }),
    ).toEqual([]);
  });

  it("searches each concern on its own, so one long text can't drown another", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "group:g1", pair, 0, "the lighthouse lamp is broken"),
      said("bob", "group:g2", pair, 60, "meet at the market for apples"),
    ]);
    const found = findEpisodes(store, "alice", {
      texts: ["the lighthouse lamp flickers, the lighthouse", "buy apples"],
      recency: recent(T0 + 2 * HOUR),
    });
    expect(found.map((episode) => episode.chatId).sort()).toEqual([
      "group:g1",
      "group:g2",
    ]);
  });
});

describe("chunk recall", () => {
  const HOUR = 60 * MINUTE;
  /** Gives every closed chunk a vector: `[1, 0]` when its text has `near`. */
  const embedAll = (store: MessageStore, near: string): void => {
    const { texts, through } = store.pendingChunks("test/one", 100);
    store.addChunkVectors(
      "test/one",
      texts.map(({ hash, text }) => ({
        hash,
        vector: Float32Array.from(text.includes(near) ? [1, 0] : [0, 1]),
      })),
      through,
    );
  };
  const lineTexts = (episodes: ReturnType<typeof findEpisodes>) =>
    episodes.flatMap((episode) => episode.lines.map((line) => line.text));

  it("finds a closed chunk by words spread over its lines", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "direct:ab", pair, 0, "could I borrow your ladder"),
      said("alice", "direct:ab", pair, 1, "of course"),
      said("alice", "direct:ab", pair, 2, "bring it back friday"),
    ]);
    const chunksOnly = {
      texts: ["ladder friday"],
      units: { lines: false, chunkWords: true, chunkVectors: false },
    };
    // Open: the index doesn't hold it yet.
    expect(findEpisodes(store, "alice", chunksOnly)).toEqual([]);
    store.closeQuiet(T0 + 13 * HOUR);
    expect(lineTexts(findEpisodes(store, "alice", chunksOnly))).toEqual([
      "could I borrow your ladder",
      "of course",
      "bring it back friday",
    ]);
    // Shown lines stay out of a chunk's episode too.
    const [, , last] = store.lastClosed("direct:ab")!.ids;
    expect(
      lineTexts(
        findEpisodes(store, "alice", {
          ...chunksOnly,
          hidden: { ids: [last] },
        }),
      ),
    ).not.toContain("bring it back friday");
  });

  it("finds a chunk by vector with no word in common, and words without one", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "風船を三つ買ってきて"),
      said("alice", "huddle:h", pair, 1, "わかった"),
      said("bob", "huddle:h", pair, 30, "the weather is nice"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedAll(store, "風船");
    const query = {
      texts: ["balloons for the party"],
      vectors: { model: "test/one", byText: [Float32Array.from([1, 0.1])] },
    };
    expect(lineTexts(findEpisodes(store, "alice", query))).toEqual([
      "風船を三つ買ってきて",
      "わかった",
    ]);
    // No vector for the text, or none in this model: words only.
    expect(
      findEpisodes(store, "alice", {
        ...query,
        vectors: { model: "test/one", byText: [undefined] },
      }),
    ).toEqual([]);
    expect(
      findEpisodes(store, "alice", {
        ...query,
        vectors: { ...query.vectors, model: "test/two" },
      }),
    ).toEqual([]);
  });

  it("ranks a chunk for a huddle member only if they took in half of it", async () => {
    const pair = ["alice", "bob"];
    const all = ["alice", "bob", "carol"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "風船を三つ買ってきて"),
      said("alice", "huddle:h", pair, 1, "わかった"),
      said("bob", "huddle:h", pair, 2, "赤いのがいい"),
      said("alice", "huddle:h", all, 3, "カロルも来た, bring balloons"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedAll(store, "風船");
    const query = {
      texts: ["party"],
      vectors: { model: "test/one", byText: [Float32Array.from([1, 0])] },
    };
    expect(lineTexts(findEpisodes(store, "alice", query))).toHaveLength(4);
    expect(findEpisodes(store, "carol", query)).toEqual([]);
    // Nor by its words: a closed chunk ranks for its lines, and a sliver of
    // one is not worth its room (§4).
    expect(findEpisodes(store, "carol", { texts: ["balloons"] })).toEqual([]);
  });

  it("ranks a closed chunk for its lines, and lines no closed chunk holds", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "direct:ab", pair, 0, "the ladder is in the shed"),
      said("alice", "direct:ab", pair, 1, "thanks"),
      // Another chat, still going: no closed chunk holds it.
      said("bob", "group:g", pair, 13 * 60, "who has the ladder now?"),
    ]);
    store.closeQuiet(T0 + 13 * 60 * MINUTE);
    const closed = store.lastClosed("direct:ab")!;
    expect(
      store.chunkHolding({ chatId: "direct:ab", sequence: closed.lastSequence })
        ?.n,
    ).toBe(closed.n);
    expect(store.lastClosed("group:g")).toBeUndefined();
    // Words only: the shed line comes back through its chunk, the open
    // chat's line through its own words.
    const found = findEpisodes(store, "alice", {
      texts: ["ladder"],
      units: { chunkVectors: false },
    });
    expect(found.map((episode) => episode.chatId).sort()).toEqual([
      "direct:ab",
      "group:g",
    ]);
    expect(
      found.find((episode) => episode.chatId === "direct:ab")!.lines,
    ).toHaveLength(2);
  });

  it("ranks chunks by vector when they have one, and by words until then", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "the ferry leaves at nine"),
      said("alice", "huddle:h", pair, 1, "noted"),
      said("bob", "huddle:h", pair, 30, "the ferry tickets are sold out"),
      said("alice", "huddle:h", pair, 31, "oh no"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    const query = {
      texts: ["ferry tickets"],
      vectors: { model: "test/one", byText: [Float32Array.from([1, 0])] },
    };
    // Nothing embedded yet: the chunks' words rank, the better match first.
    expect(lineTexts(findEpisodes(store, "alice", query))[0]).toBe(
      "the ferry tickets are sold out",
    );
    // Embedded: the vector decides, though the other chunk has more words.
    embedAll(store, "nine");
    expect(lineTexts(findEpisodes(store, "alice", query))).toEqual([
      "the ferry leaves at nine",
      "noted",
    ]);
  });

  it("doesn't measure its floors against a chunk the turn shows whole", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "the ferry leaves at nine"),
      said("alice", "huddle:h", pair, 1, "noted"),
      said("bob", "huddle:h", pair, 30, "the ferry tickets are sold out"),
      said("alice", "huddle:h", pair, 31, "oh no"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    // The nearer chunk is in the tail: shown, so it can't set the bar.
    const { texts, through } = store.pendingChunks("test/one", 100);
    store.addChunkVectors(
      "test/one",
      texts.map(({ hash, text }) => ({
        hash,
        vector: Float32Array.from(
          text.includes("tickets") ? [1, 0] : [0.6, 0.8],
        ),
      })),
      through,
    );
    const shown = store.lastClosed("huddle:h")!.ids;
    expect(
      lineTexts(
        findEpisodes(store, "alice", {
          texts: ["ferry"],
          hidden: { ids: shown },
          vectors: { model: "test/one", byText: [Float32Array.from([1, 0])] },
          // The relative cut alone: two chunks make no curve.
          limits: { cosFloor: 0.3, relativeFloor: 0.9, zFloor: -10 },
        }),
      ),
    ).toEqual(["the ferry leaves at nine", "noted"]);
  });

  it("searches by the moment in its context as well as the stimulus alone", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "the ferry leaves at nine"),
      said("alice", "huddle:h", pair, 1, "noted"),
      said("bob", "huddle:h", pair, 30, "the bakery sells melon bread"),
      said("alice", "huddle:h", pair, 31, "yum"),
      said("bob", "huddle:h", pair, 60, "my cat is asleep"),
      said("alice", "huddle:h", pair, 61, "cute"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedAll(store, "nine");
    const away = Float32Array.from([0, 1]);
    const near = Float32Array.from([1, 0]);
    // The stimulus alone points nowhere useful; the moment in context does.
    expect(
      lineTexts(
        findEpisodes(store, "alice", {
          texts: ["is it still on?"],
          vectors: { model: "test/one", byText: [away] },
        }),
      ),
    ).not.toContain("the ferry leaves at nine");
    expect(
      lineTexts(
        findEpisodes(store, "alice", {
          texts: ["is it still on?"],
          vectors: { model: "test/one", byText: [away], extra: [near] },
        }),
      ),
    ).toContain("the ferry leaves at nine");
  });

  it("still finds by words a closed chunk not embedded yet", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:h", pair, 0, "the ferry leaves at nine"),
      said("alice", "huddle:h", pair, 1, "noted"),
    ]);
    store.closeQuiet(T0 + HOUR);
    embedAll(store, "nine");
    // Said later; the index hasn't embedded it yet.
    const late = said(
      "bob",
      "huddle:k",
      pair,
      200,
      "the kite festival is on sunday",
    );
    await store.register(late.id, late);
    store.closeQuiet(T0 + 5 * HOUR);
    expect(
      lineTexts(
        findEpisodes(store, "alice", {
          texts: ["kite festival"],
          vectors: { model: "test/one", byText: [Float32Array.from([1, 0])] },
        }),
      ),
    ).toContain("the kite festival is on sunday");
  });

  it("judges a chunk shown by the lines the reader took in", async () => {
    const pair = ["alice", "bob"];
    const all = ["alice", "bob", "carol"];
    // Carol heard half of it; the turn shows her half.
    const heard = [
      said("bob", "huddle:h", all, 0, "tickets for the ferry at nine"),
      said("alice", "huddle:h", all, 1, "nine it is"),
    ];
    const store = await storeOf([
      ...heard,
      said("bob", "huddle:h", pair, 2, "and the return at five"),
      said("alice", "huddle:h", pair, 3, "five, fine"),
      said("bob", "huddle:j", all, 40, "the bakery opens at seven"),
      said("alice", "huddle:j", all, 41, "noted"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedAll(store, "ferry");
    const found = findEpisodes(store, "carol", {
      texts: ["when do we leave"],
      hidden: { ids: heard.map((line) => line.id) },
      vectors: { model: "test/one", byText: [Float32Array.from([1, 0])] },
      limits: { zFloor: -10, relativeFloor: 0.9, cosFloor: 0 },
    });
    // The ferry chunk shows her nothing new, so it sets no bar.
    expect(lineTexts(found)).toEqual(["the bakery opens at seven", "noted"]);
  });

  it("keeps keyword search for each concern that has no vector", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      said("bob", "huddle:l", pair, 0, "the lamp needs repair"),
      said("bob", "huddle:a", pair, 30, "we should buy apples"),
    ]);
    store.closeQuiet(T0 + HOUR);
    const { texts, through } = store.pendingChunks("test/one", 10);
    store.addChunkVectors(
      "test/one",
      texts.map(({ hash, text }) => ({
        hash,
        vector: Float32Array.from(text.includes("lamp") ? [1, 0] : [0, 1]),
      })),
      through,
    );
    const found = lineTexts(
      findEpisodes(store, "alice", {
        texts: ["repair lamp", "buy apples"],
        vectors: {
          model: "test/one",
          byText: [Float32Array.from([1, 0]), undefined],
        },
        limits: { zFloor: 0.5 },
      }),
    );
    expect(found).toContain("the lamp needs repair");
    expect(found).toContain("we should buy apples");
  });
});

describe("episode links (§5)", () => {
  const HOUR = 60 * MINUTE;
  const MODEL = "test/one";
  /** Gives every closed chunk the vector `vectorOf` reads from its text. */
  const embedBy = (
    store: MessageStore,
    vectorOf: (text: string) => readonly number[],
  ): void => {
    const { texts, through } = store.pendingChunks(MODEL, 1000);
    store.addChunkVectors(
      MODEL,
      texts.map(({ hash, text }) => ({
        hash,
        vector: Float32Array.from(vectorOf(text)),
      })),
      through,
    );
  };
  const lineTexts = (episodes: ReturnType<typeof findEpisodes>) =>
    episodes.flatMap((episode) => episode.lines.map((line) => line.text));
  /** Chats of filler, each its own chunk, so the reader has a curve. */
  const filler = (audience: readonly string[], count: number, from = 0) =>
    Array.from({ length: count }, (_, i) =>
      said(
        audience[0],
        `huddle:filler-${from + i}`,
        audience,
        -10 * HOUR + (from + i) * 20,
        `the vending machine ate coin number ${from + i}`,
      ),
    );
  const lighthouse = {
    id: "cape_ise",
    names: ["Cape Ise Lighthouse", "the old lighthouse", "Cape Ise"],
  };
  // Words only: what links do, apart from vectors near the stimulus.
  const asked = (pages: readonly PageLink[] = [lighthouse]) => ({
    texts: ["the old lighthouse door won't open"],
    pages,
    units: { chunkVectors: false, lines: false },
  });

  it("follows a page the moment names to the chunks that call it otherwise", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      ...filler(pair, 4),
      said(
        "bob",
        "direct:ab",
        pair,
        0,
        "at Cape Ise the latch sticks in winter",
      ),
      said("alice", "direct:ab", pair, 1, "lift it while you push, got it"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    expect(findEpisodes(store, "alice", { ...asked(), pages: [] })).toEqual([]);
    expect(lineTexts(findEpisodes(store, "alice", asked()))).toEqual([
      "at Cape Ise the latch sticks in winter",
      "lift it while you push, got it",
    ]);
    // The page's own reading of a name decides: the index only finds it.
    expect(
      findEpisodes(
        store,
        "alice",
        asked([{ ...lighthouse, mentions: () => false }]),
      ),
    ).toEqual([]);
  });

  it("links by vector a chunk that stands out for the page among all they heard", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      ...filler(pair, 5),
      said("bob", "direct:ab", pair, 0, "grandad counted two hundred steps"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, (text) => (text.includes("steps") ? [1, 0] : [0, 1]));
    const page = { ...lighthouse, vectors: [Float32Array.from([1, 0.1])] };
    // The stimulus has no vector of its own here: only the page's.
    const query = {
      ...asked([page]),
      vectors: { model: MODEL, byText: [undefined] },
    };
    expect(lineTexts(findEpisodes(store, "alice", query))).toEqual([
      "grandad counted two hundred steps",
    ]);
    expect(
      findEpisodes(store, "alice", {
        ...query,
        units: { ...query.units, cosineLinks: false },
      }),
    ).toEqual([]);
  });

  it("ranks the chunks that name a page before those near it by vector", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      ...filler(pair, 8),
      said("bob", "direct:ab", pair, -300, "the Cape Ise keeper retired"),
      said("bob", "huddle:a", pair, -200, "two hundred steps up the tower"),
      said("bob", "huddle:b", pair, -100, "the lamp turns every ten seconds"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    // The two tower chunks stand out for the page and for the query; the one
    // that names it, for neither.
    embedBy(store, (text) =>
      /steps|lamp/.test(text)
        ? [1, 0]
        : text.includes("keeper")
          ? [0.3, 1]
          : [0, 1],
    );
    const query = {
      texts: ["the old lighthouse door"],
      pages: [{ ...lighthouse, vectors: [Float32Array.from([1, 0])] }],
      vectors: { model: MODEL, byText: [Float32Array.from([1, 0])] },
      units: { lines: false, chunkWords: false, chunkVectors: false },
    };
    const found = (extra: object = {}) =>
      lineTexts(findEpisodes(store, "alice", { ...query, ...extra }));
    expect(found()).toContain("the Cape Ise keeper retired");
    expect(found({ limits: { namesFirst: false } })).not.toContain(
      "the Cape Ise keeper retired",
    );
  });

  it("ranks a chunk by name only for a name in the lines they read", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      ...filler(pair, 8),
      said("bob", "direct:ab", pair, -300, "the Cape Ise keeper retired"),
      // Near the page by vector, and named, but in a line Alice hasn't read.
      said("bob", "huddle:b", pair, -100, "two hundred steps up"),
      said("bob", "huddle:b", pair, -99, "at Cape Ise, that is", ["alice"]),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, (text) =>
      text.includes("steps")
        ? [1, 0]
        : text.includes("keeper")
          ? [0.3, 1]
          : [0, 1],
    );
    const found = lineTexts(
      findEpisodes(store, "alice", {
        texts: ["the old lighthouse door"],
        pages: [
          {
            ...lighthouse,
            mentions: (text: string) => text.includes("Cape Ise"),
            vectors: [Float32Array.from([1, 0])],
          },
        ],
        vectors: { model: MODEL, byText: [Float32Array.from([1, 0])] },
        units: { lines: false, chunkWords: false, chunkVectors: false },
        limits: { linksPerPage: 1 },
      }),
    );
    expect(found).toEqual(["the Cape Ise keeper retired"]);
  });

  it("finds the conversation a note came from: that day, with who told it", async () => {
    const trio = ["alice", "bob", "carol"];
    const store = await storeOf([
      ...filler(trio, 6),
      // The day before: Bob on another subject.
      said(
        "bob",
        "direct:ab",
        ["alice", "bob"],
        -30 * 60,
        "my bike needs oil",
      ),
      // That day: Bob lends it; Carol, nearer the note by vector, says
      // something else.
      said(
        "bob",
        "direct:ab",
        ["alice", "bob"],
        -3 * 60,
        "take my bike, the code is 7391",
      ),
      said(
        "carol",
        "direct:ac",
        ["alice", "carol"],
        -2 * 60,
        "lent and borrowed, the usual",
      ),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, (text) =>
      text.includes("lent")
        ? [1, 0]
        : text.includes("bike")
          ? [0.8, 0.6]
          : [0, 1],
    );
    const day = Date.parse("2026-11-20T00:00:00Z");
    const note = (speakers?: string[]) => ({
      id: "bob#0",
      names: [],
      words: "Bob lent me his bike.",
      vectors: [Float32Array.from([1, 0])],
      source: {
        from: day,
        to: day + 24 * HOUR,
        ...(speakers ? { speakers } : {}),
      },
    });
    const query = (speakers?: string[]) => ({
      texts: ["can you move the thing he lent you"],
      pages: [note(speakers)],
      vectors: { model: MODEL, byText: [undefined] },
      units: { lines: false, chunkWords: false, chunkVectors: false },
    });
    expect(lineTexts(findEpisodes(store, "alice", query(["bob"])))).toEqual([
      "take my bike, the code is 7391",
    ]);
    // Without who told it, the nearest that day.
    expect(lineTexts(findEpisodes(store, "alice", query()))).toEqual([
      "lent and borrowed, the usual",
    ]);
    // Never one the reader didn't take in.
    expect(findEpisodes(store, "carol", query(["bob"]))).toEqual([]);
  });

  it("links nothing for a page in too much of what they heard", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf(
      Array.from({ length: 6 }, (_, i) =>
        said(
          "bob",
          `huddle:lunch-${i}`,
          pair,
          -10 * HOUR + i * 30,
          `lunch at the cafeteria, day ${i}`,
        ),
      ),
    );
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, () => [0, 1]);
    const query = {
      texts: ["meet me at the cafeteria"],
      // A vector that stands out for none of them: names alone link.
      pages: [
        {
          id: "cafeteria",
          names: ["the cafeteria"],
          vectors: [Float32Array.from([1, 0])],
        },
      ],
      vectors: { model: MODEL, byText: [undefined] },
      units: { chunkVectors: false, lines: false, chunkWords: false },
    };
    // Six of the six chunks they heard: a hub.
    expect(findEpisodes(store, "alice", query)).toEqual([]);
    // Six of the forty they heard, embedded or not: no hub.
    const busier = await storeOf([
      ...filler(pair, 34),
      ...Array.from({ length: 6 }, (_, i) =>
        said(
          "bob",
          `huddle:lunch-b${i}`,
          pair,
          -9 * HOUR + i * 30,
          `lunch at the cafeteria, day ${i}`,
        ),
      ),
    ]);
    busier.closeQuiet(T0 + 2 * HOUR);
    expect(findEpisodes(busier, "alice", query)).toHaveLength(2);
    expect(
      findEpisodes(store, "alice", { ...query, limits: { hubShare: 1 } }),
    ).toHaveLength(2);
  });

  it("never links a chunk the reader didn't take in, by name or by vector", async () => {
    const pair = ["alice", "bob"];
    const store = await storeOf([
      ...filler(["alice", "bob", "carol"], 5),
      // Not Carol's chat at all.
      said("bob", "direct:ab", pair, -300, "Cape Ise steps: two hundred"),
      // Carol walked up for the last line only: under half.
      said("bob", "huddle:pier", pair, -200, "Cape Ise has a sticky door"),
      said("alice", "huddle:pier", pair, -199, "lift and push"),
      said(
        "bob",
        "huddle:pier",
        ["alice", "bob", "carol"],
        -198,
        "Cape Ise at dawn is the best",
      ),
      // Carol's, but unread.
      said("bob", "direct:bc", ["bob", "carol"], -100, "Cape Ise tonight?", [
        "carol",
      ]),
      // Carol's, but older than the window.
      said(
        "bob",
        "direct:bc2",
        ["bob", "carol"],
        -80 * 60,
        "Cape Ise last week was cold",
      ),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, (text) => (text.includes("Cape Ise") ? [1, 0] : [0, 1]));
    const page = { ...lighthouse, vectors: [Float32Array.from([1, 0])] };
    const query = {
      ...asked([page]),
      recency: { now: T0, since: T0 - 72 * HOUR, halfLifeMs: 24 * HOUR },
      limits: { hubShare: 1 },
    };
    expect(lineTexts(findEpisodes(store, "carol", query))).toEqual([]);
    // Alice heard them all: they link for her.
    expect(lineTexts(findEpisodes(store, "alice", query))).toEqual(
      expect.arrayContaining(["Cape Ise steps: two hundred", "lift and push"]),
    );
  });

  /** A line long enough that two fill a chunk (`EPISODE_TOKENS`). */
  const long = (text: string): string =>
    `${text} ${"and so on ".repeat(60)}`.trim();

  it("brings a chunk's neighbour in the same conversation when it stands out too", async () => {
    const trio = ["alice", "bob", "dana"];
    const store = await storeOf([
      ...filler(trio, 40),
      said("bob", "huddle:kiln", trio, -30, long("careful with the kiln")),
      said("dana", "huddle:kiln", trio, -29, long("what if it rattles")),
      said("bob", "huddle:kiln", trio, -28, long("flip the red switch first")),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    // The cap cut the conversation in two, sharing a line.
    const second = store.lastClosed("huddle:kiln")!;
    const first = store.chunkBefore(second)!;
    expect(first.closed).toBe("size");
    expect(store.chunkAfter(first)?.n).toBe(second.n);
    embedBy(store, (text) =>
      text.includes("kiln")
        ? [1, 0]
        : text.includes("switch")
          ? [0.8, 0.6]
          : [0, 1],
    );
    const query = {
      texts: ["the kiln is rattling"],
      vectors: { model: MODEL, byText: [Float32Array.from([1, 0])] },
      limits: { maxEpisodes: 1 },
      units: { lines: false, chunkWords: false },
    };
    const found = (extra: object = {}) =>
      lineTexts(findEpisodes(store, "alice", { ...query, ...extra })).join(" ");
    expect(found()).toContain("careful with the kiln");
    expect(found()).toContain("flip the red switch first");
    expect(
      found({ units: { ...query.units, neighbours: false } }),
    ).not.toContain("flip the red switch first");
    // Not one that doesn't stand out enough for the query.
    expect(
      found({ limits: { ...query.limits, neighbourSpreads: 10 } }),
    ).not.toContain("flip the red switch first");
  });

  it("brings no neighbour across a silence or one the reader didn't take in", async () => {
    const trio = ["alice", "bob", "dana"];
    const late = ["alice", "bob", "dana", "erin"];
    const store = await storeOf([
      ...filler(late, 40),
      said("bob", "huddle:kiln", trio, -120, long("careful with the kiln")),
      said("dana", "huddle:kiln", trio, -119, long("what if it rattles")),
      said("bob", "huddle:kiln", trio, -118, long("flip the red switch first")),
      // Erin walks up for this line: of the chunk before it she heard none.
      said("dana", "huddle:kiln", late, -117, long("red switch then vent")),
      // A silence: what follows is another conversation.
      said("bob", "huddle:kiln", late, -60, "the kiln is cool now"),
    ]);
    store.closeQuiet(T0 + 2 * HOUR);
    embedBy(store, (text) =>
      text.includes("vent")
        ? [1, 0]
        : /kiln|rattles/.test(text)
          ? [0.8, 0.6]
          : [0, 1],
    );
    const query = {
      texts: ["the kiln"],
      vectors: { model: MODEL, byText: [Float32Array.from([1, 0])] },
      limits: { maxEpisodes: 1 },
      units: { lines: false, chunkWords: false },
    };
    const found = (who: string) =>
      lineTexts(findEpisodes(store, who, query)).join(" ");
    // Alice heard the chunk before her hit: it comes with it.
    expect(found("alice")).toContain("what if it rattles");
    // Erin heard none of it: it never does.
    expect(found("erin")).toContain("red switch then vent");
    expect(found("erin")).not.toContain("rattles");
    // Nor, for either, what came after the silence.
    expect(found("alice")).not.toContain("cool now");
    expect(found("erin")).not.toContain("cool now");
  });
});
