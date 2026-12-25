import { requireMaintainer } from "../../../lib/auth/access";
import { createOwnerCode } from "../../../lib/auth/owner-code";
import { signInRefused } from "../../../lib/auth/owner-session";

/**
 * A code that signs the owner in once, within a minute (`owner-code`), for
 * whoever hosts this world to open it with: `/#code=<code>`. Its server signs
 * in at `/owner` first, so the Gateway token is never in a browser's address.
 */
export function POST(request: Request): Response {
  return (
    signInRefused(request) ??
    requireMaintainer(request) ??
    Response.json(
      { code: createOwnerCode() },
      { headers: { "Cache-Control": "no-store" } },
    )
  );
}
