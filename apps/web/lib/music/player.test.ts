import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeAudio extends EventTarget {
  currentTime = 0;
  ended = false;
  paused = true;
  constructor(readonly src: string) {
    super();
    opened.push(this);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  finish() {
    this.ended = true;
    this.dispatchEvent(new Event("ended"));
  }
}
let opened: FakeAudio[] = [];

class FakeNode {
  gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
  context = { currentTime: 0 };
  connect = (to: unknown) => to;
  disconnect = vi.fn();
}
class FakeContext {
  state = "running";
  currentTime = 0;
  createMediaElementSource = () => new FakeNode();
}

describe("the scene's track", () => {
  let player: typeof import("./player");
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("GainNode", FakeNode);
    vi.stubGlobal("AudioContext", FakeContext);
    opened = [];
    vi.resetModules();
    player = await import("./player");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("carries on from where it was when it is wanted back in time", () => {
    const first = vi.fn();
    player.playTrack("/a", first);
    player.stopTrack();
    vi.advanceTimersByTime(5_000);
    expect(opened[0].paused).toBe(true);
    expect(player.trackLeft()).toBe("/a");

    const second = vi.fn();
    player.playTrack("/a", second);
    expect(opened).toHaveLength(1);
    expect(opened[0].paused).toBe(false);
    opened[0].finish();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("keeps playing when it is wanted back while it still fades", () => {
    player.playTrack("/a", vi.fn());
    player.stopTrack();
    vi.advanceTimersByTime(1_000);
    player.playTrack("/a", vi.fn());
    vi.advanceTimersByTime(10_000);
    expect(opened).toHaveLength(1);
    expect(opened[0].paused).toBe(false);
  });

  it("starts over once it has been gone too long, or had ended", () => {
    player.playTrack("/a", vi.fn());
    player.stopTrack();
    vi.advanceTimersByTime(31_000);
    expect(player.trackLeft()).toBeUndefined();
    player.playTrack("/a", vi.fn());
    expect(opened).toHaveLength(2);

    player.stopTrack();
    opened[1].finish();
    expect(player.trackLeft()).toBeUndefined();
  });

  it("keeps the one another replaced", () => {
    player.playTrack("/a", vi.fn());
    player.playTrack("/b", vi.fn());
    expect(player.trackLeft()).toBe("/a");
    player.playTrack("/a", vi.fn());
    expect(opened.map(({ src }) => src)).toEqual(["/a", "/b"]);
    expect(player.trackLeft()).toBe("/b");
  });

  it("waits behind a cut-in, which gives way to it", () => {
    player.playTrack("/a", vi.fn());
    player.playCutIn(new Blob());
    expect(opened[0].paused).toBe(true);
    vi.advanceTimersByTime(player.CUT_IN_MS);
    expect(opened[1].paused).toBe(true);
    expect(opened[0].paused).toBe(false);
  });
});
