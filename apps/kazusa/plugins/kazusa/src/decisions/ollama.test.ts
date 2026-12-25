import type { OpenClawConfig } from "openclaw/plugin-sdk/core";
import { describe, expect, it, vi } from "vitest";
import { ollamaAddress, ollamaDecisionModels } from "./ollama.ts";

const ROOT = "http://127.0.0.1:11434";

// As Ollama 0.40.25 lists them, 2026-12-25.
const tags = {
  models: [
    { name: "qwen3:8b", capabilities: ["completion", "tools"] },
    { name: "kev:0.8b-q8_0", capabilities: ["decision"] },
    { name: "nomic-embed-text:latest", capabilities: ["embedding"] },
    { name: "clef:latest", capabilities: ["completion", "decision"] },
    { name: "old:latest" },
  ],
};

describe("Ollama's decision models", () => {
  it("are the installed ones it says decide", async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json(tags));
    expect(await ollamaDecisionModels(ROOT, "local", request)).toEqual([
      "clef:latest",
      "kev:0.8b-q8_0",
    ]);
    expect(request.mock.calls[0]?.[0]).toBe(`${ROOT}/api/tags`);
  });

  it.each([
    [
      "isn't running",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    ["refuses", async () => new Response("no", { status: 403 })],
    ["answers something else", async () => Response.json({ data: [] })],
  ])("are none when it %s", async (_name, request) => {
    expect(await ollamaDecisionModels(ROOT, undefined, request)).toEqual([]);
  });

  it("run where the player said Ollama does", () => {
    const at = (baseUrl?: string) =>
      ollamaAddress(
        (baseUrl
          ? { models: { providers: { ollama: { baseUrl } } } }
          : {}) as OpenClawConfig,
      );
    expect(at()).toBe(ROOT);
    expect(at("http://10.0.0.5:11434/v1/")).toBe("http://10.0.0.5:11434");
  });
});
