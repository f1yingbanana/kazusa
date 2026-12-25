// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import type * as Characters from "./use-characters";
import { useSaveFile } from "./use-save-file";

vi.mock("./use-characters", async (original) => ({
  ...(await original<typeof Characters>()),
  useCharacters: () => ({ byId: new Map() }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let hook: ReturnType<typeof useSaveFile>;
function Hook() {
  hook = useSaveFile();
  return null;
}

/** Answers `/saves/file` with each of these in turn. */
function serving(answers: unknown[]) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => Response.json(answers.shift()));
  const clicked: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this.getAttribute("href")!);
  });
  render(createElement(Hook));
  return clicked;
}

it("waits for the file to be made, then hands it to the browser", async () => {
  const clicked = serving([
    { ref: "a" },
    { ref: "a", progress: { percent: 40 } },
    { ref: "a", name: "Harbor 2026-12-24.kazusa" },
  ]);
  let done!: Promise<void>;
  act(() => {
    done = hook.download("a");
  });
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(hook.preparing).toEqual({ ref: "a", percent: 40 });
  expect(clicked).toEqual([]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
  });
  expect(clicked).toEqual(["/saves/file/download?ref=a"]);
  expect(hook.preparing).toBeNull();
});

it.each([
  ["before it was asked", [{ ref: "b", progress: { percent: 40 } }]],
  ["since", [{ ref: "a" }, { ref: "b", name: "Harbor.kazusa" }]],
])("downloads no other save, being made %s", async (_, answers) => {
  const clicked = serving(answers);
  let failed: unknown;
  act(() => {
    hook.download("a").catch((error: unknown) => (failed = error));
  });
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(String(failed)).toContain("Another save is being prepared");
  expect(clicked).toEqual([]);
});

it("says why it couldn't be made", async () => {
  const clicked = serving([{ ref: "a", error: "That save is gone." }]);
  await act(() =>
    expect(hook.download("a")).rejects.toThrow("That save is gone."),
  );
  expect(clicked).toEqual([]);
  expect(hook.preparing).toBeNull();
});

it("says which page holds a key", async () => {
  serving([
    {
      ref: "a",
      error: "English",
      about: { problem: "key", file: "workspaces/bo/notes.md" },
    },
  ]);
  await act(() =>
    expect(hook.download("a")).rejects.toThrow(
      "workspaces/bo/notes.md holds what looks like an API key",
    ),
  );
});
