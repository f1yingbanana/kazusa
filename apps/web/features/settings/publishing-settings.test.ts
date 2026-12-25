// @vitest-environment jsdom

import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type {
  PublishCheck,
  PublishState,
  PublishTrouble,
} from "@/lib/publish/publish";
import { render } from "../../lib/i18n/testing";
import { PublishingSettings } from "./publishing-settings";

const openSettings = vi.fn();
const setPicture = vi.fn(async () => {});
vi.mock("./search-params", () => ({ useOpenSettings: () => openSettings }));
vi.mock("nuqs", async (actual) => ({
  ...(await actual<object>()),
  useQueryState: () => [null, vi.fn()],
}));
vi.mock("@/lib/source/provider", () => ({
  useSources: () => ({ operator: { id: "user:kim" } }),
}));
vi.mock("@/hooks/use-world-update", () => ({
  useWorldUpdate: () => ({ admin: "Arona" }),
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
  copy: false,
  page: null,
  version: null,
  newest: null,
  characters: 1,
  pages: 5,
  pictures: 1,
  voices: 0,
  bytes: 600_000,
  skipped: [],
};

const HARBOR = "Harbor Registry";

let check: PublishCheck | { error: string; about: PublishTrouble };
let registry: string | null;
/** What `GET /publish` answers next; the last one stays. */
let states: PublishState[];
let sent: { method: string; body: unknown }[];

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  openSettings.mockClear();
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
  check = { ...CHECK, problem: "behind", newest: 2 };
  open();
  await screen.findByText("Version 2 is out. Update first, then publish.");
  cleanup();
  check = { ...CHECK, version: 2, newest: 2 };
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
  expect(await screen.findByText("0.6 MB to upload")).toBeTruthy();
  const publish = await button(`Publish to ${HARBOR}`);
  await waitFor(() => expect(publish).toHaveProperty("disabled", false));
  fireEvent.click(publish);
  const link = await screen.findByRole("link", { name: `Open ${HARBOR}` });
  expect(link.getAttribute("href")).toBe(publishing.url);
  // Leaving would lose the code.
  expect(screen.queryByRole("button", { name: "Add a cover" })).toBeNull();
  const type = async (value: string) => {
    fireEvent.change(screen.getByLabelText("Code"), { target: { value } });
    fireEvent.click(await button("Confirm"));
  };
  await type("ab21 ");
  expect(await screen.findByText(/^Wrong code/)).toBeTruthy();
  await type("AB12");
  expect(await screen.findByText("Waiting for review")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See page" }).getAttribute("href"),
  ).toBe("https://harbor.example/me/a");
  expect(await button("Publish update")).toBeTruthy();
  expect(sent).toEqual([
    { method: "POST", body: undefined },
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
  expect(await button(`Publish to ${HARBOR}`)).toBeTruthy();
  expect(sent).toEqual([{ method: "DELETE", body: undefined }]);
  cleanup();

  // Nobody can say whether it's out while the registry takes it.
  states = [{ publishing: { stage: "checking", percent: 100 }, last: null }];
  show();
  expect(await screen.findByText("Checking")).toBeTruthy();
  expect(screen.getByText(/You can leave this page/)).toBeTruthy();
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
  expect(await screen.findByText(/^Finish updating/)).toBeTruthy();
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
  check = { ...CHECK, problem: "behind", newest: 2 };
  show();
  expect(await button("Open Updates")).toBeTruthy();
  expect(screen.getAllByText(/^Version 2 is out/)).toHaveLength(1);
  expect(screen.queryByText("Couldn't publish")).toBeNull();
  cleanup();

  check = { error: "Raw", about: { problem: "no-user" } };
  show();
  expect(await screen.findByText("Can't publish yet")).toBeTruthy();
  expect(screen.getByText(/such as user:kim, or ask Arona to/)).toBeTruthy();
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
  expect(await button(`Publish to ${HARBOR}`)).toBeTruthy();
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
  expect(screen.getByText(/^Wrong file type.*theme\.flac$/)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See page" }).getAttribute("href"),
  ).toBe(page);
  expect(await button("Publish update")).toBeTruthy();
  // Only what changed is sent, which nobody knows yet.
  expect(screen.queryByText(/to upload$/)).toBeNull();
});

it("lets the creator of a copy publish it, signed in as who published it", async () => {
  check = { ...CHECK, copy: true, version: 1 };
  states.push({
    publishing: { stage: "confirming", percent: 0, url: "https://a.example" },
    last: null,
  });
  show();
  expect(await screen.findByText(/^If you made this world/)).toBeTruthy();
  const publish = await button("Publish update");
  await waitFor(() => expect(publish).toHaveProperty("disabled", false));
  fireEvent.click(publish);
  expect(
    await screen.findByText(/the account that published this world/),
  ).toBeTruthy();
  expect(sent).toEqual([{ method: "POST", body: undefined }]);
});

it("asks for the newest version first, and doesn't call an older one published", async () => {
  const page = "https://harbor.example/me/a";
  check = { ...CHECK, problem: "behind", page, version: 1, newest: 2 };
  states = [
    { publishing: null, last: { ok: true, version: 1, listed: true, page } },
  ];
  show();
  expect(
    await screen.findByText("Version 2 is out. Update first, then publish."),
  ).toBeTruthy();
  expect(screen.queryByText("Published")).toBeNull();
  expect(screen.getByText("Version 1")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "See page" }).getAttribute("href"),
  ).toBe(page);
  expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
  fireEvent.click(await button("Open Updates"));
  expect(openSettings).toHaveBeenCalledWith("updates");
  cleanup();

  check = { ...check, copy: true };
  show();
  expect(
    await screen.findByText(/^Version 2 is out\. If you made this world,/),
  ).toBeTruthy();
  cleanup();

  // Updated since: the last one published from here is an old one.
  check = { ...check, problem: null, copy: false, version: 2 };
  show();
  expect(await screen.findByText("Version 2")).toBeTruthy();
  expect(screen.queryByText("Published")).toBeNull();
});

it("says so where no registry takes worlds", async () => {
  registry = null;
  show();
  expect(
    await screen.findByText("Publishing isn't available right now."),
  ).toBeTruthy();
});
