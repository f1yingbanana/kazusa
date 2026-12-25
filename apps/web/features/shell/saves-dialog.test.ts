// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type * as Characters from "@/hooks/use-characters";
import type * as Saves from "@/hooks/use-saves";
import { render } from "@/lib/i18n/testing";
import { openSavesDialog } from "@/lib/state/ui-store";
import { SavesDialog } from "./saves-dialog";

vi.mock("@/hooks/use-saves", async (original) => ({
  ...(await original<typeof Saves>()),
  useSaves: () => ({
    enabled: true,
    supervised: true,
    loading: false,
    request: null,
    current: null,
    saves: [
      {
        ref: "refs/saves/1",
        kind: "save",
        name: "Before dinner",
        savedAt: "2026-12-24T17:26:00-05:00",
        simTime: null,
        version: null,
        branch: null,
        kazusaVersion: null,
      },
    ],
  }),
}));

vi.mock("@/hooks/use-characters", async (original) => ({
  ...(await original<typeof Characters>()),
  useCharacters: () => ({ byId: new Map([["bo", { name: "Bo" }]]) }),
}));

beforeAll(() => {
  Element.prototype.getAnimations = () => [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// jsdom opens no popovers, so it takes a dialog for hidden.
const button = (name: string) =>
  screen.getByRole("button", { name, hidden: true });

it("says who can read the file before making one", async () => {
  const asked: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push([url, init?.body]);
    return new Promise(() => {});
  });
  openSavesDialog();
  render(createElement(SavesDialog));
  fireEvent.click(button("Download"));
  expect(
    await screen.findByText(/^Anyone with the file can read/),
  ).toBeTruthy();
  expect(asked).toEqual([]);
  fireEvent.click(button("Confirm"));
  expect(await screen.findByText(/Getting the file ready/)).toBeTruthy();
  expect(asked).toEqual([
    ["/saves/file", JSON.stringify({ ref: "refs/saves/1" })],
  ]);
  // One thing at a time.
  expect(button("Save now").hasAttribute("disabled")).toBe(true);
});

it("says where the key is that stops a file from being made", async () => {
  const file = "workspaces/bo/wiki/notes.md";
  vi.stubGlobal("fetch", async () =>
    Response.json({
      ref: "refs/saves/1",
      error: "A key.",
      about: { problem: "key", file },
    }),
  );
  openSavesDialog();
  render(createElement(SavesDialog));
  fireEvent.click(button("Download"));
  await screen.findByText(/^Anyone with the file can read/);
  fireEvent.click(button("Confirm"));
  expect(await screen.findByText("Couldn't make the file")).toBeTruthy();
  expect(screen.getByText(/^“notes” in Bo's wiki holds/)).toBeTruthy();
});
