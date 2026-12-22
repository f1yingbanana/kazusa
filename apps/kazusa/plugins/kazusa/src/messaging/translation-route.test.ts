import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerMessagingHttp } from "./http.ts";
import type { Messaging } from "./messaging.ts";

const translate = vi.hoisted(() => vi.fn(async () => "你好。"));
vi.mock("./translation.ts", () => ({ messageTranslator: () => translate }));

type Route = Parameters<OpenClawPluginApi["registerHttpRoute"]>[0];
const original = { id: "line", sequence: 5, text: "Hello." };

function setup(owned: boolean, members = ["hina"]) {
  let route: Route | undefined;
  const api = {
    config: { gateway: { auth: { token: "token" } } },
    registerHttpRoute: (candidate: Route) => {
      if (candidate.path === "/kazusa/messages/translation") route = candidate;
    },
  } as OpenClawPluginApi;
  const getChatHistory = vi.fn(async () => ({
    messages: owned ? [original] : [],
  }));
  const observeChatHistory = vi.fn(async () => ({ messages: [original] }));
  const live = { text: "Hello before it is stored.", from: 123, until: 456 };
  const getTyping = vi.fn(async (viewer?: string) =>
    viewer && !owned
      ? []
      : [
          {
            chatId: "huddle:abc",
            senderId: "hina",
            mode: "speaking",
            isTyping: true,
            speech: live,
          },
        ],
  );
  registerMessagingHttp(
    api,
    {
      membersOf: async () => members,
      getChatHistory,
      observeChatHistory,
      getTyping,
    } as unknown as Messaging,
    vi.fn(),
    {
      operator: { id: "user:sensei", name: "Sensei" },
      actorIn: async () => (owned ? { id: "hina", name: "Hina" } : undefined),
    } as never,
    { observer: true },
  );
  return {
    getChatHistory,
    observeChatHistory,
    getTyping,
    live,
    async get(
      chatId: string,
      messageId = "line",
      role = "owner",
      liveQuery?: string,
    ) {
      if (!route) throw new Error("Missing translation route.");
      const req = new IncomingMessage(new Socket());
      req.method = "GET";
      req.url = `${route.path}?chatId=${chatId}&${liveQuery ?? `messageId=${messageId}&sequence=5`}`;
      req.headers = { authorization: "Bearer token", "x-kazusa-role": role };
      const res = new ServerResponse(req);
      let body = "";
      res.end = ((chunk?: string) => {
        body = chunk ?? "";
        return res;
      }) as typeof res.end;
      await route.handler(req, res);
      return { status: res.statusCode, body: JSON.parse(body) as unknown };
    },
  };
}

beforeEach(() => {
  vi.stubEnv("KAZUSA_AUTH_MODE", "local");
  translate.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("message display translation", () => {
  it("translates the matching spoken line before it is stored without exposing private speech", async () => {
    const h = setup(false);
    const query = "speakerId=hina&from=123";
    expect(await h.get("huddle:abc", "line", "owner", query)).toMatchObject({
      status: 200,
    });
    expect(h.getChatHistory).not.toHaveBeenCalled();
    expect(translate).toHaveBeenCalledWith("huddle:abc", h.live);
    expect(
      await h.get("huddle:abc", "line", "owner", "speakerId=hina&from=999"),
    ).toMatchObject({ status: 404 });
    const restricted = setup(false, ["user:someone", "hina"]);
    expect(
      await restricted.get("huddle:abc", "line", "owner", query),
    ).toMatchObject({ status: 404 });
    expect(restricted.getTyping).toHaveBeenCalledWith("user:sensei");
  });
  it("translates the exact stored line from a private chat as its participant", async () => {
    const h = setup(true);
    expect(await h.get("direct:abc")).toEqual({
      status: 200,
      body: { text: "你好。" },
    });
    expect(h.getChatHistory).toHaveBeenCalledWith({
      chatId: "direct:abc",
      userId: "hina",
      before: 6,
      limit: 1,
    });
    expect(translate).toHaveBeenCalledWith("direct:abc", original);
    expect(await h.get("direct:abc", "different")).toMatchObject({
      status: 404,
    });
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("allows an observable scene but never falls back to observing a DM", async () => {
    const h = setup(false);
    expect(await h.get("direct:abc")).toMatchObject({ status: 404 });
    expect(h.observeChatHistory).not.toHaveBeenCalled();
    expect(await h.get("huddle:abc")).toMatchObject({ status: 200 });
    expect(h.observeChatHistory).toHaveBeenCalledTimes(1);
    expect(await h.get("huddle:abc", "line", "visitor")).toMatchObject({
      status: 403,
    });
  });
});
