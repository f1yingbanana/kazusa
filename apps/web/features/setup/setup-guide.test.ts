// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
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
import { render } from "@/lib/i18n/testing";
import type { SetupStatus, WorldOption } from "@/lib/setup/setup";
import { resetPreferences } from "@/lib/state/preferences-store";
import { createAgent } from "@/ui/agent";
import { AccessGate } from "./access-gate";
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

const WORLD_WITH_DEFAULT: WorldOption = {
  id: "kivotos",
  downloaded: true,
  title: "Kivotos",
  description: "Students and clubs.",
  systemAgent: "arona",
  groupNames: {
    sweets: "After-School Sweets Club",
    trinity: "Trinity General School",
  },
  groups: [
    {
      field: "groups",
      groups: [
        { name: "After-School Sweets Club", ids: ["airi", "kazusa"] },
        { name: "Trinity General School", ids: ["airi", "kazusa", "hifumi"] },
      ],
    },
  ],
  defaultCast: ["airi", "kazusa"],
  defaultUserCharacter: "kazusa",
  characters: [
    {
      id: "airi",
      name: "Airi Kurimura",
      summary: "Loves mint-chocolate ice cream.",
      groups: ["sweets", "trinity"],
      aliases: ["mint"],
    },
    {
      id: "hifumi",
      name: "Hifumi Ajitani",
      summary: "Admires Peroro-sama.",
      groups: ["trinity"],
    },
    {
      id: "kazusa",
      name: "Kazusa Kyouyama",
      summary: "Cool and aloof sweets club member.",
      groups: ["sweets", "trinity"],
    },
  ],
};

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
    preset: null,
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
  it("removes the time step, pre-selects defaultUserCharacter, and submits play as defaultUserCharacter", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (urlOf(input) === "/setup") {
          return Response.json({ ok: true });
        }
        return Response.json({ chats: [] });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(createElement(SetupGuide, { status: makeStatus(), intro: false }));

    // Step 1: World (initially 2 steps until a world with a cast is chosen)
    expect(
      screen
        .getByRole("button", { name: "World" })
        .getAttribute("aria-current"),
    ).toBe("step");
    expect(screen.queryByRole("button", { name: "Onstage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Time" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    expect(screen.getByRole("button", { name: "Characters" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2: Characters (CastPicker with shared ClubGroupItem + Character Card)
    expect(screen.getByText("Who starts active?")).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Show people in After-School Sweets Club",
      }),
    ).toBeTruthy();
    expect(screen.queryByText("2/2")).toBeNull();
    expect(
      screen.getByRole("region", { name: "Airi Kurimura" }).textContent,
    ).toContain("Loves mint-chocolate ice cream.");

    // Preview Hifumi by expanding Trinity General School and clicking her row, then toggle via card button.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Show people in Trinity General School",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Hifumi Ajitani" }));
    expect(
      screen.getByRole("region", { name: "Hifumi Ajitani" }).textContent,
    ).toContain("Admires Peroro-sama.");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("3 characters selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("0 characters selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recommended" }));
    expect(screen.getByText("2 characters selected")).toBeTruthy();

    // Toggle Trinity General School group via its + button.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Select Trinity General School",
      }),
    );
    expect(screen.getByText("3 characters selected")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3: Your role (pre-selected to world.defaultUserCharacter = kazusa)
    expect(screen.getByText("Choose your role")).toBeTruthy();
    const kazusaCard = screen.getByRole("region", {
      name: "Kazusa Kyouyama",
    });
    expect(kazusaCard.textContent).toContain(
      "Cool and aloof sweets club member.",
    );
    expect(kazusaCard.textContent).toContain(
      "After-School Sweets Club · Trinity General School",
    );

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 4: Connect a model provider (skip key)
    expect(screen.getByText("Connect a model provider")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Skip for now",
      }),
    );
    expect(screen.getByText("Characters can't think yet")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/setup",
        expect.objectContaining({ method: "POST" }),
      );
    });
    const setupCall = fetchMock.mock.calls.find(
      ([url]) => urlOf(url) === "/setup",
    );
    const body = bodyJson<{
      world: string;
      cast: string[];
      play?: string;
      startAt?: string;
    }>(setupCall?.[1]);
    expect(body.world).toBe("kivotos");
    expect(body.cast.sort()).toEqual(["airi", "hifumi", "kazusa"]);
    expect(body.play).toBe("kazusa");
    expect(body.startAt).toBeUndefined();
  });

  it("applies defaultUserCharacter after downloading a fresh world", async () => {
    const undownloaded: WorldOption = {
      id: "kivotos",
      downloaded: false,
      title: "Kivotos",
      description: "Students and clubs.",
      systemAgent: "arona",
      characters: [],
      groups: [],
      defaultCast: [],
    };
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (urlOf(input) === "/setup/world") {
          return Response.json(WORLD_WITH_DEFAULT);
        }
        if (urlOf(input) === "/setup") {
          return Response.json({ ok: true });
        }
        return Response.json({ progress: null });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [undownloaded],
          savedKey: { id: "openrp", label: "OpenRP" },
        }),
      }),
    );

    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Continue" })
          .hasAttribute("disabled"),
      ).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      screen.getByRole("region", { name: "Kazusa Kyouyama" }),
    ).toBeTruthy();

    // Switch to Observer and verify play is omitted on submit.
    fireEvent.click(screen.getByRole("option", { name: /Observer/ }));
    expect(screen.getByRole("region", { name: "Observer" })).toBeTruthy();

    // The key is saved: no model step, the role is the last.
    expect(screen.queryByRole("button", { name: /Model/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => {
      const setupCall = fetchMock.mock.calls.find(
        ([url]) => urlOf(url) === "/setup",
      );
      expect(setupCall).toBeTruthy();
      const body = bodyJson<{ play?: string; key?: unknown }>(setupCall?.[1]);
      expect(body.play).toBeUndefined();
      expect(body.key).toBeUndefined();
    });
  });

  it("opens on a world picked before the guide and downloads it unasked", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (urlOf(input) === "/setup/world")
          return Response.json(WORLD_WITH_DEFAULT);
        return Response.json({ progress: null });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [
            {
              ...WORLD_WITH_DEFAULT,
              downloaded: false,
              characters: [],
              groups: [],
              defaultCast: [],
            },
          ],
          preset: WORLD_WITH_DEFAULT.id,
        }),
      }),
    );
    await waitFor(() => {
      const download = fetchMock.mock.calls.find(
        ([url]) => urlOf(url) === "/setup/world",
      );
      expect(bodyJson<{ id: string }>(download?.[1])).toEqual({
        id: WORLD_WITH_DEFAULT.id,
      });
    });
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Continue" })
          .hasAttribute("disabled"),
      ).toBe(false);
    });
    expect(screen.getByRole("button", { name: "Characters" })).toBeTruthy();
  });

  it("still offers the other worlds when the one it was given is gone", async () => {
    const given = "https://openrp.ai/worlds/harbor";
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (urlOf(input) !== "/setup/world" || init?.method !== "POST")
          return Response.json({ progress: null });
        const { id } = bodyJson<{ id: string }>(init);
        asked.push(id);
        return id === given
          ? Response.json({ error: "That world is gone." }, { status: 502 })
          : Response.json(WORLD_WITH_DEFAULT);
      }),
    );
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [{ ...WORLD_WITH_DEFAULT, downloaded: false }],
          preset: given,
        }),
      }),
    );
    await screen.findByText("That world is gone.");
    fireEvent.click(screen.getByRole("radio", { name: "Kivotos" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Continue" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(asked).toEqual([given, WORLD_WITH_DEFAULT.id]);
    expect(screen.queryByText("That world is gone.")).toBeNull();
  });

  it("draws a pattern where a cover won't load", () => {
    const cover = "https://harbor.example/cover.webp";
    const { container } = render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({ worlds: [{ ...WORLD_WITH_DEFAULT, cover }] }),
      }),
    );
    fireEvent.error(container.querySelector(`img[src="${cover}"]`)!);
    expect(container.querySelector(`img[src="${cover}"]`)).toBeNull();
    expect(screen.getByRole("radio", { name: "Kivotos" })).toBeTruthy();
  });

  it("says why Start failed when a key saved already leaves no key step", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        urlOf(input) === "/setup"
          ? Response.json(
              { error: "The world couldn't be read." },
              { status: 500 },
            )
          : Response.json({ progress: null }),
      ),
    );
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          savedKey: { id: "openrp", label: "OpenRP" },
        }),
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    expect(await screen.findByText("The world couldn't be read.")).toBeTruthy();
  });

  it("asks again when a proxy in front cuts the download off", async () => {
    let asked = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        if (urlOf(input) === "/setup/world") {
          asked += 1;
          // The tunnel's own page, not Kazusa's JSON.
          return asked === 1
            ? new Response("A timeout occurred", { status: 524 })
            : Response.json(WORLD_WITH_DEFAULT);
        }
        return Response.json({ progress: null });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [
            {
              ...WORLD_WITH_DEFAULT,
              downloaded: false,
              characters: [],
              groups: [],
              defaultCast: [],
            },
          ],
          preset: WORLD_WITH_DEFAULT.id,
        }),
      }),
    );
    await vi.waitFor(() => expect(asked).toBe(1));
    await vi.advanceTimersByTimeAsync(2_000);
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Continue" })
          .hasAttribute("disabled"),
      ).toBe(false);
    });
    expect(asked).toBe(2);
    expect(screen.queryByText(/Download failed/)).toBeNull();
    vi.useRealTimers();
  });

  it("keeps the world's system agent in the cast, whatever is cleared", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ progress: null })),
    );
    const arona = {
      id: "arona",
      name: "ARONA",
      summary: "The Shittim Chest's OS.",
      groups: ["schale"],
    };
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [
            {
              ...WORLD_WITH_DEFAULT,
              characters: [...WORLD_WITH_DEFAULT.characters, arona],
              defaultCast: [...WORLD_WITH_DEFAULT.defaultCast, "arona"],
            },
          ],
        }),
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("3 characters selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("1 character selected")).toBeTruthy();
    if (!screen.queryByRole("button", { name: "ARONA" }))
      fireEvent.click(
        screen.getByRole("button", { name: "Show people in schale" }),
      );
    // Focusable while disabled, as ui-sdk's buttons are: clicking does nothing.
    const fixed = screen.getByRole("button", {
      name: "ARONA is always active",
    });
    expect(fixed.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(fixed);
    expect(screen.getByText("1 character selected")).toBeTruthy();
  });

  it("lets an agent inspect and operate SetupGuide controls", async () => {
    const agent = createAgent();
    render(createElement(SetupGuide, { status: makeStatus(), intro: false }));

    const checkLabels = () => {
      const entries = agent
        .snapshot()
        .filter((entry) => !entry.offPage && entry.component !== "more");
      for (const entry of entries) {
        expect(entry.label).toBeTruthy();
      }
      return entries.map((entry) => entry.label);
    };

    expect(checkLabels()).toContain("World");
    const chooseWorld = await agent.act({
      steps: [
        { ref: "World", action: "setValue", args: ["kivotos"] },
        { ref: "Continue", action: "press" },
      ],
    });
    expect(chooseWorld.error).toBeUndefined();
    expect(chooseWorld.ok).toBe(true);

    const castLabels = checkLabels();
    expect(castLabels).toContain("Search characters and groups");
    expect(castLabels).toContain("Remove After-School Sweets Club");
    expect(castLabels).toContain("Remove Airi Kurimura");

    const toggleMember = await agent.act({
      steps: [
        { ref: "Remove Airi Kurimura", action: "press" },
        { ref: "Continue", action: "press" },
      ],
    });
    expect(toggleMember.error).toBeUndefined();
    expect(toggleMember.ok).toBe(true);

    const playLabels = checkLabels();
    expect(playLabels).toContain("Who to play");
    const pickObserver = await agent.act({
      steps: [
        { ref: "Who to play", action: "setValue", args: [":observer"] },
        { ref: "Continue", action: "press" },
      ],
    });
    expect(pickObserver.error).toBeUndefined();
    expect(pickObserver.ok).toBe(true);

    const keyLabels = checkLabels();
    expect(keyLabels).toContain("Model provider");
    expect(keyLabels).toContain("OpenRP API key");
    const enterKey = await agent.act({
      steps: [
        { ref: "Model provider", action: "setValue", args: ["openrouter"] },
        { ref: "OpenRouter API key", action: "setValue", args: ["sk-or-test"] },
      ],
    });
    expect(enterKey.error).toBeUndefined();
    expect(enterKey.ok).toBe(true);
    expect(
      screen.getByLabelText<HTMLInputElement>("OpenRouter API key").value,
    ).toBe("sk-or-test");
  });

  it("renders StartOver and AccessGate with accessible controls", async () => {
    const agent = createAgent();
    render(createElement(StartOver));
    expect(
      screen.getByRole("button", { name: "Start a new world" }),
    ).toBeTruthy();
    cleanup();

    render(createElement(AccessGate, { setup: true }));
    const labels = agent
      .snapshot()
      .filter((entry) => !entry.offPage && entry.component !== "more")
      .map((entry) => entry.label);
    expect(labels).toContain("Gateway token");
    expect(labels).toContain("Enter");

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
        intro: false,
        status: makeStatus({ worlds: [remote, starter] }),
      }),
    );

    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    expect(
      screen
        .getByRole("radio", { name: /Start from scratch/ })
        .getAttribute("aria-disabled"),
    ).not.toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: /Start from scratch/ }));
    expect(screen.getByText("Switch world?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(deleted).toEqual(["DELETE"]);
      expect(
        screen
          .getByRole("radio", { name: /Start from scratch/ })
          .getAttribute("aria-checked"),
      ).toBe("true");
    });
  });

  it("opens a world's file, and asks before using what it would run", async () => {
    const opened: WorldOption = {
      ...WORLD_WITH_DEFAULT,
      id: "file",
      title: "My harbor",
      characters: [],
      groups: [],
      defaultCast: [],
      systemAgent: "amy",
      file: { commit: "a1b2", savedAt: "2026-12-24T15:30:00.000Z" },
    };
    let failure: unknown = {
      error: "",
      about: { problem: "newer", version: "0.12.0", here: "0.11.0" },
    };
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.startsWith("/setup/file"))
          return Response.json(failure ?? { received: 4 });
        if (url === "/setup/world")
          return Response.json(
            JSON.stringify(bodyJson(init)).includes('"file"')
              ? opened
              : WORLD_WITH_DEFAULT,
          );
        if (url === "/setup")
          return Response.json(
            { error: "Raw", about: { problem: "replaced" } },
            { status: 409 },
          );
        return Response.json({ progress: null });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({ savedKey: { id: "openrp", label: "OpenRP" } }),
      }),
    );
    const choose = async () => {
      fireEvent.click(screen.getByRole("radio", { name: "From a file" }));
      await screen.findByRole("button", { name: "Choose file" });
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [new File(["game"], "My harbor.kazusa")] },
      });
    };
    await choose();
    expect(await screen.findByText(/0\.12\.0/)).toBeTruthy();
    // It can be chosen again.
    expect(screen.queryByRole("radio", { name: "My harbor" })).toBeNull();

    failure = undefined;
    await choose();
    const trust = await screen.findByRole("checkbox");
    expect(trust.getAttribute("aria-checked")).toBe("false");
    // Another world takes its place, so it has to be chosen again.
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    await waitFor(() =>
      expect(screen.queryByRole("radio", { name: /My harbor/ })).toBeNull(),
    );
    await choose();
    await screen.findByRole("checkbox");
    // Its game goes on, so nobody is picked and nobody is played.
    expect(screen.queryByRole("button", { name: "Characters" })).toBeNull();
    expect(screen.getByText(/saved Dec 24, 2026/)).toBeTruthy();
    // Last, over what is said of it.
    expect(screen.getAllByRole("radio").at(-1)).toBe(
      screen.getByRole("radio", { name: /My harbor/ }),
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => {
      const start = fetchMock.mock.calls.find(
        ([url]) => urlOf(url) === "/setup",
      );
      expect(bodyJson(start?.[1])).toEqual({
        world: "file",
        cast: [],
        file: "a1b2",
        trusted: true,
      });
    });
    // Another page opened one meanwhile, so this one chooses again.
    expect(
      await screen.findByText(/^Another world was chosen on another page/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "My harbor" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it.each([
    [
      "another page chose a different one",
      { error: "Raw", about: { problem: "replaced" } },
      /^Another world was chosen on another page/,
    ],
    ["its download failed", { error: "No answer." }, "No answer."],
  ])("takes the same world again after %s", async (_, failure, said) => {
    let answer: unknown = failure;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        urlOf(input) === "/setup/world"
          ? Response.json(answer, { status: answer === failure ? 500 : 200 })
          : Response.json({ progress: null }),
      ),
    );
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [{ ...WORLD_WITH_DEFAULT, downloaded: false }],
        }),
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    await screen.findByText(said);
    answer = WORLD_WITH_DEFAULT;
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.queryByText(said)).toBeNull();
  });

  it.each([
    ["picking a world", false],
    ["Start, with a key typed in", true],
  ])("offers the world another page set up, after %s", async (_, atStart) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        if (url === "/setup" || url === "/setup/world")
          return Response.json(
            { error: "Raw", about: { problem: "set-up" } },
            { status: 409 },
          );
        // It is still starting.
        if (url.includes("chats")) return new Response(null, { status: 502 });
        return Response.json({ progress: null });
      }),
    );
    render(
      createElement(SetupGuide, {
        intro: false,
        status: makeStatus({
          worlds: [
            {
              ...WORLD_WITH_DEFAULT,
              downloaded: atStart,
              characters: [],
              defaultCast: [],
            },
          ],
        }),
      }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    if (atStart) {
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.input(await screen.findByLabelText("OpenRP API key"), {
        target: { value: "key" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
    }
    expect(await screen.findByText("A world is already set up.")).toBeTruthy();
    expect(screen.queryByText("Raw")).toBeNull();
    // Nothing to go on with here, and nothing wrong with the key.
    expect(screen.queryByRole("button", { name: /Start|Continue/ })).toBeNull();
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    expect(
      await screen.findByText("This usually takes about 2 minutes."),
    ).toBeTruthy();
  });

  it("shows a busy status instead of an indeterminate progress bar while starting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ ok: true }))),
    );

    const { container } = render(
      createElement(SetupGuide, { status: makeStatus(), intro: false }),
    );

    fireEvent.click(screen.getByRole("radio", { name: /Kivotos/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Skip for now",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => {
      expect(screen.getByText("Start building your world")).toBeTruthy();
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
    const status = within(container).getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.querySelector("canvas")).toBeTruthy();
  });
});
