import type { ChatMessage } from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { expect, it, vi } from "vitest";
import { messageTranslator } from "./translation.ts";

vi.mock("../models/selection.ts", () => ({
  modelSelection: () => ({ read: async () => ({ model: "test/model" }) }),
}));

const message = (id: string, text: string): ChatMessage => ({
  id,
  text,
  sequence: 1,
  timestamp: 1,
  requestId: id,
  senderId: "test",
  senderName: "Test",
});

it("shares identical lines in a chat and lets new lines pass a slow request", async () => {
  let finishFirst!: (result: { text: string }) => void;
  const slow = new Promise<{ text: string }>((resolve) => {
    finishFirst = resolve;
  });
  const complete = vi
    .fn()
    .mockReturnValueOnce(slow)
    .mockResolvedValue({ text: "晚安。" });
  const translate = messageTranslator({
    runtime: { llm: { complete } },
  } as unknown as OpenClawPluginApi);
  const first = translate("direct:abc", message("a", "Hello."));
  const duplicate = translate("direct:abc", message("b", "Hello."));
  const next = translate("direct:abc", message("c", "Good night."));

  try {
    await expect(next).resolves.toBe("晚安。");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reasoning: "off",
        maxTokens: 256,
        messages: [{ role: "user", content: "Good night." }],
      }),
    );
  } finally {
    finishFirst({ text: "你好。" });
  }
  await expect(Promise.all([first, duplicate])).resolves.toEqual([
    "你好。",
    "你好。",
  ]);
});
