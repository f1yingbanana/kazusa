// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import en from "@/messages/en.json";
import { DeletedCharactersDialog } from "./deleted";
import { NewCharacterDialog } from "./new-character-dialog";

const restore = vi.hoisted(() => vi.fn(async (_: string) => {}));
vi.mock("@/lib/source/characters/http", () => ({
  createCharacter: vi.fn(),
  restoreCharacter: restore,
}));
vi.mock("@/hooks/use-characters", () => ({
  useCastChange: () => (change: () => Promise<unknown>) => change(),
}));
vi.mock("@/hooks/use-wiki", () => ({ useSaveWikiPage: () => vi.fn() }));

const deleted = ["Hina", "Ako"].map((name) => ({
  id: name.toLowerCase(),
  name,
  at: Date.now() - 120_000,
}));

beforeAll(() => {
  // jsdom has no popovers, which the dialogs open in.
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
});
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const list = (who: typeof deleted) => {
  const onOpenChange = vi.fn();
  render(
    createElement(DeletedCharactersDialog, {
      open: true,
      onOpenChange,
      deleted: who,
    }),
  );
  return onOpenChange;
};
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

it("lists who was deleted and restores the one picked", async () => {
  const onOpenChange = list(deleted);
  await press("Restore Ako");
  expect(screen.getAllByText("Deleted 2 minutes ago")).toHaveLength(2);
  await waitFor(() => expect(restore).toHaveBeenCalledWith("ako"));
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("closes once the last one is back, but not when it fails", async () => {
  const onOpenChange = list(deleted.slice(0, 1));
  restore.mockRejectedValueOnce(new Error("no"));
  await press("Restore Hina");
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Restore Hina" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(onOpenChange).not.toHaveBeenCalled();
  await press("Restore Hina");
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});

it("offers someone deleted when a new character would take their id", async () => {
  const onCharacter = vi.fn();
  render(
    createElement(NewCharacterDialog, {
      open: true,
      onOpenChange: vi.fn(),
      existing: new Set<string>(),
      deleted,
      onCharacter,
      onPage: vi.fn(),
    }),
  );
  const text = en.characters.newDialog;
  fireEvent.change(await screen.findByLabelText(text.nameLabel), {
    target: { value: "Hina" },
  });
  await screen.findByText(text.idProblem.deleted.replace("{name}", "Hina"));
  await press("Restore Hina");
  await waitFor(() => expect(onCharacter).toHaveBeenCalledWith("hina"));
  expect(restore).toHaveBeenCalledWith("hina");
});
