import type { ClockHold } from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import {
  ensureAuthProfileStore,
  listProfilesForProvider,
  updateAuthProfileStoreWithLock,
} from "openclaw/plugin-sdk/provider-auth";
import type { Clock } from "../clock/clock.ts";

/**
 * Pausing the world when a provider stops serving it until the owner acts: out
 * of credit or over a spending limit, or a key it rejects. Characters would
 * otherwise go on failing every turn, and a hosted world would spend its night
 * doing it.
 *
 * Which failures those are is OpenClaw's call, not ours. Every provider says it
 * differently (OpenRP and OpenRouter answer 402, OpenAI a 429 whose message
 * speaks of quota, Anthropic a 400 about its credit balance), and OpenClaw
 * sorts each into a reason it keeps on the key's auth profile: `billing`
 * benches the key for a while, `auth` cools it down. A failed call reaches
 * plugins only as `model_call_ended` with `outcome: "error"` (the turn itself
 * ends "successful"), and the profile is marked a moment later, so the profile
 * is read after a short wait. OpenRouter's and Kilo Code's keys are never
 * marked (OpenClaw's `isAuthCooldownBypassedForProvider`), so their failures
 * don't pause.
 */

/** The part of OpenClaw's per-profile usage stats read here. */
export interface ProfileStats {
  disabledUntil?: number;
  disabledReason?: string;
  cooldownUntil?: number;
  cooldownReason?: string;
  lastFailureAt?: number;
}

export interface AuthStoreView {
  readonly usageStats?: Readonly<Record<string, ProfileStats | undefined>>;
}

/**
 * What the owner has to fix about a key, if OpenClaw has set it aside for a
 * reason only they can: a billing failure benches it, an auth failure cools it
 * down.
 */
export function problemOf(
  stats: ProfileStats | undefined,
  now: number,
): ClockHold["problem"] | undefined {
  if (!stats) return undefined;
  if ((stats.disabledUntil ?? 0) > now) {
    if (stats.disabledReason === "billing") return "credit";
    if (stats.disabledReason === "auth_permanent") return "key";
  }
  if (
    (stats.cooldownUntil ?? 0) > now &&
    (stats.cooldownReason === "auth" ||
      stats.cooldownReason === "auth_permanent")
  )
    return "key";
  return undefined;
}

/** The id OpenClaw keeps a key written into `openclaw.json` under. */
const inlineKeyId = (provider: string): string => `inline-api-key:${provider}`;

/**
 * Why `provider` can't serve the world, when every key it has is set aside for
 * a reason the owner must act on and at least one was set aside by a failure
 * since `since`. A provider with one key still usable is left to OpenClaw,
 * which moves on to it.
 */
export function providerProblem(
  store: AuthStoreView,
  profiles: readonly string[],
  provider: string,
  now: number,
  since: number,
): ClockHold["problem"] | undefined {
  const ids = profiles.length ? profiles : [inlineKeyId(provider)];
  let fresh: ClockHold["problem"] | undefined;
  for (const id of ids) {
    const stats = store.usageStats?.[id];
    const problem = problemOf(stats, now);
    if (!problem) return undefined;
    if ((stats?.lastFailureAt ?? 0) >= since) fresh ??= problem;
  }
  return fresh;
}

/** Waits after a failed call before reading the key's profile (ms). */
export const CHECK_DELAYS_MS: readonly number[] = [1_500, 6_000];
/** Slack for the profile's failure time against the call's own (ms). */
const SINCE_SLACK_MS = 1_000;

export interface ProviderPauseDeps {
  readonly clock: Clock;
  /** Whether pausing is on: the owner's switch under Settings, Models. */
  readonly enabled: () => Promise<boolean>;
  readonly store?: () => AuthStoreView;
  readonly profiles?: (store: AuthStoreView, provider: string) => string[];
  /** Puts a provider's keys back in use, once the owner resumes. */
  readonly reset?: (provider: string) => Promise<void>;
  readonly now?: () => number;
  readonly schedule?: (run: () => void, ms: number) => void;
  readonly warn?: (message: string) => void;
}

/** Forgets OpenClaw's failures on a key, so it is tried again. */
export function clearFailures<T extends ProfileStats>(stats: T): T {
  const next = { ...stats, errorCount: 0, failureCounts: {} };
  delete next.disabledUntil;
  delete next.disabledReason;
  delete next.cooldownUntil;
  delete next.cooldownReason;
  return next;
}

/**
 * Puts each of a provider's keys back in use. OpenClaw benches a key for ten
 * minutes after its first billing failure, doubling up to a day, and skips it
 * meanwhile without asking the provider. An owner who topped up and resumed
 * would see nothing happen; asked again, a key still out of credit fails again
 * and pauses the world again.
 */
async function resetProvider(provider: string): Promise<void> {
  const store = ensureAuthProfileStore();
  const ids = listProfilesForProvider(store, provider);
  for (const profileId of ids.length ? ids : [inlineKeyId(provider)]) {
    await updateAuthProfileStoreWithLock({
      profileId,
      updater: (current) => {
        const stats = current.usageStats?.[profileId];
        if (!current.usageStats || !stats || !problemOf(stats, Date.now()))
          return false;
        current.usageStats[profileId] = clearFailures(stats);
        return true;
      },
    });
  }
}

const LISTENING = Symbol.for("kazusa.providerPause.listening");

export function registerProviderPause(
  api: OpenClawPluginApi,
  deps: ProviderPauseDeps,
): void {
  const store = deps.store ?? (() => ensureAuthProfileStore());
  const profiles =
    deps.profiles ??
    ((view: AuthStoreView, provider: string) =>
      listProfilesForProvider(
        view as Parameters<typeof listProfilesForProvider>[0],
        provider,
      ));
  const reset = deps.reset ?? resetProvider;
  const now = deps.now ?? Date.now;
  const schedule =
    deps.schedule ??
    ((run: () => void, ms: number) => {
      setTimeout(run, ms).unref?.();
    });
  const warn = deps.warn ?? ((message: string) => api.logger.warn(message));

  const check = async (provider: string, since: number): Promise<void> => {
    try {
      if (deps.clock.now().speed === 0) return;
      const view = store();
      const problem = providerProblem(
        view,
        profiles(view, provider),
        provider,
        now(),
        since,
      );
      if (!problem || !(await deps.enabled())) return;
      const held = await deps.clock.hold({ provider, problem, at: now() });
      if (held)
        warn(
          `Paused the world: ${provider} ${problem === "credit" ? "is out of credit" : "rejected its key"}.`,
        );
    } catch (error) {
      warn(`Couldn't check ${provider} after a failed call: ${String(error)}`);
    }
  };

  api.on("model_call_ended", (event) => {
    if (event.outcome !== "error") return;
    const since = now() - event.durationMs - SINCE_SLACK_MS;
    for (const delay of CHECK_DELAYS_MS)
      schedule(() => void check(event.provider, since), delay);
  });

  // The clock is shared by every copy of the plugin in the process: one
  // listener puts the keys back when time runs again.
  const scope = globalThis as { [LISTENING]?: boolean };
  if (scope[LISTENING]) return;
  scope[LISTENING] = true;
  resetOnResume(deps.clock, reset, warn);
}

/**
 * Puts a held provider's keys back in use when time runs again, whoever ran it.
 * Returns how to stop listening.
 */
export function resetOnResume(
  clock: Clock,
  reset: (provider: string) => Promise<void>,
  warn: (message: string) => void,
): () => void {
  return clock.onClockChange(async (snapshot, previous) => {
    if (!previous.hold || snapshot.hold || snapshot.speed === 0) return;
    try {
      await reset(previous.hold.provider);
    } catch (error) {
      warn(
        `Couldn't put ${previous.hold.provider}'s key back in use: ${String(error)}`,
      );
    }
  });
}

/** The owner's switch: on unless turned off. */
export interface PauseSetting {
  readonly read: () => Promise<boolean>;
  readonly write: (enabled: boolean) => Promise<void>;
}

interface PauseRecord {
  readonly enabled: boolean;
}

/**
 * Kept in the retained `providerSettings` store, which a save's load keeps
 * (saves' `MACHINE`): how this machine treats its providers, not a game's.
 */
export function openPauseSetting(api: OpenClawPluginApi): PauseSetting {
  const store = api.runtime.state.openKeyedStore<PauseRecord>({
    namespace: "providerSettings",
    retention: "retained",
  });
  return {
    read: async () => (await store.lookup("pause"))?.enabled !== false,
    write: (enabled) => store.register("pause", { enabled }),
  };
}
