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
import { DownloadProgress } from "./download-progress";
import { SetupGuide } from "./setup-guide";
import { StartOver } from "./start-over";

// The browser handles GSAP layout and word animation. Keep the description
// present in jsdom so the tests can exercise the picker state.
vi.mock("@/components/SplitText", () => ({
  default: ({ text }: { text: string }) => createElement("div", null, text),
}));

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
  startingGroups: [
    { name: "Foreclosure Task Force", ids: FORECLOSURE },
    { name: "Game Development Department", ids: GAME_DEVELOPMENT },
  ],
  defaultUserCharacter: "airi-kurimura",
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

describe("DownloadProgress", () => {
  it.each([
    [undefined, "Starting…"],
    [
      { stage: "preparing", percent: 0, startedAt: 0, updatedAt: 0 },
      "Getting ready…",
    ],
    [{ stage: "receiving", percent: 4, startedAt: 0, updatedAt: 1000 }, "4%"],
    [
      { stage: "receiving", percent: 25, startedAt: 0, updatedAt: 40000 },
      "25% · about 2 minutes left",
    ],
    [
      { stage: "checking", percent: 99, startedAt: 0, updatedAt: 40000 },
      "Unpacking…",
    ],
  ] as const)(
    "displays the upstream transfer status for %j",
    (download, expected) => {
      render(createElement(DownloadProgress, { title: "Kivotos", download }));
      expect(screen.getByRole("status").textContent).toContain(expected);
      const bar = screen.getByRole("progressbar", {
        name: "Downloading Kivotos",
      });
      expect(bar.getAttribute("aria-valuenow")).toBe(
        download && download.stage !== "preparing"
          ? String(download.percent)
          : null,
      );
    },
  );
});

describe("SetupGuide", () => {
  it("previews the hovered description and restores the selected one on exit", () => {
    const starter = {
      ...WORLD_WITH_DEFAULT,
      id: "starter",
      title: "Start from scratch",
      description: "An empty new world.",
      characters: [],
      bundled: true,
    };
    render(
      createElement(SetupGuide, {
        status: makeStatus({ worlds: [WORLD_WITH_DEFAULT, starter] }),
      }),
    );
    for (let beat = 0; beat < 3; beat++) press("Advance introduction");
    const newCard = screen.getByRole("button", { name: starter.title });
    fireEvent.pointerEnter(newCard);
    expect(screen.getByText(starter.description)).toBeTruthy();
    fireEvent.pointerLeave(newCard);
    expect(screen.queryByText(starter.description)).toBeNull();
    press("Kivotos");
    fireEvent.pointerEnter(newCard);
    expect(screen.getByText(starter.description)).toBeTruthy();
    fireEvent.pointerLeave(newCard);
    expect(screen.getByText(WORLD_WITH_DEFAULT.description)).toBeTruthy();
  });

  it("restores the keyboard preview after hovering another world", () => {
    const starter = {
      ...WORLD_WITH_DEFAULT,
      id: "starter",
      title: "Start from scratch",
      description: "An empty new world.",
      characters: [],
      bundled: true,
    };
    render(
      createElement(SetupGuide, {
        status: makeStatus({ worlds: [WORLD_WITH_DEFAULT, starter] }),
      }),
    );
    for (let beat = 0; beat < 3; beat++) press("Advance introduction");

    const newCard = screen.getByRole("button", { name: starter.title });
    act(() => newCard.focus());
    expect(screen.getByText(starter.description)).toBeTruthy();
    const kivotos = screen.getByRole("button", { name: "Kivotos" });
    fireEvent.pointerEnter(kivotos);
    expect(screen.getByText(WORLD_WITH_DEFAULT.description)).toBeTruthy();
    fireEvent.pointerLeave(kivotos);
    expect(screen.getByText(starter.description)).toBeTruthy();
  });

  it("renders an undownloaded world's artwork and ripple from its template data", () => {
    const world = {
      ...WORLD_WITH_DEFAULT,
      id: "custom-world",
      title: "Custom world",
      description: "A custom world preview.",
      downloaded: false,
      coverAppearance: {
        label: "Custom cover",
        effect: "ripple" as const,
        text: "[custom]",
        glow: "#aa5533",
      },
    };
    render(
      createElement(SetupGuide, { status: makeStatus({ worlds: [world] }) }),
    );
    for (let beat = 0; beat < 3; beat++) press("Advance introduction");
    const card = screen.getByRole("button", { name: "Custom cover" });
    expect(card.querySelector(".starter-wave-fallback")?.textContent).toContain(
      "[custom]",
    );
    expect(card.style.getPropertyValue("--world-glow")).toBe("#aa5533");
    fireEvent.pointerEnter(card);
    expect(screen.getByText(world.description)).toBeTruthy();
    expect(card.getAttribute("aria-pressed")).toBe("false");
    fireEvent.pointerLeave(card);
    expect(screen.queryByText(world.description)).toBeNull();
  });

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
      expect(screen.getByText(WORLD_WITH_DEFAULT.description)).toBeTruthy();
      expect(screen.getByText("Ready")).toBeTruthy();
      expect(
        screen
          .getByRole("button", { name: "World" })
          .getAttribute("aria-current"),
      ).toBe("step");
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Your role" })
          .disabled,
      ).toBe(true);
      next();
      await screen.findByRole(
        "heading",
        { name: "Who starts active" },
        { timeout: 4800 },
      );
      for (const id of FORECLOSURE) press("Add " + id);
      next();
      expect(
        screen.getByRole("option", { name: /Airi Kurimura/, selected: true }),
      ).toBeTruthy();
      if (observe) {
        fireEvent.click(screen.getByRole("option", { name: /Observer/ }));
      } else {
        fireEvent.click(
          screen.getByRole("option", { name: /Minori Yasumori/ }),
        );
      }
      expect(
        screen
          .getByRole("button", { name: "Your role" })
          .getAttribute("aria-current"),
      ).toBe("step");
      const completedCast = screen.getByRole("button", { name: "Characters" });
      expect(completedCast.querySelector("svg")).toBeTruthy();
      press("Characters");
      expect(
        screen.getByRole("button", { name: "← Back" }).parentElement
          ?.lastElementChild,
      ).toBe(screen.getByRole("button", { name: "Continue →" }));
      press("Clear");
      for (const id of GAME_DEVELOPMENT) press("Add " + id);
      next();
      expect(
        observe
          ? screen.getByRole("option", { name: /Observer/, selected: true })
          : screen.getByRole("region", { name: "Minori Yasumori" }),
      ).toBeTruthy();
      next();
      const startupStatus = screen.getByRole("status");
      expect(startupStatus.textContent).toBe("");
      press("Skip for now");
      press("Start");
      expect(screen.getAllByRole("status")).toContain(startupStatus);
      expect(startupStatus.textContent).toBe("start building your world...");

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
        await screen.findByRole("heading", {
          name: "start building your world...",
        }),
      ).toBeTruthy();
      expect(
        screen.queryByRole("navigation", { name: "Setup steps" }),
      ).toBeNull();
    },
  );

  it.each([true, false])(
    "keeps a custom cast on back navigation, with presets: %s",
    async (hasPresets) => {
      const world = {
        ...WORLD_WITH_DEFAULT,
        id: "another-world",
        startingGroups: hasPresets ? WORLD_WITH_DEFAULT.startingGroups : [],
        defaultCast: FORECLOSURE,
      };
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          Response.json({ ok: true }),
      );
      vi.stubGlobal("fetch", fetchMock);
      render(
        createElement(SetupGuide, { status: makeStatus({ worlds: [world] }) }),
      );
      for (let beat = 0; beat < 3; beat++) press("Advance introduction");
      press("Kivotos");
      next();
      expect(
        screen
          .getByRole("button", { name: "Recommended" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
      press("All");
      next();
      fireEvent.click(screen.getByRole("option", { name: /Observer/ }));
      press("← Back");
      expect(
        screen.getByRole("button", { name: "Clear" }).hasAttribute("disabled"),
      ).toBe(false);
      next();
      expect(
        screen.getByRole("option", { name: /Observer/, selected: true }),
      ).toBeTruthy();
      next();
      press("Skip for now");
      press("Start");
      await waitFor(() =>
        expect(
          bodyJson(
            fetchMock.mock.calls.find(([url]) => urlOf(url) === "/setup")?.[1],
          ),
        ).toEqual({ world: world.id, cast: world.characters.map((c) => c.id) }),
      );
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
    const card = screen.getByRole("button", { name: "Kivotos" });
    const progress = screen.getByRole("progressbar", {
      name: "Downloading Kivotos",
    });
    expect(card.contains(progress)).toBe(false);
    expect(card.parentElement?.contains(progress)).toBe(true);
    expect(screen.getByRole("button", { name: "Characters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Your role" })).toBeTruthy();
    expect(await screen.findByText("Network failed")).toBeTruthy();
    expect(screen.queryByText("Ready")).toBeNull();
    press("Retry");
    expect(await screen.findByText("Ready")).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Continue →" })
          .disabled,
      ).toBe(false),
    );
    next();
    expect(
      await screen.findByRole("button", { name: "All" }, { timeout: 4800 }),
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

  it("accepts only one Start activation before a deferred view transition begins", async () => {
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
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      Response.json({ error: "Try again" }, { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("CSS", { ...CSS, supports: () => true });
    const callbacks: (() => void)[] = [];
    const startViewTransition = vi.fn((options: { update: () => void }) => {
      const updateCallbackDone = new Promise<void>((resolve) => {
        callbacks.push(() => {
          options.update();
          resolve();
        });
      });
      return { finished: updateCallbackDone, updateCallbackDone };
    });
    const descriptor = Object.getOwnPropertyDescriptor(
      document,
      "startViewTransition",
    );
    try {
      render(
        createElement(SetupGuide, {
          status: { ...status, savedKey: status.providers[0] },
        }),
      );
      for (let beat = 0; beat < 3; beat++) press("Advance introduction");
      press("Starter");
      next();
      Object.defineProperty(document, "startViewTransition", {
        configurable: true,
        value: startViewTransition,
      });
      press("Start");
      press("Start");
      expect(startViewTransition).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
      await act(async () => callbacks[0]?.());
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Try again")).toBeTruthy();
      press("Start");
      expect(startViewTransition).toHaveBeenCalledTimes(2);
      await act(async () => callbacks[1]?.());
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      if (descriptor)
        Object.defineProperty(document, "startViewTransition", descriptor);
      else Reflect.deleteProperty(document, "startViewTransition");
      vi.unstubAllGlobals();
    }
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
      expect(screen.queryByText("Ready")).toBeNull();
      expect(screen.getByText(WORLD_WITH_DEFAULT.description)).toBeTruthy();
      expect(screen.getByRole("button", { name: "World" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Model" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Characters" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Your role" })).toBeNull();
      next();
      expect(
        screen
          .getByRole("button", { name: "Model" })
          .getAttribute("aria-current"),
      ).toBe("step");
      expect(
        screen.getByRole("button", { name: "← Back" }).parentElement
          ?.lastElementChild,
      ).toBe(screen.getByRole("button", { name: "Start" }));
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
