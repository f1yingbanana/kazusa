import { describe, expect, it } from "vitest";
import { parseLocale } from "./locales";
import { translated } from "./messages";

describe("translated", () => {
  it("shows what has no translation yet in English", () => {
    expect(
      translated(
        {
          save: "Save",
          tabs: { chats: "Chats", wiki: "Wiki" },
          new: { a: "A" },
        },
        { save: "保存", tabs: { chats: "聊天" }, gone: "旧" },
      ),
    ).toEqual({
      save: "保存",
      tabs: { chats: "聊天", wiki: "Wiki" },
      new: { a: "A" },
    });
  });
});

describe("parseLocale", () => {
  it("falls back to English for none, or one the app doesn't have", () => {
    expect(parseLocale("zh-CN")).toBe("zh-CN");
    expect(parseLocale(undefined)).toBe("en");
    expect(parseLocale("toString")).toBe("en");
  });
});
