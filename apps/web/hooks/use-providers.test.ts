import type { ProviderSummary } from "@kazusa/client";
import { expect, it } from "vitest";
import { withProvider } from "./use-providers";

const listed: ProviderSummary = {
  id: "openai",
  label: "OpenAI",
  keyName: "OPENAI_API_KEY",
  key: "profile",
};
const own: ProviderSummary = {
  id: "custom-1",
  label: "Desk box",
  keyName: "",
  key: "profile",
  custom: { keyed: false, models: [] },
};

it("adds a new provider, replaces a known one and drops a removed own one", () => {
  expect(withProvider([listed], own)).toEqual([own, listed]);
  const renamed = { ...own, label: "Attic box" };
  expect(withProvider([own, listed], renamed)).toEqual([renamed, listed]);
  expect(withProvider([own, listed], { ...own, key: "none" })).toEqual([
    listed,
  ]);
  const keyless: ProviderSummary = { ...listed, key: "none" };
  expect(withProvider([own, listed], keyless)).toEqual([own, keyless]);
});
