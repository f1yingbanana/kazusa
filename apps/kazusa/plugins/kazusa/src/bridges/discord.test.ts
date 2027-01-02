import type { PluginCommandRuntime } from "openclaw/plugin-sdk/plugin-command-runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Fake {
  catalog: { name: string; options?: unknown[] }[];
  interaction: (data: unknown) => void;
  /** Sends the bot any other event Discord sends. */
  dispatch: (event: string, data: unknown) => void;
  /** The linked channel, as Discord answers for it. */
  channel: Record<string, unknown>;
  replies: { kind: string; content?: string; allowed_mentions?: unknown }[];
  /** How the fake gateway behaves on `connect()`. */
  connect: "ready" | "refused";
  executed: { id: string; username: string }[];
  executeFailures: number;
  webhooks: { id: string; token: string; application_id: string }[];
  made: number;
  /** Ends the fake connection with a close code. */
  close: (code: number) => void;
}

/** How the fake gateway behaves, and what the fake API did. */
const fake = vi.hoisted((): Fake => ({
  catalog: [],
  interaction: () => {},
  dispatch: () => {},
  channel: {},
  replies: [],
  connect: "ready",
  executed: [],
  executeFailures: 0,
  webhooks: [],
  made: 0,
  close: () => {},
}));

vi.mock("@discordjs/ws", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@discordjs/ws")>();
  const { EventEmitter } = await import("node:events");
  const { WebSocketShardEvents } = actual;
  class FakeManager extends EventEmitter {
    constructor() {
      super();
      fake.close = (code: number) =>
        this.emit(WebSocketShardEvents.Closed, code, 0);
    }
    async connect(): Promise<void> {
      if (fake.connect === "ready") {
        queueMicrotask(() => this.emit(WebSocketShardEvents.Ready, {}, 0));
        return;
      }
      // As @discordjs/ws does on 4014: closed, then error, then a rejection.
      this.emit(WebSocketShardEvents.Closed, 4014, 0);
      this.emit(
        WebSocketShardEvents.Error,
        new Error("Used disallowed intents"),
        0,
      );
      throw new Error("Used disallowed intents");
    }
    async destroy(): Promise<void> {}
  }
  return { ...actual, WebSocketManager: FakeManager };
});

vi.mock("@discordjs/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@discordjs/core")>();
  const { EventEmitter } = await import("node:events");
  class FakeClient extends EventEmitter {
    constructor() {
      super();
      fake.interaction = (data) =>
        this.emit(actual.GatewayDispatchEvents.InteractionCreate, { data });
      fake.dispatch = (event, data) => this.emit(event, { data });
    }
    api = {
      users: {
        getCurrent: async () => ({ username: "office", global_name: null }),
      },
      applications: { getCurrent: async () => ({ id: "app" }) },
      guilds: { get: async () => ({ name: "MomoChat" }) },
      applicationCommands: {
        bulkOverwriteGlobalCommands: async (
          _id: string,
          catalog: Fake["catalog"],
        ) => {
          fake.catalog = catalog;
          return [];
        },
      },
      interactions: {
        defer: async () => {
          fake.replies.push({ kind: "defer" });
        },
        editReply: async (
          _id: string,
          _token: string,
          body: { content: string; allowed_mentions?: unknown },
        ) => {
          fake.replies.push({ kind: "edit", ...body });
        },
        followUp: async (
          _id: string,
          _token: string,
          body: { content: string; allowed_mentions?: unknown },
        ) => {
          fake.replies.push({ kind: "followUp", ...body });
        },
      },
      channels: {
        get: async () => fake.channel,
        // Slow enough that a second lookup can overlap the first.
        getWebhooks: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return fake.webhooks;
        },
        createWebhook: async () => {
          fake.made += 1;
          const hook = {
            id: `hook${fake.made}`,
            token: "t",
            application_id: "app",
          };
          fake.webhooks = [hook];
          return hook;
        },
      },
      webhooks: {
        execute: async (
          id: string,
          _token: string,
          body: { username: string },
        ) => {
          if (fake.executeFailures > 0) {
            fake.executeFailures -= 1;
            // A webhook deleted in Discord.
            fake.webhooks = [];
            throw Object.assign(new Error("Unknown Webhook"), { status: 404 });
          }
          fake.executed.push({ id, username: body.username });
        },
      },
    };
  }
  return { ...actual, Client: FakeClient };
});

const { discordTransport, LINK_CODE, readable, webhookName, withMentions } =
  await import("./discord.ts");

const handlers = {
  line: () => {},
  link: async () => "",
  lost: () => {},
};

beforeEach(() => {
  fake.catalog = [];
  fake.replies = [];
  fake.connect = "ready";
  fake.executed = [];
  fake.executeFailures = 0;
  fake.webhooks = [];
  fake.made = 0;
  fake.channel = { id: "111", type: 0, name: "office", guild_id: "g" };
});

describe("discordTransport", () => {
  it("says Discord refused the intent, and leaves no rejection unheard", async () => {
    fake.connect = "refused";
    const unheard = vi.fn();
    process.on("unhandledRejection", unheard);
    try {
      await expect(discordTransport("token").start(handlers)).rejects.toThrow(
        "Message Content intent",
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unheard).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unheard);
    }
  });

  it("connects, and makes a webhook again when Discord deleted it", async () => {
    const discord = discordTransport("token");
    expect(await discord.start(handlers)).toEqual({ name: "office" });
    await discord.post("111", { name: "Hina", text: "Hello" });
    fake.executeFailures = 1;
    await discord.post("111", { name: "Hina", text: "Again" });
    expect(fake.made).toBe(2);
    expect(fake.executed.map(({ id }) => id)).toEqual(["hook1", "hook2"]);
  });
});

describe("discordTransport, later", () => {
  it("says so when Discord ends a working connection for good", async () => {
    const lost = vi.fn();
    await discordTransport("token").start({ ...handlers, lost });
    fake.close(4014);
    expect(lost).toHaveBeenCalledWith(
      expect.stringContaining("Message Content intent"),
    );
    // An ordinary close (Discord asking to reconnect) isn't the end.
    fake.close(4000);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("makes one webhook when a check and a post look at once", async () => {
    const discord = discordTransport("token");
    await discord.start(handlers);
    await Promise.all([
      discord.post("111", { name: "Hina", text: "Hello" }),
      discord.check("111"),
    ]);
    expect(fake.made).toBe(1);
    expect(await discord.check("111")).toEqual({
      name: "office",
      server: "MomoChat",
      ageRestricted: false,
    });
    expect(fake.made).toBe(1);
  });

  it("says of each line whether its channel is age-restricted, as Discord last said", async () => {
    const heard: (boolean | undefined)[] = [];
    const discord = discordTransport("token");
    await discord.start({
      ...handlers,
      line: (line) => heard.push(line.ageRestricted),
    });
    const write = () =>
      fake.dispatch("MESSAGE_CREATE", {
        id: "1",
        channel_id: "111",
        guild_id: "g",
        content: "Hello",
        author: { id: "42", username: "fan" },
        mentions: [],
        attachments: [],
      });
    const office = { ...fake.channel };
    write();
    fake.dispatch("GUILD_CREATE", { channels: [{ ...office, nsfw: true }] });
    fake.dispatch("GUILD_CREATE", { id: "g", unavailable: true });
    write();
    // Discord leaves the field out as often as it says false.
    fake.dispatch("CHANNEL_UPDATE", office);
    write();
    fake.channel = { ...office, nsfw: true };
    expect(await discord.check("111")).toMatchObject({ ageRestricted: true });
    write();
    expect(heard).toEqual([false, true, false, true]);
  });
});

describe("webhookName", () => {
  it("is a name Discord takes", () => {
    expect(webhookName("Hina")).toBe("Hina");
    expect(webhookName("Discord Clyde")).not.toMatch(/discord|clyde/i);
    expect(webhookName("Discord Clyde").replaceAll("‍", "")).toBe(
      "Discord Clyde",
    );
    expect(Array.from(webhookName("x".repeat(100)))).toHaveLength(80);
    expect(webhookName("   ")).toBe("Someone");
  });
});

describe("withMentions", () => {
  it("mentions whoever a line names with @, longest names first, and no one else", () => {
    const names = new Map([
      ["🍂かつ🍁", "111"],
      ["kas", "222"],
      ["kasumi", "333"],
    ]);
    expect(
      withMentions(
        "@🍂かつ🍁 I'll call you! @Kasumi, @kas. me@kas.com @nobody",
        names,
      ),
    ).toEqual({
      text: "<@111> I'll call you! <@333>, <@222>. me@kas.com @nobody",
      users: ["111", "333", "222"],
    });
  });

  it("pings inside Japanese text, never a shared name, a link or code", () => {
    const names = new Map([
      ["かつ", "111"],
      ["alex", ""],
      ["kas", "222"],
    ]);
    expect(
      withMentions(
        "ねえ@かつさん! @alex `@kas` https://x.com/@kas <@9> @kas",
        names,
      ),
    ).toEqual({
      text: "ねえ<@111>さん! @alex `@kas` https://x.com/@kas <@9> <@222>",
      users: ["111", "222"],
    });
  });
});

describe("withMentions edges", () => {
  it("matches once, the longest name first, and keeps a name that pings nobody whole", () => {
    const names = new Map([
      ["ann marie", ""],
      ["ann", "111"],
      ["alexander the great", "123456789012345678"],
      ["123456789012345678", "999"],
    ]);
    expect(
      withMentions(
        "@Ann Marie and @Ann; @Alexander the Great\n```\nconst a = `@Ann`;\n```",
        names,
      ),
    ).toEqual({
      text: "@Ann Marie and <@111>; <@123456789012345678>\n```\nconst a = `@Ann`;\n```",
      users: ["111", "123456789012345678"],
    });
  });

  it("stays within what Discord takes, never splitting a mention", () => {
    const names = new Map([["ann", "123456789012345678"]]);
    const { text, users } = withMentions(`${"a".repeat(1990)} @Ann`, names);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).not.toContain("<@1234");
    expect(users).toEqual([]);
  });
});

describe("readable", () => {
  it("names mentions instead of numbering them", () => {
    expect(
      readable({
        content: "hi <@1> and <@!2>",
        mentions: [
          { id: "1", username: "a", global_name: "Ann" },
          {
            id: "2",
            username: "b",
            global_name: null,
            member: { nick: "Bee" },
          },
        ] as Parameters<typeof readable>[0]["mentions"],
      }),
    ).toBe("hi @Ann and @Bee");
    // A name that looks like a replacement pattern is kept as written.
    expect(
      readable({
        content: "hi <@1>",
        mentions: [{ id: "1", username: "a", global_name: "$&" }] as Parameters<
          typeof readable
        >[0]["mentions"],
      }),
    ).toBe("hi @$&");
  });
});

describe("readable replies", () => {
  type Data = Parameters<typeof readable>[0];
  it("puts whom a reply answers up front as an @ tag", () => {
    // A character's post: the webhook's name, without webhookName's joiners.
    expect(
      readable({
        content: "same here",
        mentions: [],
        referenced_message: {
          webhook_id: "9",
          author: { id: "9", username: "Kazu\u200dsa", global_name: null },
        },
      } as unknown as Data),
    ).toBe("@Kazusa same here");
    // A person's: their nickname when the reply pings them.
    expect(
      readable({
        content: "ok",
        mentions: [
          {
            id: "1",
            username: "a",
            global_name: "Ann",
            member: { nick: "Annie" },
          },
        ],
        referenced_message: {
          author: { id: "1", username: "a", global_name: "Ann" },
        },
      } as unknown as Data),
    ).toBe("@Annie ok");
    // Already tagged at the start: left as is.
    expect(
      readable({
        content: "<@1> ok",
        mentions: [{ id: "1", username: "a", global_name: "Ann" }],
        referenced_message: {
          author: { id: "1", username: "a", global_name: "Ann" },
        },
      } as unknown as Data),
    ).toBe("@Ann ok");
    // A longer name that only starts like the tag is not the tag.
    expect(
      readable({
        content: "@Annie ok",
        mentions: [],
        referenced_message: {
          author: { id: "1", username: "a", global_name: "Ann" },
        },
      } as unknown as Data),
    ).toBe("@Ann @Annie ok");
    // A reply that is only a picture stays empty, so it isn't a line.
    expect(
      readable({
        content: "",
        mentions: [],
        referenced_message: {
          webhook_id: "9",
          author: { id: "9", username: "Kazusa", global_name: null },
        },
      } as unknown as Data),
    ).toBe("");
  });
});

describe("LINK_CODE", () => {
  it("takes a code alone in a message, and nothing else", () => {
    expect(LINK_CODE.exec("  AB12CD ")?.[1]).toBe("AB12CD");
    expect(LINK_CODE.exec("link AB12CD")).toBeNull();
    expect(LINK_CODE.exec("AB12CDE")).toBeNull();
  });
});

// Stub the native opaque dispatch token at the SDK boundary, not a second registry.
function commandRuntime(
  execute: (args: string, context: unknown) => Promise<{ text: string }>,
): PluginCommandRuntime {
  return {
    listNativeCandidates: () => [
      {
        name: "agenda",
        description: "Read the agenda",
        acceptsArgs: true,
        requireAuth: false,
        prepareDispatch: (args: string) => ({
          kind: "plugin",
          execute: (context: unknown) => execute(args, context),
        }),
      },
      { name: "private", description: "Protected", requireAuth: true },
      { name: "link", description: "Cannot replace link", requireAuth: false },
    ],
  } as unknown as PluginCommandRuntime;
}

function invokeAgenda(): void {
  fake.interaction({
    type: 2,
    id: "interaction",
    token: "reply-token",
    channel_id: "channel",
    user: { id: "reader", username: "Reader" },
    data: {
      name: "agenda",
      options: [{ name: "args", type: 3, value: "tomorrow" }],
    },
  });
}

describe("native plugin commands", () => {
  it("publishes public commands, preserves link, and retires removed commands on reconnect", async () => {
    const transport = discordTransport("token", undefined, {
      commands: commandRuntime(vi.fn(async () => ({ text: "ok" }))),
      config: () => ({}),
    });
    await transport.start(handlers);
    expect(fake.catalog.map((command) => command.name)).toEqual([
      "link",
      "agenda",
    ]);
    expect(fake.catalog[1]?.options).toEqual([
      {
        name: "args",
        type: 3,
        description: "Command arguments",
        required: false,
      },
    ]);
    await transport.stop();
    await discordTransport("token").start(handlers);
    expect(fake.catalog.map((command) => command.name)).toEqual(["link"]);
  });

  it("defers before dispatch, passes arguments and identity, and delivers all text without mentions", async () => {
    const text = "x".repeat(2100);
    const execute = vi.fn(async () => {
      expect(fake.replies).toEqual([{ kind: "defer" }]);
      return { text };
    });
    await discordTransport("token", undefined, {
      commands: commandRuntime(execute),
      config: () => ({}),
    }).start(handlers);
    invokeAgenda();
    await vi.waitFor(() => expect(fake.replies).toHaveLength(3));
    expect(execute).toHaveBeenCalledWith(
      "tomorrow",
      expect.objectContaining({
        senderId: "reader",
        channel: "discord",
        isAuthorizedSender: false,
        commandBody: "/agenda tomorrow",
      }),
    );
    expect(
      fake.replies
        .slice(1)
        .map((reply) => reply.content)
        .join(""),
    ).toBe(text);
    expect(
      fake.replies
        .slice(1)
        .every(
          (reply) => JSON.stringify(reply.allowed_mentions) === '{"parse":[]}',
        ),
    ).toBe(true);
  });

  it("completes the deferred reply when a handler fails", async () => {
    const warn = vi.fn();
    await discordTransport("token", warn, {
      commands: commandRuntime(
        vi.fn(async () => {
          throw new Error("unavailable");
        }),
      ),
      config: () => ({}),
    }).start(handlers);
    invokeAgenda();
    await vi.waitFor(() => expect(fake.replies).toHaveLength(2));
    expect(fake.replies[1]?.content).toBe(
      "The command could not be completed.",
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("unavailable"));
  });
});
