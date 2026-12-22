import { expect, it } from "vitest";
import { customModel } from "./custom-model.ts";

it.each([
  ["my-org/qwen3-32b-awq", "qwen3-32b-awq", "chat"],
  ["bge-m3", "bge-m3", "memory"],
  ["text-embedding-nomic-v1.5", "text-embedding-nomic-v1.5", "memory"],
  ["typesafe/jev-1.14.0", "jev-1.14.0", "decision"],
  ["hexgrad/Kokoro-82M", "Kokoro-82M", "voice"],
  ["tts-1-hd", "tts-1-hd", "voice"],
  ["models/", "models/", "chat"],
])("sorts %s", (id, name, use) => {
  expect(customModel(id)).toEqual({ id, name, use });
});

it("believes a server that says what a model does", () => {
  expect(customModel("mystery", "embedding").use).toBe("memory");
  expect(customModel("mystery", "text-to-speech").use).toBe("voice");
});
