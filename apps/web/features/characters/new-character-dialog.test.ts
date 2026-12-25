// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import en from "@/messages/en.json";
import { NewCharacterDialog } from "./new-character-dialog";

const mocks = vi.hoisted(() => ({
  create: vi.fn(async () => {}),
  past: vi.fn(async (id: string) =>
    id === "hina"
      ? { knownBy: ["ako"], used: true, name: "Hina" }
      : { knownBy: [], used: false },
  ),
}));
vi.mock("@/lib/source/characters/http", () => ({
  createCharacter: mocks.create,
  fetchCharacterPast: mocks.past,
}));
vi.mock("@/hooks/use-characters", () => ({
  useCastChange: () => (change: () => Promise<unknown>) => change(),
}));
vi.mock("@/hooks/use-wiki", () => ({ useSaveWikiPage: () => vi.fn() }));

beforeAll(() => {
  // jsdom has no popovers, which the dialog opens in.
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
});
afterEach(cleanup);

it("warns once that an id was someone's, then lets it be used", async () => {
  const onCharacter = vi.fn();
  render(
    createElement(NewCharacterDialog, {
      open: true,
      onOpenChange: vi.fn(),
      existing: new Set<string>(),
      onCharacter,
      onPage: vi.fn(),
    }),
  );
  const name = screen.getByLabelText(en.characters.newDialog.nameLabel);
  const confirm = () =>
    fireEvent.click(
      screen.getByRole("button", { name: en.characters.newDialog.confirm }),
    );
  fireEvent.change(name, { target: { value: "Hina" } });
  confirm();
  await screen.findByText("Hina had this id before");
  expect(mocks.create).not.toHaveBeenCalled();
  // Another id has its own answer.
  fireEvent.change(name, { target: { value: "Hina Two" } });
  expect(screen.queryByText("Hina had this id before")).toBeNull();
  fireEvent.change(name, { target: { value: "Hina" } });
  screen.getByText("Hina had this id before");
  // A double tap isn't an answer.
  confirm();
  expect(mocks.create).not.toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 550));
  confirm();
  await waitFor(() => expect(onCharacter).toHaveBeenCalledWith("hina"));
  expect(mocks.create).toHaveBeenCalledWith({ id: "hina", name: "Hina" });
});
