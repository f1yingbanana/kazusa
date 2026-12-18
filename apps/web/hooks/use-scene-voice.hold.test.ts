// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SceneLine } from "@/lib/scene/state";

const mocks = vi.hoisted(() => {
  const lines: Record<string, SceneLine | undefined> = {};
  return {
    lines,
    events: [] as { chatId: string; on: boolean }[],
    speak: vi.fn(),
    play: vi.fn(),
    stop: vi.fn(),
  };
});

vi.mock("@/lib/live/scene-state", () => ({
  useSceneLine: (chatId: string) => mocks.lines[chatId],
  applySceneEvent: (chatId: string, event: { type: string; on: boolean }) => {
    if (event.type === "voicing") mocks.events.push({ chatId, on: event.on });
  },
}));
vi.mock("@/lib/source/provider", () => ({
  useSources: () => ({ player: { id: "sensei" } }),
}));
vi.mock("./use-voice", () => ({
  useVoiceCast: () => CAST,
}));
vi.mock("@/lib/source/voice/http", () => ({
  speakLine: (...args: unknown[]) => mocks.speak(...args),
}));
vi.mock("@/lib/voice/player", () => ({
  playVoice: (...args: unknown[]) => mocks.play(...args),
  stopVoice: () => mocks.stop(),
}));

const CAST = { ids: new Set(["akane", "mutsuki"]), auto: true };
import { useSceneVoice, VOICE_WAIT_MS } from "./use-scene-voice";

const said = (speakerId: string, text: string): SceneLine => ({
  speakerId,
  speakerName: speakerId,
  kind: "speech",
  text,
  cutOff: false,
  shownAt: 1_000,
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("useSceneVoice holding the talk", () => {
  beforeEach(() => {
    mocks.lines = {};
    mocks.events = [];
    mocks.speak.mockReset();
    mocks.play.mockReset();
    mocks.stop.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("holds the talk while a line is fetched and heard, then lets go", async () => {
    let finish = (_ended: boolean) => {};
    mocks.speak.mockResolvedValue(new Blob(["x"]));
    mocks.play.mockImplementation(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    mocks.lines.a = said("akane", "Good morning.");
    renderHook(() => useSceneVoice("a"));
    expect(mocks.events).toEqual([{ chatId: "a", on: true }]);
    await flush();
    expect(mocks.play).toHaveBeenCalledOnce();
    finish(true);
    await flush();
    expect(mocks.events).toEqual([
      { chatId: "a", on: true },
      { chatId: "a", on: false },
    ]);
  });

  it("lets go of the talk it held when another opens, and holds that one for its own line", async () => {
    mocks.speak.mockResolvedValue(new Blob(["x"]));
    mocks.play.mockImplementation(() => new Promise<boolean>(() => {}));
    mocks.lines.a = said("akane", "Good morning.");
    mocks.lines.b = said("mutsuki", "Hi hi!");
    const { rerender } = renderHook(({ id }) => useSceneVoice(id), {
      initialProps: { id: "a" },
    });
    await flush();
    rerender({ id: "b" });
    await flush();
    expect(mocks.stop).toHaveBeenCalled();
    expect(mocks.events).toEqual([
      { chatId: "a", on: true },
      { chatId: "a", on: false },
      { chatId: "b", on: true },
    ]);
  });

  it("moves on without a voice that isn't made in time", async () => {
    vi.useFakeTimers();
    mocks.speak.mockImplementation(
      (_payload: unknown, signal: AbortSignal) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(undefined)),
        ),
    );
    mocks.lines.a = said("akane", "Good morning.");
    renderHook(() => useSceneVoice("a"));
    expect(mocks.events).toEqual([{ chatId: "a", on: true }]);
    await vi.advanceTimersByTimeAsync(VOICE_WAIT_MS);
    expect(mocks.play).not.toHaveBeenCalled();
    expect(mocks.events.at(-1)).toEqual({ chatId: "a", on: false });
  });
});
