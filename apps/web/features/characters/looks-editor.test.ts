// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { WikiCharacterResponse } from "@kazusa/client";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import { createAgent } from "@/ui/agent";
import { LooksEditor } from "./looks-editor";

const mocks = vi.hoisted(() => ({ saveStickers: vi.fn() }));
vi.mock("@/lib/source/wiki/editor", () => ({
  removePicture: vi.fn(),
  saveStickers: mocks.saveStickers,
  uploadPicture: vi.fn(),
}));

// What a dialog needs that jsdom lacks.
HTMLElement.prototype.showPopover = function () {};
HTMLElement.prototype.hidePopover = function () {};
Element.prototype.getAnimations = () => [];
Element.prototype.checkVisibility = () => true;

afterEach(() => {
  cleanup();
  mocks.saveStickers.mockReset();
});

const hina = {
  id: "hina",
  name: "Hina Sorasaki",
  portraits: [],
  stickers: [{ name: "shy", mood: "shy", look: "shy", url: "/s.webp" }],
  outfits: { dress: "a white  dress" },
} as unknown as WikiCharacterResponse;

function open() {
  mocks.saveStickers.mockResolvedValue(undefined);
  render(
    createElement(LooksEditor, {
      character: hina,
      onChanged: vi.fn().mockResolvedValue(undefined),
      onClose: vi.fn(),
    }),
  );
}

it("saves what a sticker shows on Enter, on one line", async () => {
  open();
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "What the shy sticker shows",
  });
  field.focus();
  fireEvent.change(field, { target: { value: "shy,\nblushing hard " } });
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
  await waitFor(() =>
    expect(mocks.saveStickers).toHaveBeenCalledWith({
      id: "hina",
      looks: { shy: "shy, blushing hard" },
    }),
  );
});

it("leaves the field alone while Enter picks a word in an input method", () => {
  open();
  const field = screen.getByRole("textbox", {
    name: "What the shy sticker shows",
  });
  field.focus();
  fireEvent.change(field, { target: { value: "はずかしい" } });
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(document.activeElement).toBe(field);
  expect(mocks.saveStickers).not.toHaveBeenCalled();
});

it("saves nothing when a field is left as it was", () => {
  open();
  const field = screen.getByRole("textbox", { name: /dress/ });
  field.focus();
  field.blur();
  expect(mocks.saveStickers).not.toHaveBeenCalled();
});

it("names every outfit and sticker field for an agent", () => {
  open();
  const seen = JSON.stringify(createAgent().snapshot());
  expect(seen).toContain("What the shy sticker shows");
  expect(seen).toContain("dress");
});

it("doesn't call a sticker without an outfit usual clothes", async () => {
  open();
  const stickers = within(
    screen.getAllByRole("region", { name: "Stickers" })[0],
  );
  const [any, dress] = stickers.getAllByRole("button", {
    name: "Add a sticker",
  });
  const says = async () =>
    (await screen.findByRole("dialog", { hidden: true })).textContent;
  fireEvent.click(any);
  expect(await says()).toContain(
    "Sent in any outfit without stickers of its own.",
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull(),
  );
  fireEvent.click(dress);
  expect(await says()).toContain(
    "In the dress outfit, only its own stickers are sent.",
  );
});
