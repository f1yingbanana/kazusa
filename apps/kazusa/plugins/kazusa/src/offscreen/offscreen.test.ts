import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  MessageDelivery,
  MessagingEvent,
} from "../messaging/messaging.ts";
import { bundledSkillText } from "../skill-text.ts";
import { followTalks, type OffscreenDeps, tellTalk } from "./offscreen.ts";

const CHAT = "huddle:kitchen";
const START = Date.UTC(2026, 11, 8, 3, 15);
const NOTE = "Juri washed the rice, and Fuuka promised to teach them dashi.";

const line = (
  sequence: number,
  sender: string,
  text: string,
  audience = ["juri", "fuuka"],
): MessageDelivery => ({
  id: `m${sequence}`,
  sequence,
  sender,
  senderName: sender === "juri" ? "Juri" : "Fuuka",
  chatId: CHAT,
  audience,
  params: { sessionKey: "x", text, requestId: `r${sequence}` },
  timestamp: START,
  copies: [],
});

function talk(
  lines: readonly MessageDelivery[],
  more: Partial<OffscreenDeps> = {},
) {
  const ask = vi.fn<OffscreenDeps["ask"]>(async () => NOTE);
  const post = vi.fn<OffscreenDeps["post"]>(async () => "note");
  const heard = vi.fn<OffscreenDeps["heard"]>(async () => undefined);
  const deps: OffscreenDeps = {
    messages: {
      page: () => ({
        messages: lines.map((value) => ({ value, createdAt: 0 })),
        hasMore: false,
      }),
    },
    text: bundledSkillText(),
    inTalk: async () => ["fuuka", "juri"],
    isMinor: async () => true,
    about: async (id) => `### ${id}`,
    placeOf: async () => "Dining Hall Kitchen",
    ask,
    movedOn: async () => false,
    post,
    heard,
    ...more,
  };
  return { ask, post, heard, tell: () => tellTalk(deps, CHAT) };
}

describe("a talk between minor characters", () => {
  const opened = [line(1, "juri", "Good morning! What can I do first?")];

  it("is told once for everyone in it, from how it began", async () => {
    const { ask, post, tell } = talk(opened);
    expect(await tell()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const [prompt] = ask.mock.calls[0];
    expect(prompt).toContain("### fuuka\n\n### juri");
    expect(prompt).toContain("Dining Hall Kitchen");
    expect(prompt).toContain("Juri: Good morning! What can I do first?");
    expect(prompt).not.toMatch(/\{\w+\}/u);
    expect(post.mock.calls).toEqual([
      [
        {
          sender: "juri",
          senderName: "Juri",
          sessionKey: `agent:juri:chat:${CHAT}`,
          text: NOTE,
          requestId: "told:m1",
        },
      ],
    ]);
  });

  it("is taken in by everyone in it, with the lines before", async () => {
    const { heard, tell } = talk([
      line(1, "juri", "Anyone?", ["juri"]),
      line(2, "juri", "Good morning!"),
    ]);
    await tell();
    expect(heard.mock.calls).toEqual([
      ["fuuka", `agent:fuuka:chat:${CHAT}`, ["m2", "note"]],
    ]);
  });

  it("is one line, whatever the model makes of it", async () => {
    const { post, tell } = talk(opened, {
      ask: async () => "*They cooked.*\n\nIt went *well*.\n",
    });
    await tell();
    expect(post.mock.calls[0][0].text).toBe("They cooked. It went well.");
  });

  it.each<[string, readonly MessageDelivery[], Partial<OffscreenDeps>]>([
    [
      "someone who isn't minor is there",
      opened,
      { isMinor: async (id) => id !== "fuuka" },
    ],
    [
      "a visitor is there",
      opened,
      { inTalk: async () => ["fuuka", "guest:discord-1", "juri"] },
    ],
    ["the other one left", opened, { inTalk: async () => [] }],
    ["nobody said anything", [], {}],
  ])("is not told when %s", async (_when, lines, more) => {
    const { ask, post, tell } = talk(lines, more);
    expect(await tell()).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each<[string, () => Partial<OffscreenDeps>]>([
    ["it went on", () => ({ movedOn: async () => true })],
    [
      "someone joined",
      () => {
        const there = [
          ["fuuka", "juri"],
          ["akari", "fuuka", "juri"],
        ];
        return { inTalk: async () => there.shift() ?? [] };
      },
    ],
    [
      "someone who isn't minor came",
      () => {
        const minor = [true, true, false];
        return { isMinor: async () => minor.shift() ?? false };
      },
    ],
    ["the model said nothing", () => ({ ask: async () => " \n" })],
  ])("goes untold when meanwhile %s", async (_what, more) => {
    const { post, tell } = talk(opened, more());
    expect(await tell()).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("is said by whoever spoke last and is still there", async () => {
    const { post, tell } = talk(
      [...opened, line(2, "fuuka", "The rice, please.")],
      { inTalk: async () => ["akari", "juri"] },
    );
    expect(await tell()).toBe(true);
    expect(post.mock.calls[0][0].sender).toBe("juri");
  });
});

describe("following talks", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Hears what is said, in a talk of its own. */
  function follow(answers: readonly "wait"[] = []) {
    vi.useFakeTimers();
    let hear: (event: MessagingEvent) => void = () => {};
    const left = [...answers];
    const settled = vi.fn<
      (chatId: string, said: string) => Promise<"wait" | undefined>
    >(async () => left.shift());
    followTalks(
      {
        onEvent: (listener) => {
          hear = listener;
          return () => {};
        },
      },
      settled,
    );
    const say = (id: string, more: Partial<MessageDelivery> = {}) =>
      hear({
        type: "message",
        delivery: { ...line(1, "juri", "Hi!"), id, ...more },
      });
    return { settled, say };
  }

  it("waits until nobody has spoken for a while", async () => {
    const { settled, say } = follow();
    say("a");
    await vi.advanceTimersByTimeAsync(15_000);
    say("b");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(settled.mock.calls).toEqual([[CHAT, "b"]]);

    // The note itself, and a text.
    say("note", { params: { text: NOTE, type: "action", requestId: "r" } });
    say("text", { chatId: "direct:juri:fuuka" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("waits on while someone is still speaking", async () => {
    const { settled, say } = follow(["wait"]);
    say("a");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled.mock.calls).toEqual([
      [CHAT, "a"],
      [CHAT, "a"],
    ]);
  });

  it("leaves a talk a player speaks in alone", async () => {
    const { settled, say } = follow();
    say("a");
    say("b", { byPlayer: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).not.toHaveBeenCalled();
  });
});
