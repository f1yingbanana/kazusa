// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { SWRConfig } from "swr";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySceneEvent,
  openScene,
  useSceneStore,
} from "@/lib/live/scene-state";
import { HOLD_MS, LULL_MS, MISREAD_CHANCE } from "@/lib/music/score";
import {
  resetPreferences,
  setMusicVolume,
} from "@/lib/state/preferences-store";

const mocks = vi.hoisted(() => ({
  music: vi.fn(),
  mood: vi.fn(),
  misread: vi.fn(),
  play: vi.fn(),
  stop: vi.fn(),
  cut: vi.fn(),
  left: vi.fn(),
}));
vi.mock("@/lib/source/music/http", () => ({
  MUSIC_KEY: "kazusa/music",
  fetchMusic: () => mocks.music(),
  fetchMood: (id: string) => mocks.mood(id),
  fetchMisread: (id: string) => mocks.misread(id),
}));
vi.mock("@/lib/music/player", () => ({
  playTrack: (...args: unknown[]) => mocks.play(...args),
  stopTrack: () => mocks.stop(),
  trackLeft: () => mocks.left(),
  playCutIn: (clip: unknown) => mocks.cut(clip),
  stopCutIn: vi.fn(),
  loadTrack: (url: string) => Promise.resolve(url),
  setMusicVolume: vi.fn(),
  duckMusic: vi.fn(),
}));

import { useSceneMusic } from "./use-scene-music";

const CHAT = "huddle:1";
let sequence = 0;

const say = (text = "Yeah, it's dead.") => {
  sequence += 1;
  const id = `m${sequence}`;
  act(() =>
    applySceneEvent(CHAT, {
      type: "message",
      at: Date.now(),
      message: {
        id,
        chatId: CHAT,
        sequence,
        senderId: "midori",
        senderName: "Midori",
        text,
        timestamp: 0,
        createdAt: 0,
      } as never,
    }),
  );
  return id;
};
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const open = async () => {
  openScene({
    chatId: CHAT,
    playerId: "sensei",
    slots: 5,
    members: ["midori"],
    messages: [],
  } as never);
  const view = renderHook(() => useSceneMusic(CHAT), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(
        SWRConfig,
        { value: { provider: () => new Map() } },
        children,
      ),
  });
  await pass(0);
  return view;
};

describe("useSceneMusic", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    resetPreferences();
    useSceneStore.setState({ scenes: {} });
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.music.mockResolvedValue({
      moods: { cozy: ["/cozy"], silly: ["/silly"] },
      misreads: { funeral: ["/funeral"] },
    });
    mocks.mood.mockResolvedValue({ cozy: 0.2, silly: 0.8 });
    mocks.misread.mockResolvedValue("funeral");
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("plays the talk's mood, judging again every few lines", async () => {
    await open();
    const first = say();
    await pass(0);
    expect(mocks.mood).toHaveBeenCalledExactlyOnceWith(first);
    expect(mocks.play).toHaveBeenCalledExactlyOnceWith(
      "/silly",
      expect.any(Function),
    );
    for (let line = 0; line < 3; line++) {
      await pass(4_000);
      say();
    }
    await pass(0);
    expect(mocks.mood).toHaveBeenCalledTimes(2);
    expect(mocks.play).toHaveBeenCalledOnce();
  });

  it("leaves in a lull, and the next line brings in what fits then", async () => {
    await open();
    say();
    await pass(HOLD_MS + LULL_MS);
    expect(mocks.stop).toHaveBeenCalledOnce();
    mocks.mood.mockResolvedValue({ cozy: 0.9, silly: 0.1 });
    say();
    await pass(0);
    expect(mocks.play).toHaveBeenLastCalledWith("/cozy", expect.any(Function));
  });

  it("carries on with the track it just left when the same mood is back", async () => {
    mocks.music.mockResolvedValue({
      moods: { silly: ["/silly/1", "/silly/2"] },
      misreads: {},
    });
    await open();
    say();
    await pass(HOLD_MS + LULL_MS);
    const [first] = mocks.play.mock.calls[0];
    mocks.left.mockReturnValue(first);
    say();
    await pass(0);
    expect(mocks.play).toHaveBeenCalledTimes(2);
    expect(mocks.play).toHaveBeenLastCalledWith(first, expect.any(Function));
  });

  it("starts another track with the next line once one has ended", async () => {
    await open();
    say();
    await pass(0);
    (mocks.play.mock.calls[0][1] as () => void)();
    await pass(4_000);
    say();
    await pass(0);
    expect(mocks.play).toHaveBeenCalledTimes(2);
  });

  it("cuts in with a misread line's track once the line has been said", async () => {
    await open();
    vi.mocked(Math.random).mockReturnValue(MISREAD_CHANCE - 0.001);
    const id = say();
    await pass(0);
    expect(mocks.misread).toHaveBeenCalledExactlyOnceWith(id);
    expect(mocks.cut).not.toHaveBeenCalled();
    await pass(10_000);
    expect(mocks.cut).toHaveBeenCalledExactlyOnceWith("/funeral");
  });

  it("waits for the voice before the punchline", async () => {
    await open();
    vi.mocked(Math.random).mockReturnValue(0);
    say();
    act(() =>
      applySceneEvent(CHAT, { type: "voicing", on: true, at: Date.now() }),
    );
    await pass(10_000);
    expect(mocks.cut).not.toHaveBeenCalled();
    act(() =>
      applySceneEvent(CHAT, { type: "voicing", on: false, at: Date.now() }),
    );
    await pass(100);
    expect(mocks.cut).toHaveBeenCalledOnce();
  });

  it("wastes the pull on a line that isn't funny alone", async () => {
    await open();
    vi.mocked(Math.random).mockReturnValue(0);
    mocks.misread.mockResolvedValue(undefined);
    say("I'll go get the tea.");
    await pass(10_000);
    expect(mocks.cut).not.toHaveBeenCalled();
  });

  it("asks nothing when music is off", async () => {
    setMusicVolume("off");
    vi.mocked(Math.random).mockReturnValue(0);
    await open();
    say();
    await pass(10_000);
    expect(mocks.mood).not.toHaveBeenCalled();
    expect(mocks.misread).not.toHaveBeenCalled();
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it("stops when the scene closes", async () => {
    const view = await open();
    say();
    await pass(0);
    view.unmount();
    expect(mocks.stop).toHaveBeenCalled();
  });
});
