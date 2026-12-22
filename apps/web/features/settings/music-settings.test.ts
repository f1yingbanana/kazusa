// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MusicLibraryResponse } from "@kazusa/client";
import { withNuqsTestingAdapter } from "nuqs/adapters/testing";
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
import { createAgent } from "@/ui/agent";

const mocks = vi.hoisted(() => {
  const model: { current?: string | undefined } = {};
  return {
    library: vi.fn(),
    edit: vi.fn(),
    upload: vi.fn(),
    error: vi.fn(),
    load: vi.fn(),
    play: vi.fn(),
    model,
  };
});
vi.mock("@/lib/source/music/http", () => ({
  MUSIC_KEY: "music",
  MUSIC_LIBRARY_KEY: "library",
  fetchMusicLibrary: () => mocks.library(),
  editMusic: (change: unknown) => mocks.edit(change),
  uploadTrack: (...args: unknown[]) => mocks.upload(...args),
}));
vi.mock("@/lib/music/player", () => ({ loadTrack: mocks.load }));
vi.mock("@/lib/voice/player", () => ({
  playVoice: mocks.play,
  stopVoice: vi.fn(),
}));
vi.mock("@/hooks/use-access", () => ({
  useAccess: () => ({ canManage: true }),
}));
vi.mock("@/lib/source/provider", () => ({
  useSources: () => ({ resolved: { models: "live" } }),
}));
vi.mock("@/hooks/use-providers", () => ({
  useProviderLabel: () => (id: string) => id,
}));
vi.mock("@/hooks/use-model-roles", () => ({
  useDecisionModels: () => ({
    data: {
      current: mocks.model.current,
      options: [
        {
          ref: "typesafe/jev",
          provider: "typesafe",
          name: "Jev",
          available: true,
        },
      ],
    },
  }),
}));
vi.mock("@/ui/toast", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: mocks.error }),
}));

import { musicLabel, MusicSettings, trackCount } from "./music-settings";

const LIBRARY: MusicLibraryResponse = {
  on: true,
  visitors: false,
  moods: [
    {
      name: "cozy",
      when: "Warm and slow.",
      tracks: [{ name: "1", url: "/kazusa/music/track?a", bytes: 1_400_000 }],
    },
  ],
  misreads: [{ name: "spy-thriller", when: "Slinky bass.", tracks: [] }],
};
const agent = createAgent();
const act = async (ref: string, action: string, args?: string[]) => {
  const result = await agent.act({
    steps: [{ ref, action, ...(args ? { args } : {}) }],
  });
  expect(result.error).toBeUndefined();
};

const open = async () => {
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(
        withNuqsTestingAdapter(),
        null,
        createElement(MusicSettings),
      ),
    ),
  );
  await screen.findByText("Cozy");
};

// What jsdom leaves out and popups need.
beforeAll(() => {
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.checkVisibility = () => true;
  document.head.append(
    Object.assign(document.createElement("style"), {
      textContent: "[popover] { display: block !important }",
    }),
  );
});

describe("MusicSettings", () => {
  beforeEach(() => {
    for (const mock of [
      mocks.library,
      mocks.edit,
      mocks.upload,
      mocks.error,
      mocks.load,
      mocks.play,
    ])
      mock.mockReset();
    mocks.model.current = "typesafe/jev";
    mocks.library.mockResolvedValue(LIBRARY);
    mocks.edit.mockResolvedValue(LIBRARY);
    mocks.upload.mockResolvedValue(LIBRARY);
  });
  afterEach(cleanup);

  it("shows the model, and each mood with how many tracks it has", async () => {
    await open();
    expect(screen.getByText("Jev · typesafe")).toBeTruthy();
    expect(screen.getByText("1 track")).toBeTruthy();
    expect(screen.getByText("Spy thriller")).toBeTruthy();
    expect(screen.getByText("No tracks, never plays")).toBeTruthy();
  });

  it("says scenes are silent without a model, unless music is off", async () => {
    mocks.model.current = undefined;
    await open();
    expect(screen.getByText("Scenes are silent right now")).toBeTruthy();
    cleanup();
    mocks.library.mockResolvedValue({ ...LIBRARY, on: false });
    await open();
    expect(screen.queryByText("Scenes are silent right now")).toBeNull();
  });

  it("turns music off", async () => {
    await open();
    fireEvent.click(screen.getByRole("switch", { name: "Scene music" }));
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith({
      action: "settings",
      on: false,
    });
  });

  it("saves a description when it is left, and never an empty one", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Cozy/ }));
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Description",
    });
    fireEvent.input(field, { target: { value: "  " } });
    fireEvent.blur(field);
    expect(field.value).toBe("Warm and slow.");
    expect(mocks.edit).not.toHaveBeenCalled();
    fireEvent.input(field, { target: { value: "Tea by the fire." } });
    fireEvent.blur(field);
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith({
      action: "describe",
      kind: "moods",
      name: "cozy",
      when: "Tea by the fire.",
    });
  });

  it("plays a track until it ends", async () => {
    let end = (_ended: boolean) => {};
    mocks.load.mockResolvedValue(new Blob());
    mocks.play.mockImplementation(
      (_clip: Blob, onStart: (seconds: number) => void) => {
        onStart(90);
        return new Promise<boolean>((resolve) => (end = resolve));
      },
    );
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Cozy/ }));
    await act("Play Cozy, Track 1", "press");
    await screen.findByRole("button", { name: "Stop Cozy, Track 1" });
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
      "/kazusa/music/track?a",
      expect.any(AbortSignal),
    );
    end(true);
    await screen.findByRole("button", { name: "Play Cozy, Track 1" });
  });

  it("says when a track can't be played", async () => {
    mocks.load.mockRejectedValue(new Error("No track (404)."));
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Cozy/ }));
    await act("Play Cozy, Track 1", "press");
    await vi.waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Couldn't play that track"),
    );
    expect(
      screen.getByRole("button", { name: "Play Cozy, Track 1" }),
    ).toBeTruthy();
  });

  it("asks before it removes a track", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Cozy/ }));
    await act("Remove Cozy, Track 1", "press");
    expect(mocks.edit).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith({
      action: "remove-track",
      name: "cozy",
      track: "1",
    });
  });

  it("adds a mood by name, not one there is", async () => {
    await open();
    await act("New mood", "press");
    fireEvent.input(await screen.findByLabelText("Name"), {
      target: { value: "Spy thriller" },
    });
    fireEvent.input(screen.getByLabelText("Description"), {
      target: { value: "Drums. Fireworks." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(
      await screen.findByText("There is already one by that name."),
    ).toBeTruthy();
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "Summer Festival" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith({
      action: "describe",
      kind: "moods",
      name: "summer-festival",
      when: "Drums. Fireworks.",
    });
  });

  it("says why a change didn't take", async () => {
    await open();
    mocks.edit.mockRejectedValue(new Error("No room."));
    fireEvent.click(
      screen.getByRole("switch", { name: "Pick for visitors too" }),
    );
    await vi.waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Couldn't change the music", {
        description: "No room.",
      }),
    );
  });
});

describe("labels", () => {
  it("reads names as words", () => {
    expect(musicLabel("spy-thriller")).toBe("Spy thriller");
    expect(musicLabel("2")).toBe("Track 2");
    expect(trackCount(0)).toBe("No tracks, never plays");
    expect(trackCount(3)).toBe("3 tracks");
  });
});
