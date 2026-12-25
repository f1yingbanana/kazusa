// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { SWRConfig } from "swr";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { render } from "@/lib/i18n/testing";
import type { Sharing } from "@/lib/source/sharing/http";
import { createAgent } from "@/ui/agent";
import { SharingSettings } from "./sharing-settings";

const mocks = vi.hoisted(() => ({ signIn: true as boolean | undefined }));
vi.mock("@/hooks/use-access", () => ({
  useAccess: () => ({ access: { role: "owner", signIn: mocks.signIn } }),
}));
vi.mock("@/ui/toast", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const agent = createAgent({ allow: () => true });
const copied = vi.fn(async (_text: string) => undefined);
let sharing: Sharing;
let sent: unknown[];

beforeAll(() => {
  // jsdom doesn't draw the top layer: what a dialog shows stays hidden.
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
  Element.prototype.getAnimations = () => [];
});
beforeEach(() => {
  mocks.signIn = true;
  sharing = { watch: false, invites: [] };
  sent = [];
  copied.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: copied },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const change = JSON.parse(init.body as string) as Record<string, never>;
        sent.push(change);
        if ("watch" in change) sharing = { ...sharing, watch: change.watch };
        if ("invite" in change)
          sharing = {
            ...sharing,
            invites: [
              ...sharing.invites,
              { id: change.invite, name: change.invite, token: "t0ken" },
            ],
          };
        if ("uninvite" in change)
          sharing = {
            ...sharing,
            invites: sharing.invites.filter(({ id }) => id !== change.uninvite),
          };
      }
      return Response.json(sharing);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(SharingSettings),
    ),
  );
}

describe("SharingSettings", () => {
  it("invites a friend, copies their link and removes them", async () => {
    show();
    await screen.findByText(/Only you and friends you invite/);
    const invited = await agent.act({
      steps: [
        { ref: "Friend's name", action: "setValue", args: ["Mina"] },
        { ref: "Create link", action: "press" },
      ],
    });
    expect(invited.ok).toBe(true);
    const copy = await screen.findByRole("button", {
      name: "Copy Mina's link",
    });
    await waitFor(() => expect(document.activeElement).toBe(copy));
    copy.click();
    await waitFor(() =>
      expect(copied).toHaveBeenCalledWith(
        `${window.location.origin}/#invite=t0ken`,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Mina" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText("Mina")).toBeNull());
    expect(sent).toEqual([{ invite: "Mina" }, { uninvite: "Mina" }]);
  });

  it("lets anyone watch, and says so", async () => {
    show();
    const toggle = await screen.findByRole("switch", {
      name: "Anyone with this world's address can watch",
    });
    toggle.click();
    await screen.findByText(/Friends you invite can play/);
    expect(sent).toEqual([{ watch: true }]);
  });

  it("says how to let friends in when only this computer can open it", () => {
    mocks.signIn = undefined;
    show();
    expect(screen.getByText("npm run public")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
