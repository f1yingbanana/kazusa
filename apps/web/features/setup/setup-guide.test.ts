// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { SetupStatus, WorldOption } from "@/lib/setup/setup";
import { resetPreferences } from "@/lib/state/preferences-store";
import { createAgent } from "@/ui/agent";
import { OwnerGate } from "./owner-gate";
import { SetupGuide } from "./setup-guide";
import { StartOver } from "./start-over";

declare global {
  var __UI_SDK_STRICT__: boolean | undefined;
}

beforeAll(() => {
  globalThis.__UI_SDK_STRICT__ = true;
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = function () {};
  Element.prototype.checkVisibility = () => true;
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
  document.elementsFromPoint = () => [];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
});

beforeEach(() => {
  resetPreferences();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

const FORECLOSURE = [
  "hoshino-takanashi",
  "shiroko-sunaookami",
  "nonomi-izayoi",
  "serika-kuromi",
  "ayane-okusora",
];
const GAME_DEVELOPMENT = [
  "yuzu-hanaoka",
  "momoi-saiba",
  "midori-saiba",
  "aris-tendou",
];
const WORLD_WITH_DEFAULT: WorldOption = {
  id: "blue-archive",
  downloaded: true,
  title: "Kivotos",
  description: "Students and clubs.",
  systemAgent: "arona",
  groups: [],
  defaultCast: [],
  characters: [
    ...[...FORECLOSURE, ...GAME_DEVELOPMENT].map((id) => ({ id, name: id })),
    { id: "airi-kurimura", name: "Airi Kurimura" },
    { id: "kei-tendou", name: "Kei Tendou" },
    { id: "minori-yasumori", name: "Minori Yasumori" },
  ],
};

function press(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function next() {
  press("Continue →");
}

function makeStatus(overrides: Partial<SetupStatus> = {}): SetupStatus {
  return {
    configured: false,
    worlds: [WORLD_WITH_DEFAULT],
    providers: [
      {
        id: "openrp",
        label: "OpenRP",
        keysUrl: "https://openrp.ai/settings/api-keys",
      },
      { id: "openrouter", label: "OpenRouter" },
    ],
    savedKey: null,
    ...overrides,
  };
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

function bodyJson<T>(init: RequestInit | undefined): T {
  if (typeof init?.body !== "string")
    throw new Error("Expected JSON string request body");
  return JSON.parse(init.body) as T;
}

describe("SetupGuide", () => {
  it.each([false, true])(
    "submits a fixed cast and handles observation (%s)",
    async (observe) => {
      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, _init?: RequestInit) =>
          urlOf(input) === "/setup"
            ? Response.json({ ok: true })
            : Response.json({ chats: [] }),
      );
      vi.stubGlobal("fetch", fetchMock);

      render(createElement(SetupGuide, { status: makeStatus() }));
      for (let beat = 0; beat < 3; beat++) press("Advance introduction");
      press("Kivotos");
      next();
      await screen.findByRole(
        "heading",
        { name: "Choose your starting cast" },
        { timeout: 4800 },
      );
      press(/Foreclosure Task Force/);
      next();
      expect(
        screen.getByRole("heading", { name: /Airi Kurimura/ }),
      ).toBeTruthy();
      if (observe) {
        fireEvent.click(screen.getByRole("radio", { name: "Just observe" }));
      } else {
        press("Minori Yasumori");
      }
      press("← Back");
      press(/Game Development Department/);
      next();
      expect(
        screen.getByRole("heading", {
          name: observe ? "Just observe" : /Minori Yasumori/,
        }),
      ).toBeTruthy();
      next();
      press("Skip for now");
      press("Start");

      await waitFor(() => {
        const setupCall = fetchMock.mock.calls.find(
          ([url]) => urlOf(url) === "/setup",
        );
        expect(bodyJson(setupCall?.[1])).toEqual({
          world: "blue-archive",
          cast: GAME_DEVELOPMENT,
          ...(observe ? {} : { play: "minori-yasumori" }),
        });
      });
      expect(
        await screen.findByRole("heading", { name: "building your world..." }),
      ).toBeTruthy();
    },
  );

  it("shows a download error, retries the same world, and waits for readiness", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (urlOf(input) !== "/setup/world" || init?.method !== "POST")
          return Response.json({ progress: null });
        return ++attempts === 1
          ? Response.json({ error: "Network failed" }, { status: 500 })
          : Response.json(WORLD_WITH_DEFAULT);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      createElement(SetupGuide, {
        status: makeStatus({
          worlds: [
            { ...WORLD_WITH_DEFAULT, downloaded: false, characters: [] },
          ],
        }),
      }),
    );
    for (let beat = 0; beat < 3; beat++) press("Advance introduction");

    press("Kivotos");
    expect(await screen.findByText("Network failed")).toBeTruthy();
    press("Retry");
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Continue →" })
          .disabled,
      ).toBe(false),
    );
    next();
    expect(
      await screen.findByRole(
        "button",
        { name: /Foreclosure Task Force/ },
        { timeout: 4800 },
      ),
    ).toBeTruthy();
  });

  it("renders StartOver and OwnerGate with accessible controls", async () => {
    const agent = createAgent();
    render(createElement(StartOver));
    expect(
      screen.getByRole("button", { name: "Start a new world" }),
    ).toBeTruthy();
    cleanup();

    render(createElement(OwnerGate));
    const labels = agent
      .snapshot()
      .filter((entry) => !entry.offPage && entry.component !== "more")
      .map((entry) => entry.label);
    expect(labels).toContain("Gateway token");
    expect(labels).toContain("Sign in");

    await act(async () => {
      const res = await agent.act({
        steps: [
          { ref: "Gateway token", action: "setValue", args: ["tok-123"] },
        ],
      });
      expect(res.error).toBeUndefined();
      expect(res.ok).toBe(true);
    });
    expect(screen.getByLabelText<HTMLInputElement>("Gateway token").value).toBe(
      "tok-123",
    );
  });

  it("asks confirmation before switching away from an active download", async () => {
    let abortFirst: (() => void) | undefined;
    const deleted: string[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const target = urlOf(input);
      if (target === "/setup/world" && init?.method === "DELETE") {
        deleted.push("DELETE");
        abortFirst?.();
        return Promise.resolve(Response.json({ ok: true }));
      }
      if (target === "/setup/world" && init?.method === "POST") {
        return new Promise<Response>((_resolve, reject) => {
          abortFirst = () => reject(new DOMException("Aborted", "AbortError"));
          init.signal?.addEventListener("abort", () => abortFirst?.());
        });
      }
      return Promise.resolve(Response.json({ progress: null }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const starter: WorldOption = {
      id: "starter",
      downloaded: true,
      title: "Start from scratch",
      description: "Empty starter world.",
      systemAgent: "arona",
      characters: [],
      groups: [],
      defaultCast: [],
    };
    const remote: WorldOption = {
      id: "kivotos",
      downloaded: false,
      title: "Kivotos",
      description: "Students and clubs.",
      systemAgent: "arona",
      characters: [],
      groups: [],
      defaultCast: [],
    };

    render(
      createElement(SetupGuide, {
        status: makeStatus({ worlds: [remote, starter] }),
      }),
    );
    for (let beat = 0; beat < 3; beat++) press("Advance introduction");

    fireEvent.click(screen.getByRole("button", { name: /Kivotos/ }));
    expect(
      screen
        .getByRole("button", { name: /Start from scratch/ })
        .getAttribute("aria-disabled"),
    ).not.toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /Start from scratch/ }));
    expect(screen.getByText("Switch world?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(deleted).toEqual(["DELETE"]);
      expect(
        screen
          .getByRole("button", { name: /Start from scratch/ })
          .getAttribute("aria-pressed"),
      ).toBe("true");
    });
  });

  it.each(["new", "saved"])(
    "takes the bundled starter directly to provider setup with a %s key",
    async (keyMode) => {
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          Response.json({ ok: true }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const status = makeStatus({
        worlds: [
          {
            ...WORLD_WITH_DEFAULT,
            id: "starter",
            title: "Starter",
            bundled: true,
            characters: [],
          },
        ],
      });
      render(
        createElement(SetupGuide, {
          status:
            keyMode === "saved"
              ? { ...status, savedKey: status.providers[0] }
              : status,
        }),
      );
      for (let beat = 0; beat < 3; beat++) press("Advance introduction");
      press("Starter");
      next();
      if (keyMode === "new") {
        expect(screen.queryByLabelText(/API key/)).toBeNull();
        expect(
          screen
            .getByRole("button", { name: "Start" })
            .hasAttribute("disabled"),
        ).toBe(true);
        press("Skip for now");
        expect(screen.getByText("Characters can't think yet")).toBeTruthy();
        press("Add a key instead");
        const openRouter = screen.getByRole("radio", { name: "OpenRouter" });
        const openRP = screen.getByRole("radio", { name: "OpenRP" });
        expect(openRouter.getAttribute("aria-checked")).toBe("false");
        expect(openRP.getAttribute("aria-checked")).toBe("false");
        fireEvent.click(openRouter);
        fireEvent.change(screen.getByLabelText("OpenRouter API key"), {
          target: { value: "router-key" },
        });
        fireEvent.click(openRP);
        expect(
          (screen.getByLabelText("OpenRP API key") as HTMLInputElement).value,
        ).toBe("");
        const result = await createAgent().act({
          steps: [
            { ref: "OpenRP API key", action: "setValue", args: ["test-key"] },
          ],
        });
        expect(result.ok).toBe(true);
      } else {
        expect(screen.getByText("Your OpenRP key is saved")).toBeTruthy();
      }
      press("Start");
      await waitFor(() => {
        const setupCall = fetchMock.mock.calls.find(
          ([url]) => urlOf(url) === "/setup",
        );
        expect(bodyJson(setupCall?.[1])).toEqual({
          world: "starter",
          cast: [],
          ...(keyMode === "new"
            ? { key: { provider: "openrp", value: "test-key" } }
            : {}),
        });
      });
    },
  );
});
