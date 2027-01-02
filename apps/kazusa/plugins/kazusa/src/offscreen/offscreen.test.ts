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
  const post = vi.fn<OffscreenDeps["post"]>(async () => undefined);
  const deps: OffscreenDeps = {
    messages: {
      page: () => ({
        messages: lines.map((value) => ({ value, createdAt: 0 })),
        hasMore: false,
      }),
    },
    text: bundledSkillText(),
    addressOf: async (id) => `agent:${id}:chat:${CHAT}`,
    isMinor: async () => true,
    about: async (id) => `### ${id}`,
    placeOf: async () => "Dining Hall Kitchen",
    ask,
    movedOn: () => false,
    post,
    ...more,
  };
  return { ask, post, tell: () => tellTalk(deps, CHAT) };
}

describe("a talk between minor characters", () => {
  const opened = [line(1, "juri", "Good morning! What can I do first?")];

  it("is told once for everyone in it, from how it began", async () => {
    const { ask, post, tell } = talk(opened);
    expect(await tell()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const [prompt] = ask.mock.calls[0];
    expect(prompt).toContain("### juri\n\n### fuuka");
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
      [line(1, "juri", "Hi!", ["juri", "fuuka", "guest:discord-1"])],
      {},
    ],
    [
      "the other one left",
      opened,
      {
        addressOf: async (id) =>
          id === "juri" ? `agent:juri:chat:${CHAT}` : undefined,
      },
    ],
    ["nobody said anything", [], {}],
  ])("is not told when %s", async (_when, lines, more) => {
    const { ask, post, tell } = talk(lines, more);
    expect(await tell()).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each<[string, () => Partial<OffscreenDeps>]>([
    ["it went on", () => ({ movedOn: () => true })],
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
    const lines = [
      ...opened,
      line(2, "fuuka", "The rice, please.", ["juri", "fuuka", "akari"]),
    ];
    const { post, tell } = talk(lines, {
      addressOf: async (id) =>
        id === "fuuka" ? undefined : `agent:${id}:chat:${CHAT}`,
    });
    expect(await tell()).toBe(true);
    expect(post.mock.calls[0][0].sender).toBe("juri");
  });
});

describe("following talks", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits until nobody has spoken for a while", () => {
    vi.useFakeTimers();
    let hear: (event: MessagingEvent) => void = () => {};
    const settled = vi.fn<(chatId: string) => void>();
    followTalks(
      {
        onEvent: (listener) => {
          hear = listener;
          return () => {};
        },
      },
      settled,
    );
    const say = (more: Partial<MessageDelivery> = {}) =>
      hear({
        type: "message",
        delivery: { ...line(1, "juri", "Hi!"), ...more },
      });
    say();
    vi.advanceTimersByTime(15_000);
    say();
    vi.advanceTimersByTime(15_000);
    expect(settled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5_000);
    expect(settled.mock.calls).toEqual([[CHAT]]);

    // The note itself, a text, and a person playing someone.
    say({ params: { text: NOTE, type: "action", requestId: "r" } });
    say({ chatId: "direct:juri:fuuka" });
    say({ byPlayer: true });
    vi.advanceTimersByTime(60_000);
    expect(settled).toHaveBeenCalledTimes(1);
  });
});
