import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";

type Lifecycle = Pick<OpenClawPluginApi, "lifecycle">;

const CELL = Symbol.for("kazusa.background");
const GONE = Symbol.for("kazusa.background.gone");

/** Every registration in this process, oldest first. */
function registrations(): Lifecycle[] {
  const holder = globalThis as unknown as Record<
    symbol,
    Lifecycle[] | undefined
  >;
  const list = holder[CELL] ?? [];
  holder[CELL] = list;
  return list;
}

/** Registrations whose runtime OpenClaw stopped honouring while they stayed. */
function gone(): WeakSet<Lifecycle> {
  const holder = globalThis as unknown as Record<
    symbol,
    WeakSet<Lifecycle> | undefined
  >;
  const set = holder[GONE] ?? new WeakSet<Lifecycle>();
  holder[GONE] = set;
  return set;
}

export function rememberRegistration(api: Lifecycle): void {
  const list = registrations();
  list.push(api);
  api.lifecycle?.signal?.addEventListener(
    "abort",
    () => {
      const at = list.indexOf(api);
      if (at >= 0) list.splice(at, 1);
    },
    { once: true },
  );
}

/** Not disposed, and its runtime has not been found gone. */
export function standing(api: Lifecycle): boolean {
  return api.lifecycle?.signal?.aborted !== true && !gone().has(api);
}

/**
 * Whether this is the error OpenClaw throws when a registration's runtime is
 * used after it stopped being current: `Plugin "kazusa" runtime is no longer
 * active.`
 */
export function runtimeGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^Plugin "[^"]+" (tool )?runtime is no longer active/.test(error.message)
  );
}

/**
 * Its runtime is gone, though the registration was never disposed: work that
 * outlives a call moves to the next registration (`hostOf`).
 */
export function forgetRegistration(api: Lifecycle): void {
  gone().add(api);
}

/**
 * One value per registration, for work that outlives the call that started it:
 * timers, retries, hand-offs. The oldest registration still standing owns it,
 * and that is the Gateway's own.
 *
 * OpenClaw registers the plugin more than once in a process: the Gateway's load
 * first, then others that turns borrow. A later one can stop being current
 * while the plugin runs on, and then every call through its runtime that no
 * turn is making throws (`runtimeGone`). Live, on a bench Gateway with two, a
 * character's hand-off failed and she never woke again, and the chat index,
 * which used the newest registration's embedder, failed every ten minutes until
 * a restart.
 */
export function hostShare<T>(key: symbol): {
  /** This registration's own value; dropped when it is disposed. */
  offer(api: Lifecycle, value: T): void;
  /** The oldest standing registration's value. */
  current(): T | undefined;
} {
  const holder = globalThis as unknown as Record<
    symbol,
    Map<Lifecycle, T> | undefined
  >;
  const values = (): Map<Lifecycle, T> => {
    const map = holder[key] ?? new Map<Lifecycle, T>();
    holder[key] = map;
    return map;
  };
  return {
    offer(api, value) {
      values().set(api, value);
      api.lifecycle?.signal?.addEventListener(
        "abort",
        () => {
          if (values().get(api) === value) values().delete(api);
        },
        { once: true },
      );
    },
    current() {
      const map = values();
      // Only registrations the plugin entry remembered: in tests, none.
      const host = registrations().find((api) => map.has(api) && standing(api));
      return host ? map.get(host) : undefined;
    },
  };
}

/**
 * Runs work outside the current caller. A registration made for one turn stops
 * working when that turn's scope closes, and then throws synchronously; from a
 * timer, that would take the Gateway down. So this tries each registration and
 * never throws.
 */
export function inBackground(
  api: Lifecycle | undefined,
  work: () => Promise<unknown>,
  warn: (error: unknown) => void,
): void {
  for (const candidate of [...(api ? [api] : []), ...registrations()]) {
    const started = (() => {
      try {
        return candidate.lifecycle?.runInBackgroundContext?.(work);
      } catch {
        // That registration's scope has closed; try an older one.
        return undefined;
      }
    })();
    if (started) {
      void started.catch((error: unknown) => {
        warn(error);
      });
      return;
    }
  }
  void work().catch((error: unknown) => {
    warn(error);
  });
}
