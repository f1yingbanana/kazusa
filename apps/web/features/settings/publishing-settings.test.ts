// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { PublishCheck, PublishState } from "@/lib/publish/publish";
import { render } from "../../lib/i18n/testing";
import { PublishingSettings } from "./publishing-settings";

const openSettings = vi.fn();
const setPicture = vi.fn(async () => {});
vi.mock("./search-params", () => ({ useOpenSettings: () => openSettings }));
vi.mock("nuqs", async (actual) => ({
  ...(await actual<object>()),
  useQueryState: () => [null, vi.fn()],
}));
vi.mock("@/hooks/use-general", () => ({
  useGeneral: () => ({
    data: { pictures: { cover: null, avatar: null } },
    setPicture,
  }),
}));

const CHECK: PublishCheck = {
  problem: null,
  name: "Harbor Light",
  description: "A quiet harbor town.",
  page: null,
  version: null,
  behind: null,
  characters: 1,
  pages: 5,
  pictures: 1,
  voices: 0,
  skipped: [],
};

/** A version this world is behind, and what the page says of it. */
const newer = (version: number, changed: number | null = 12) =>
  ({
    problem: "behind",
    behind: { version, commit: String(version).repeat(40), changed },
  }) as const;
const isOut = (version: number) =>
  `Version ${version} is out, and yours doesn't have its changes.`;

let check: PublishCheck | { error: string } | { problem: "unavailable" };
/** What `GET /publish` answers next; the last one stays. */
let states: PublishState[];
let sent: { method: string; body: unknown }[];

beforeAll(() => {
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  openSettings.mockClear();
  check = CHECK;
  states = [{ publishing: null, last: null }];
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) {
        sent.push({
          method: init.method,
          body:
            typeof init.body === "string"
              ? (JSON.parse(init.body) as unknown)
              : undefined,
        });
        states.shift();
        return Response.json({});
      }
      return url.includes("check")
        ? Response.json(check, { status: "error" in check ? 500 : 200 })
        : Response.json(states[0]);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = () =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(PublishingSettings),
    ),
  );
const button = (name: string) => screen.findByRole("button", { name });

it("checks again each time it's opened", async () => {
  const cache = new Map();
  const open = () =>
    render(
      createElement(
        SWRConfig,
        { value: { provider: () => cache, dedupingInterval: 0 } },
        createElement(PublishingSettings),
      ),
    );
  check = { ...CHECK, ...newer(2) };
  open();
  await screen.findByText(isOut(2));
  cleanup();
  check = { ...CHECK, version: 2 };
  open();
  expect(await button("Publish update")).toBeTruthy();
});

it("publishes with the code from the page to confirm on", async () => {
  const publishing = {
    stage: "confirming",
    percent: 0,
    url: "https://harbor.example/publish/1",
  } as const;
  states.push(
    { publishing, last: null },
    { publishing: { ...publishing, wrong: true }, last: null },
    {
      publishing: null,
      last: {
        ok: true,
        version: 1,
        listed: false,
        page: "https://harbor.example/me/a",
      },
    },
  );
  show();
  expect(await screen.findByRole("heading", { name: CHECK.name })).toBeTruthy();
  expect(screen.getByText("Character")).toBeTruthy();
  expect(screen.getByText("Wiki pages")).toBeTruthy();
  expect(screen.queryByText("Voices")).toBeNull();
  const cover = new File(["a"], "cover.webp", { type: "image/webp" });
  fireEvent.drop(await button("Add a cover"), {
    dataTransfer: { files: [cover], types: ["Files"] },
  });
  await waitFor(() => expect(setPicture).toHaveBeenCalledWith("cover", cover));
  const publish = await button("Publish");
  await waitFor(() => expect(publish).toHaveProperty("disabled", false));
  fireEvent.click(publish);
  const link = await screen.findByRole("link", { name: "Open page" });
  expect(link.getAttribute("href")).toBe(publishing.url);
  // Leaving would lose the code.
  expect(screen.queryByRole("button", { name: "Add a cover" })).toBeNull();
  const type = async (value: string) => {
    fireEvent.change(screen.getByLabelText("Code"), { target: { value } });
    fireEvent.click(await button("Confirm"));
  };
  await type("ab21 ");
  expect(await screen.findByText("Wrong code.")).toBeTruthy();
  await type("AB12");
  expect(await screen.findByText("Waiting for review")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See page" }).getAttribute("href"),
  ).toBe("https://harbor.example/me/a");
  expect(await button("Publish update")).toBeTruthy();
  expect(sent).toEqual([
    { method: "POST", body: {} },
    { method: "PUT", body: { code: "ab21" } },
    { method: "PUT", body: { code: "AB12" } },
  ]);
});

it("shows how far the upload is, and stops it", async () => {
  states = [
    { publishing: { stage: "sending", percent: 42 }, last: null },
    { publishing: null, last: null },
  ];
  show();
  expect(
    (await screen.findByRole("progressbar")).getAttribute("aria-valuenow"),
  ).toBe("42");
  fireEvent.click(await button("Cancel"));
  expect(await button("Publish")).toBeTruthy();
  expect(sent).toEqual([{ method: "DELETE", body: undefined }]);
  cleanup();

  // Nobody can say whether it's out while the registry takes it.
  states = [{ publishing: { stage: "checking", percent: 100 }, last: null }];
  show();
  expect(await screen.findByText("Checking")).toBeTruthy();
  expect(screen.getByText("You can leave this page.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

it("says why a world can't be published, and how one failed", async () => {
  check = { ...CHECK, problem: "unnamed" };
  show();
  expect(await screen.findByText(/^Rename this world/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
  fireEvent.click(await button("Rename"));
  expect(openSettings).toHaveBeenCalledWith("general");
  cleanup();

  check = { ...CHECK, problem: "updating", version: 1 };
  show();
  expect(await screen.findByText("Finish the update first.")).toBeTruthy();
  fireEvent.click(await button("Open Updates"));
  expect(openSettings).toHaveBeenCalledWith("updates");
  cleanup();

  // Changed while it was going out, which doesn't stop it.
  states = [{ publishing: { stage: "sending", percent: 42 }, last: null }];
  show();
  expect(await button("Cancel")).toBeTruthy();
  expect(screen.queryByText(/^Rename this world/)).toBeNull();
  cleanup();

  // Found out while publishing: said once, with what to do about it.
  const about = { problem: "behind", version: 2 } as const;
  states = [{ publishing: null, last: { ok: false, error: "Raw", about } }];
  check = { ...CHECK, ...newer(2) };
  show();
  expect(await button("Update")).toBeTruthy();
  expect(screen.getAllByText(isOut(2))).toHaveLength(1);
  expect(screen.queryByText("Couldn't publish")).toBeNull();
  cleanup();

  check = { error: "This world can't be read." };
  show();
  expect(await screen.findByText("This world can't be read.")).toBeTruthy();
  cleanup();

  check = CHECK;
  states = [
    {
      publishing: null,
      last: { ok: false, error: "Raw", about: { problem: "changed" } },
    },
  ];
  show();
  expect(await screen.findByText(/^This world changed while/)).toBeTruthy();
  expect(await button("Publish")).toBeTruthy();
  cleanup();

  const page = "https://harbor.example/me/a";
  check = { ...CHECK, page, version: 3, skipped: ["shared/theme.flac"] };
  states = [
    { publishing: null, last: { ok: false, error: "The line went down." } },
  ];
  show();
  expect(await screen.findByText("The line went down.")).toBeTruthy();
  expect(screen.getByText("Version 3")).toBeTruthy();
  expect(await screen.findByText("1 file left out")).toBeTruthy();
  expect(screen.getByText(/^Wrong type.*theme\.flac$/)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See page" }).getAttribute("href"),
  ).toBe(page);
  expect(await button("Publish update")).toBeTruthy();
});

it("warns that a newer version is out, and publishes without it if told to", async () => {
  const page = "https://harbor.example/me/a";
  check = { ...CHECK, ...newer(2), page, version: 1 };
  states = [
    { publishing: null, last: { ok: true, version: 1, listed: true, page } },
  ];
  show();
  expect(await screen.findByText(isOut(2))).toBeTruthy();
  expect(screen.queryByText("Published")).toBeNull();
  // It would read as the one about to go out.
  expect(screen.queryByText("Version 1")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(await button("Update"));
  expect(openSettings).toHaveBeenCalledWith("updates");

  const anyway = async () => {
    const open = await button("Publish anyway");
    await waitFor(() => expect(open).toHaveProperty("disabled", false));
    fireEvent.click(open);
  };
  const answer = async (name: string) =>
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name,
      }),
    );
  await anyway();
  expect(await screen.findByText("Publish without version 2?")).toBeTruthy();
  expect(screen.getByText("This undoes its changes to 12 files.")).toBeTruthy();
  await answer("Cancel");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(sent).toEqual([]);

  // Another one came out meanwhile, and that's another warning.
  states.push({
    publishing: null,
    last: { ok: false, error: "Raw", about: { problem: "behind", version: 3 } },
  });
  await anyway();
  check = { ...check, ...newer(3, null) };
  await answer("Confirm");
  expect(await screen.findByText(isOut(3))).toBeTruthy();
  expect(sent).toEqual([{ method: "POST", body: { over: "2".repeat(40) } }]);
  await waitFor(() =>
    expect(screen.queryByText("Couldn't publish")).toBeNull(),
  );
  await anyway();
  expect(await screen.findByText("Publish without version 3?")).toBeTruthy();
  expect(screen.getByText("This undoes its changes.")).toBeTruthy();
  cleanup();

  // Updated since: the last one published from here is an old one.
  states = [
    { publishing: null, last: { ok: true, version: 1, listed: true, page } },
  ];
  check = { ...CHECK, page, version: 2 };
  show();
  expect(await screen.findByText("Version 2")).toBeTruthy();
  expect(screen.queryByText("Published")).toBeNull();
});

it("says so where no registry takes worlds", async () => {
  check = { problem: "unavailable" };
  show();
  expect(
    await screen.findByText("Publishing isn't available right now."),
  ).toBeTruthy();
});
