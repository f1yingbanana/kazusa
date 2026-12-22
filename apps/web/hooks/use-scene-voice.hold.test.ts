// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@kazusa/client";
import {
  applySceneEvent,
  openScene,
  useSceneStore,
} from "@/lib/live/scene-state";

const mocks = vi.hoisted(() => ({
  speak: vi.fn(),
  play: vi.fn(),
}));

vi.mock("@/lib/source/provider", () => ({
  useSources: () => ({ player: { id: "sensei" } }),
}));
vi.mock("./use-voice", () => ({ useVoiceCast: () => CAST }));
vi.mock("@/lib/source/voice/http", () => ({
  speakLine: (...args: unknown[]) => mocks.speak(...args),
}));
vi.mock("@/lib/voice/player", () => ({
  playVoice: (...args: unknown[]) => mocks.play(...args),
}));

const CAST = { ids: new Set(["akane", "mutsuki"]), auto: true };
import { useSceneVoice, VOICE_WAIT_MS } from "./use-scene-voice";

const first: ChatMessage = {
  id: "m1",
  requestId: "r1",
  sequence: 1,
  senderId: "akane",
  senderName: "Akane",
  text: "First.",
  timestamp: 1_000,
};
const second: ChatMessage = {
  ...first,
  id: "m2",
  requestId: "r2",
  sequence: 2,
  senderId: "mutsuki",
  senderName: "Mutsuki",
  text: "Next.",
  timestamp: 2_000,
};
const read = () => useSceneStore.getState().scenes.a;
const flush = () => act(async () => {});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("scene voice and caption synchronization", () => {
  beforeEach(() => {
    useSceneStore.setState({ scenes: {} });
    openScene({
      chatId: "a",
      playerId: "sensei",
      members: ["akane", "mutsuki"],
      slots: 5,
      messages: [first],
    });
    mocks.speak.mockReset();
    mocks.play.mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("prefetches the next line while the audible caption remains on the current one", async () => {
    const playback = deferred<boolean>();
    const clip = new Blob(["first"]);
    const nextClip = new Blob(["next"]);
    mocks.speak.mockResolvedValueOnce(clip).mockResolvedValueOnce(nextClip);
    mocks.play.mockImplementationOnce((_clip, { onPlaying }) => {
      onPlaying();
      return playback.promise;
    });
    renderHook(() => useSceneVoice("a"));
    await flush();
    expect(mocks.play.mock.calls[0][0]).toBe(clip);
    expect(read().voice).toBeDefined();

    act(() =>
      applySceneEvent("a", {
        type: "typing",
        typing: {
          senderId: second.senderId,
          isTyping: true,
          mode: "speaking",
          speech: { text: second.text, from: 2_000, until: 3_000 },
        },
        at: 2_000,
      }),
    );
    act(() =>
      applySceneEvent("a", { type: "message", message: second, at: 3_000 }),
    );
    await flush();
    expect(mocks.speak).toHaveBeenCalledTimes(2);
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(read().line?.messageId).toBe(first.id);

    playback.resolve(true);
    await flush();
    expect(read().line?.messageId).toBe(second.id);
    expect(mocks.play.mock.calls[1][0]).toBe(nextClip);
    expect(mocks.speak).toHaveBeenCalledTimes(2);
  });

  it("advances while generation is pending and never plays a stale clip", async () => {
    const pending = deferred<Blob>();
    const nextClip = new Blob(["next"]);
    mocks.speak
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(nextClip);
    renderHook(() => useSceneVoice("a"));
    expect(read().voice).toBeUndefined();
    act(() =>
      applySceneEvent("a", { type: "message", message: second, at: 3_000 }),
    );
    await flush();
    expect(read().line?.messageId).toBe(second.id);
    expect(mocks.play.mock.calls.map(([clip]) => clip)).toEqual([nextClip]);
    pending.resolve(new Blob(["stale"]));
    await flush();
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it("cancels the previous voice immediately when the reader jumps", async () => {
    const clip = new Blob(["first"]);
    const nextClip = new Blob(["next"]);
    mocks.speak.mockResolvedValueOnce(clip).mockResolvedValueOnce(nextClip);
    let signal!: AbortSignal;
    mocks.play.mockImplementationOnce((_clip, options) => {
      signal = options.signal;
      options.onPlaying();
      return new Promise<boolean>((resolve) =>
        signal.addEventListener("abort", () => resolve(false)),
      );
    });
    renderHook(() => useSceneVoice("a"));
    await flush();
    act(() => {
      applySceneEvent("a", { type: "message", message: second, at: 3_000 });
      applySceneEvent("a", { type: "jump", at: 3_001 });
      expect(signal.aborted).toBe(true);
      expect(read().line?.messageId).toBe(second.id);
    });
    await flush();
    expect(mocks.play.mock.calls.map(([audio]) => audio)).toEqual([
      clip,
      nextClip,
    ]);
  });

  it("cancels preparation when the scene closes", async () => {
    vi.useFakeTimers();
    mocks.speak.mockImplementation(
      (_payload: unknown, signal: AbortSignal) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(undefined)),
        ),
    );
    const { unmount } = renderHook(() => useSceneVoice("a"));
    const active = mocks.speak.mock.calls[0][1] as AbortSignal;
    unmount();
    expect(active.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(VOICE_WAIT_MS);
    expect(mocks.play).not.toHaveBeenCalled();
  });
});
