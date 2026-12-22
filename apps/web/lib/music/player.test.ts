import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** As a browser's: nothing plays before it has a source, or once paused. */
class FakeAudio extends EventTarget {
  ended = false;
  paused = true;
  private refuse?: () => void;
  constructor(public src = "") {
    super();
    opened.push(this);
  }
  play() {
    if (!this.src) return Promise.reject(new Error("NotSupportedError"));
    this.paused = false;
    return new Promise<void>((resolve, reject) => {
      this.refuse = () => reject(new Error("AbortError"));
      setTimeout(resolve, STARTS_MS);
    });
  }
  pause() {
    this.paused = true;
    this.refuse?.();
  }
  finish() {
    this.ended = true;
    this.dispatchEvent(new Event("ended"));
  }
}
const STARTS_MS = 50;
let opened: FakeAudio[] = [];

let nodes: FakeNode[] = [];
class FakeNode {
  gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
  context = { currentTime: 0 };
  constructor() {
    nodes.push(this);
  }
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
  const fetched = vi.fn();
  const loaded = () => vi.advanceTimersByTimeAsync(STARTS_MS);

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("GainNode", FakeNode);
    vi.stubGlobal("AudioContext", FakeContext);
    fetched.mockReset().mockImplementation(async () => new Response("track"));
    vi.stubGlobal("fetch", fetched);
    opened = [];
    nodes = [];
    vi.resetModules();
    player = await import("./player");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is loaded whole: Safari plays no address that can't answer in ranges", async () => {
    player.playTrack("/a", vi.fn());
    await loaded();
    expect(fetched.mock.calls[0][0]).toBe("/a");
    expect(opened[0].src).toMatch(/^blob:/);
    expect(opened[0].paused).toBe(false);
  });

  it("has ended when it can't be loaded", async () => {
    fetched.mockResolvedValue(new Response(null, { status: 404 }));
    const ended = vi.fn();
    player.playTrack("/a", ended);
    await loaded();
    expect(ended).toHaveBeenCalledOnce();
  });

  it("carries on from where it was when it is wanted back in time", async () => {
    const first = vi.fn();
    player.playTrack("/a", first);
    await loaded();
    player.stopTrack();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(opened[0].paused).toBe(true);
    expect(player.trackLeft()).toBe("/a");

    const second = vi.fn();
    player.playTrack("/a", second);
    await loaded();
    expect(opened).toHaveLength(1);
    expect(opened[0].paused).toBe(false);
    opened[0].finish();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("keeps playing when it is wanted back while it still fades", async () => {
    player.playTrack("/a", vi.fn());
    await loaded();
    player.stopTrack();
    await vi.advanceTimersByTimeAsync(1_000);
    player.playTrack("/a", vi.fn());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(opened).toHaveLength(1);
    expect(opened[0].paused).toBe(false);
  });

  it("never starts once left while it loads, and can still be wanted back", async () => {
    const ended = vi.fn();
    player.playTrack("/a", ended);
    player.stopTrack();
    await loaded();
    expect(opened[0].paused).toBe(true);
    player.playTrack("/a", ended);
    await loaded();
    expect(opened[0].paused).toBe(false);
    expect(ended).not.toHaveBeenCalled();
  });

  it("starts over once it has been gone too long, or had ended", async () => {
    player.playTrack("/a", vi.fn());
    await loaded();
    player.stopTrack();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(player.trackLeft()).toBeUndefined();
    player.playTrack("/a", vi.fn());
    await loaded();
    expect(opened).toHaveLength(2);

    player.stopTrack();
    opened[1].finish();
    expect(player.trackLeft()).toBeUndefined();
  });

  it("keeps the one another replaced", async () => {
    player.playTrack("/a", vi.fn());
    await loaded();
    player.playTrack("/b", vi.fn());
    expect(player.trackLeft()).toBe("/a");
    player.playTrack("/a", vi.fn());
    expect(opened).toHaveLength(2);
    expect(player.trackLeft()).toBe("/b");
  });

  it("waits behind a cut-in, even one that comes as it starts", async () => {
    const ended = vi.fn();
    player.playTrack("/a", ended);
    await vi.advanceTimersByTimeAsync(1);
    player.playCutIn(new Blob());
    await loaded();
    expect(opened[0].paused).toBe(true);
    await vi.advanceTimersByTimeAsync(player.CUT_IN_MS);
    expect(opened[1].paused).toBe(true);
    expect(opened[0].paused).toBe(false);
    expect(ended).not.toHaveBeenCalled();
  });

  it("is lowered when a line was already being heard as it began", () => {
    player.duckMusic(true);
    player.playTrack("/a", vi.fn());
    expect(
      nodes.some(({ gain }) => gain.setTargetAtTime.mock.calls[0]?.[0] < 1),
    ).toBe(true);
  });
});
