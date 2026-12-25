import { randomBytes } from "node:crypto";

/**
 * Codes that each sign an owner in once: a host puts one in the link it opens,
 * where the Gateway token would stay good for whoever saw it. They are only
 * ever in memory, so a restart ends them too.
 */
export const OWNER_CODE_MS = 60_000;

// One per process: Next loads this module apart for each route, and the route
// that takes a code isn't the one that made it.
const CODES = Symbol.for("kazusa.ownerCodes");

/** Each unused code, and when it stops working. */
function codes(): Map<string, number> {
  const shared = globalThis as { [CODES]?: Map<string, number> };
  return (shared[CODES] ??= new Map<string, number>());
}

export function createOwnerCode(now = Date.now()): string {
  for (const [code, end] of codes()) if (end <= now) codes().delete(code);
  const code = randomBytes(24).toString("base64url");
  codes().set(code, now + OWNER_CODE_MS);
  return code;
}

/** Whether `text` is a code that still works. It doesn't after this. */
export function spendOwnerCode(text: string, now = Date.now()): boolean {
  const code = text.trim();
  const end = codes().get(code);
  codes().delete(code);
  return end !== undefined && now < end;
}
