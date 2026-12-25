import type { Access } from "@kazusa/client";
import { resolveViewer } from "./access";

/** One event stream to a browser, and who it was opened for. */
interface Held {
  readonly headers: Headers;
  readonly viewer: string;
  readonly end: AbortController;
}

// One per process: Next loads this module apart for each route, and the route
// that takes an invite back isn't the one streaming.
const HELD = Symbol.for("kazusa.openStreams");

function held(): Set<Held> {
  const shared = globalThis as { [HELD]?: Set<Held> };
  return (shared[HELD] ??= new Set());
}

const name = ({ role, person }: Access): string => `${role} ${person?.id}`;

/**
 * A signal for a stream that outlives the check on its request: aborted when
 * the browser leaves, or once it may no longer watch (`recheckStreams`).
 */
export function holdStream(request: Request, viewer: Access): AbortSignal {
  const stream: Held = {
    headers: request.headers,
    viewer: name(viewer),
    end: new AbortController(),
  };
  held().add(stream);
  const leave = () => {
    held().delete(stream);
    stream.end.abort();
  };
  if (request.signal.aborted) leave();
  else request.signal.addEventListener("abort", leave, { once: true });
  return stream.end.signal;
}

/** Ends every open stream whose browser isn't who it was, or may not enter. */
export function recheckStreams(): void {
  for (const stream of held()) {
    let now: string | undefined;
    try {
      now = name(resolveViewer(stream.headers));
    } catch {
      now = undefined;
    }
    if (now === stream.viewer) continue;
    held().delete(stream);
    stream.end.abort();
  }
}
