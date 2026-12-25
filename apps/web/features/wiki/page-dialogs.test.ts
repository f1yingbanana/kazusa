// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import en from "@/messages/en.json";
import { Toasts } from "@/ui/toast";
import { DeletePageDialog } from "./page-dialogs";

const text = en.wiki.dialogs.delete;
const mocks = vi.hoisted(() => {
  const unchanged = { id: "", changed: [], relocated: [] };
  return {
    deleteCharacter: vi.fn(async () => unchanged),
    deletePage: vi.fn(async () => unchanged),
    restore: vi.fn(async () => true),
    unchanged,
  };
});

vi.mock("@/hooks/use-characters", () => ({
  isCast: (one: { kind: string } | undefined) => one?.kind === "agent",
  useCharacters: () => ({ byId: new Map([["hina", { kind: "agent" }]]) }),
}));
vi.mock("../characters/deleted", () => ({
  useRestoreCharacter: () => mocks.restore,
}));
vi.mock("@/hooks/use-wiki", () => ({
  useDeleteCharacter: () => mocks.deleteCharacter,
  useDeleteWikiPage: () => mocks.deletePage,
  useSaveWikiPage: () => vi.fn(),
}));

beforeAll(() => {
  // jsdom has no popovers, which the dialog opens in.
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  // Nor animations, which a toast measures itself without.
  HTMLElement.prototype.getAnimations = () => [];
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
});
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const ask = async (id: string, agent?: string) => {
  const onDeleted = vi.fn();
  const onOpenChange = vi.fn();
  render(
    createElement(DeletePageDialog, {
      page: { id, name: "Hina" },
      agent,
      onOpenChange,
      onDeleted,
    }),
  );
  const dialog = within(await screen.findByRole("alertdialog"));
  return { dialog, onDeleted, onOpenChange };
};

it("warns that a character goes with their page, then deletes them", async () => {
  const { dialog, onDeleted } = await ask("hina");
  dialog.getByText(text.characterDescription);
  expect(mocks.deleteCharacter).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("hina"));
  expect(mocks.deleteCharacter).toHaveBeenCalledWith("hina");
  expect(mocks.deletePage).not.toHaveBeenCalled();
  render(createElement(Toasts));
  fireEvent.click(await screen.findByRole("button", { name: text.undo }));
  expect(mocks.restore).toHaveBeenCalledWith({ id: "hina", name: "Hina" });
});

it("stays open until the delete is done, and takes one press", async () => {
  let finish = (_: typeof mocks.unchanged) => {};
  mocks.deleteCharacter.mockReturnValueOnce(
    new Promise((resolve) => (finish = resolve)),
  );
  const { dialog, onDeleted, onOpenChange } = await ask("hina");
  const confirm = dialog.getByRole("button", { name: "Confirm" });
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm.hasAttribute("data-pending")).toBe(true));
  fireEvent.click(confirm);
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(mocks.deleteCharacter).toHaveBeenCalledOnce();
  finish(mocks.unchanged);
  await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("hina"));
  await waitFor(() => expect(onOpenChange.mock.calls[0]?.[0]).toBe(false));
});

it.each([
  ["someone who is only a page", "kei", undefined],
  ["a character's own page on someone in the cast", "hina", "ako"],
])("deletes only the page of %s", async (_, id, agent) => {
  const { dialog, onDeleted } = await ask(id, agent);
  dialog.getByText(text.description);
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(id));
  expect(mocks.deletePage).toHaveBeenCalledWith({
    id,
    ...(agent ? { agent } : {}),
  });
  expect(mocks.deleteCharacter).not.toHaveBeenCalled();
});
