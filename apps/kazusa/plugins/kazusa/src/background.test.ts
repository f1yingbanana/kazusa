import { describe, expect, it, vi } from "vitest";
import {
  forgetRegistration,
  hostShare,
  inBackground,
  rememberRegistration,
  runtimeGone,
} from "./background.ts";

const closed = {
  lifecycle: {
    runInBackgroundContext: () => {
      throw new Error("scope closed");
    },
  },
} as never;

describe("inBackground", () => {
  it("never throws when a registration's scope has closed", async () => {
    const work = vi.fn(async () => {});
    expect(() => {
      inBackground(closed, work, () => {});
    }).not.toThrow();
    await vi.waitFor(() => {
      expect(work).toHaveBeenCalledOnce();
    });
  });

  it("falls back to another registration", async () => {
    const run = vi.fn((work: () => Promise<unknown>) => work());
    rememberRegistration({
      lifecycle: { runInBackgroundContext: run },
    } as never);
    const work = vi.fn(async () => {});
    inBackground(closed, work, () => {});
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(work).toHaveBeenCalledOnce();
    });
  });

  it("reports failed work", async () => {
    const warn = vi.fn();
    inBackground(undefined, () => Promise.reject(new Error("no")), warn);
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
  });
});

describe("hostShare", () => {
  const registration = () => {
    const controller = new AbortController();
    const api = { lifecycle: { signal: controller.signal } } as never;
    rememberRegistration(api);
    return { api, dispose: () => controller.abort() };
  };

  it("gives the oldest standing registration's value", () => {
    const share = hostShare<string>(Symbol("test.share"));
    const gateway = registration();
    const later = registration();
    const unremembered = {
      lifecycle: { signal: new AbortController().signal },
    } as never;
    share.offer(unremembered, "unremembered");
    share.offer(later.api, "later");
    share.offer(gateway.api, "gateway");
    expect(share.current()).toBe("gateway");
    // Its runtime gone, though never disposed: the next one.
    forgetRegistration(gateway.api);
    expect(share.current()).toBe("later");
    later.dispose();
    expect(share.current()).toBeUndefined();
  });

  it("tells OpenClaw's gone runtime from other errors", () => {
    expect(
      runtimeGone(new Error('Plugin "kazusa" runtime is no longer active.')),
    ).toBe(true);
    expect(
      runtimeGone(
        new Error('Plugin "kazusa" tool runtime is no longer active.'),
      ),
    ).toBe(true);
    expect(runtimeGone(new Error("HTTP 500"))).toBe(false);
  });
});
