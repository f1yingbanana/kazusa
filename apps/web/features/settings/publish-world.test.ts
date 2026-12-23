// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import { createElement } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { PublishCheck, PublishState } from "@/lib/publish/publish";
import { render } from "../../lib/i18n/testing";
import { PublishWorld } from "./publish-world";

let canMaintain = true;
vi.mock("@/hooks/use-access", () => ({ useAccess: () => ({ canMaintain }) }));
vi.mock("@/hooks/use-characters", () => ({
  useCharacters: () => ({ byId: new Map([["mira", { name: "Mira Vale" }]]) }),
}));

const CHECK: PublishCheck = {
  problem: null,
  name: "Harbor Light",
  description: "A quiet harbor town.",
  published: false,
  characters: ["mira"],
  lived: 0,
  pages: 5,
  pictures: 1,
  voices: 0,
  bytes: 600_000,
  skipped: [],
};

const HARBOR = "Harbor Registry";

let check: PublishCheck;
let registry: string | null;
/** What `GET /publish` answers next; the last one stays. */
let states: PublishState[];
let sent: { method: string; body: unknown }[];

// What a dialog needs of a browser that jsdom doesn't have.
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
  canMaintain = true;
  check = CHECK;
  registry = HARBOR;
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
      if (url.includes("registry")) return Response.json({ name: registry });
      return Response.json(url.includes("check") ? check : states[0]);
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
      createElement(PublishWorld),
    ),
  );

const open = async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
};

it("shows what goes, then takes the code from the page to confirm on", async () => {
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
      last: { ok: true, listed: false, page: "https://harbor.example/me/a" },
    },
  );
  await open();
  expect(await screen.findByText("Mira Vale")).toBeTruthy();
  expect(
    screen.getByText("1 character, 5 wiki pages, 1 picture, 0.6 MB"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  const link = await screen.findByRole("link", { name: `Open ${HARBOR}` });
  expect(link.getAttribute("href")).toBe(publishing.url);
  const type = (value: string) => {
    fireEvent.change(screen.getByLabelText("Code"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  };
  type("ab21 ");
  expect(await screen.findByText(/isn't the code/)).toBeTruthy();
  type("AB12");
  expect(await screen.findByText("Published")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See its page" }).getAttribute("href"),
  ).toBe("https://harbor.example/me/a");
  expect(sent).toEqual([
    { method: "POST", body: undefined },
    { method: "PUT", body: { code: "ab21" } },
    { method: "PUT", body: { code: "AB12" } },
  ]);
});

it("says what stays as it was last published", async () => {
  check = { ...CHECK, lived: 2, published: true, voices: 2 };
  await open();
  expect(await screen.findByText("Publish an update")).toBeTruthy();
  expect(await screen.findByText(/^2 characters have lived here/)).toBeTruthy();
  expect(
    screen.getByText("1 character, 5 wiki pages, 1 picture, 2 voices, 0.6 MB"),
  ).toBeTruthy();
});

it("says why a world can't be published, and how one failed", async () => {
  check = { ...CHECK, problem: "not-yours" };
  await open();
  expect(await screen.findByText("This is someone else's world")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  cleanup();

  check = CHECK;
  states = [
    { publishing: null, last: null },
    { publishing: null, last: { ok: false, error: "Nobody confirmed it." } },
  ];
  await open();
  await screen.findByText("Mira Vale");
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(await screen.findByText("Nobody confirmed it.")).toBeTruthy();
});

it("says how one ended that was going on without it, once", async () => {
  states = [
    { publishing: null, last: { ok: false, error: "The line went down." } },
    { publishing: null, last: null },
  ];
  await open();
  expect(await screen.findByText("The line went down.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await vi.waitFor(() =>
    expect(sent).toEqual([{ method: "DELETE", body: undefined }]),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
  await screen.findByText("Mira Vale");
  expect(screen.queryByText("The line went down.")).toBeNull();
});

it("is offered only to the owner, and where a registry takes worlds", async () => {
  registry = null;
  show();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve));
  expect(screen.queryByText(/Publish/)).toBeNull();
  cleanup();

  registry = HARBOR;
  canMaintain = false;
  vi.mocked(fetch).mockClear();
  show();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText(/Publish/)).toBeNull();
});
