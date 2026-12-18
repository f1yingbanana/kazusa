import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../clock/clock.ts";
import type { ClockPersistedRecord } from "../clock/types.ts";
import {
  CHECK_DELAYS_MS,
  clearFailures,
  providerProblem,
  problemOf,
  registerProviderPause,
  resetOnResume,
  type AuthStoreView,
  type ProfileStats,
} from "./pause.ts";

const NOW = 1_000_000;

afterEach(() => {
  // Process-wide in the plugin: when time last ran again.
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("kazusa.providerPause.resumedAt")
  ];
});

function memoryClock(speed = 1): Clock {
  const records = new Map<string, ClockPersistedRecord>();
  return new Clock({
    store: {
      lookup: async (key) => records.get(key),
      register: async (key, value) => {
        records.set(key, value);
      },
    },
    initialTime: 0,
    defaultSpeed: speed,
  });
}

/** As OpenClaw left the profiles in the lab (stub providers, 2026-12-18). */
const billing: ProfileStats = {
  disabledUntil: NOW + 600_000,
  disabledReason: "billing",
  lastFailureAt: NOW - 500,
};
const auth: ProfileStats = {
  cooldownUntil: NOW + 30_000,
  cooldownReason: "auth",
  lastFailureAt: NOW - 500,
};
const rateLimit: ProfileStats = {
  cooldownUntil: NOW + 30_000,
  cooldownReason: "rate_limit",
  lastFailureAt: NOW - 500,
};

describe("problemOf", () => {
  it("reads out of credit and a rejected key, and nothing else", () => {
    expect(problemOf(billing, NOW)).toBe("credit");
    expect(problemOf(auth, NOW)).toBe("key");
    expect(
      problemOf({ ...billing, disabledReason: "auth_permanent" }, NOW),
    ).toBe("key");
    expect(problemOf(rateLimit, NOW)).toBeUndefined();
    expect(problemOf(billing, NOW + 600_001)).toBeUndefined();
    expect(problemOf(undefined, NOW)).toBeUndefined();
  });
});

describe("providerProblem", () => {
  const store = (stats: Record<string, ProfileStats>): AuthStoreView => ({
    usageStats: stats,
  });

  it("needs a failure since the call", () => {
    const view = store({ "openrp:manual": billing });
    expect(
      providerProblem(view, ["openrp:manual"], "openrp", NOW, NOW - 1_000),
    ).toBe("credit");
    expect(
      providerProblem(view, ["openrp:manual"], "openrp", NOW, NOW),
    ).toBeUndefined();
  });

  it("leaves a provider with a usable key to OpenClaw", () => {
    const view = store({ "openai:manual": billing });
    expect(
      providerProblem(
        view,
        ["openai:manual", "openai:work"],
        "openai",
        NOW,
        NOW - 1_000,
      ),
    ).toBeUndefined();
  });

  it("reads a key written into the config by its inline id", () => {
    const view = store({ "inline-api-key:openrp": auth });
    expect(providerProblem(view, [], "openrp", NOW, NOW - 1_000)).toBe("key");
  });
});

describe("clearFailures", () => {
  it("forgets why the key was set aside and keeps the rest", () => {
    expect(
      clearFailures({ ...billing, ...rateLimit, lastFailureAt: 7 }),
    ).toEqual({ lastFailureAt: 7, errorCount: 0, failureCounts: {} });
  });
});

function setup(stats: Record<string, ProfileStats>, enabled = true, speed = 1) {
  const hooks = new Map<string, (event: unknown) => void>();
  const api = {
    on: (name: string, handler: (event: unknown) => void) => {
      hooks.set(name, handler);
    },
    logger: { warn: vi.fn() },
  } as unknown as OpenClawPluginApi;
  const clock = memoryClock(speed);
  const pending: Array<{ run: () => void; ms: number }> = [];
  const reset = vi.fn(async () => undefined);
  registerProviderPause(api, {
    clock,
    enabled: async () => enabled,
    store: () => ({ usageStats: stats }),
    profiles: (_view, provider) => [`${provider}:manual`],
    reset,
    now: () => NOW,
    schedule: (run, ms) => pending.push({ run, ms }),
    warn: vi.fn(),
  });
  const ended = (outcome: "error" | "completed", provider = "openrp") =>
    hooks.get("model_call_ended")?.({ outcome, provider, durationMs: 200 });
  /** Runs what was scheduled, then lets the checks finish. */
  const settle = async () => {
    for (const { run } of pending.splice(0)) run();
    await vi.waitFor(() => Promise.resolve());
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { clock, ended, settle, pending, reset };
}

describe("registerProviderPause", () => {
  it("pauses the world when a provider is out of credit", async () => {
    const { clock, ended, settle, pending } = setup({
      "openrp:manual": billing,
    });
    ended("error");
    expect(pending.map(({ ms }) => ms)).toEqual([...CHECK_DELAYS_MS]);
    await settle();
    expect(clock.now()).toMatchObject({
      speed: 0,
      hold: { provider: "openrp", problem: "credit", at: NOW },
    });
  });

  it("gives the reason to a world already paused when a call failed", async () => {
    const { clock, ended, settle } = setup(
      { "openrp:manual": billing },
      true,
      0,
    );
    ended("error");
    await settle();
    expect(clock.now()).toMatchObject({
      speed: 0,
      hold: { provider: "openrp", problem: "credit" },
    });
  });

  it("goes on through a rate limit or a call that worked", async () => {
    const { clock, ended, settle, pending } = setup({
      "openrp:manual": rateLimit,
    });
    ended("completed");
    expect(pending).toHaveLength(0);
    ended("error");
    await settle();
    expect(clock.now()).toMatchObject({ speed: 1 });
    expect(clock.now().hold).toBeUndefined();
  });

  it("doesn't pause again for a failure the owner's resume answered", async () => {
    const { clock, ended, settle, pending } = setup({
      "openrp:manual": billing,
    });
    ended("error");
    const stop = resetOnResume(
      clock,
      async () => undefined,
      vi.fn(),
      () => NOW,
    );
    await clock.setSpeed(0);
    await clock.setSpeed(1);
    await settle();
    expect(pending).toHaveLength(0);
    expect(clock.now()).toMatchObject({ speed: 1 });
    expect(clock.now().hold).toBeUndefined();
    stop();
  });

  it("goes on when the owner turned pausing off", async () => {
    const { clock, ended, settle } = setup({ "openrp:manual": billing }, false);
    ended("error");
    await settle();
    expect(clock.now().speed).toBe(1);
  });
});

describe("resetOnResume", () => {
  it("puts benched keys back in use whenever time runs again", async () => {
    const clock = memoryClock(0);
    const reset = vi.fn(async () => undefined);
    const stop = resetOnResume(clock, reset, vi.fn());
    await clock.hold({ provider: "openrp", problem: "credit", at: 1 });
    await clock.advance(10);
    expect(reset).not.toHaveBeenCalled();
    await clock.setSpeed(2);
    expect(reset).toHaveBeenCalledTimes(1);
    await clock.setSpeed(5);
    expect(reset).toHaveBeenCalledTimes(1);
    // Paused for something else while a key failed: resuming resets too.
    await clock.setSpeed(0);
    await clock.setSpeed(1);
    expect(reset).toHaveBeenCalledTimes(2);
    stop();
  });

  it("says when the keys couldn't be put back", async () => {
    const clock = memoryClock(0);
    const warn = vi.fn();
    const stop = resetOnResume(
      clock,
      async () => {
        throw new Error("the key store didn't take the change");
      },
      warn,
    );
    await clock.setSpeed(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("didn't take the change"),
    );
    stop();
  });
});
