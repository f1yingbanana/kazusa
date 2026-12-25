import { z } from "zod";
import { accessError, resolveViewer } from "../../lib/auth/access";
import { signInRefused } from "../../lib/auth/owner-session";
import { guestCookie } from "../../lib/auth/sharing";
import { readSmallJson } from "../../lib/read-capped";

const JoinSchema = z.object({ token: z.string() });

/** Lets this browser in as the friend an invite link was made for. */
export async function POST(request: Request): Promise<Response> {
  const denied = signInRefused(request);
  if (denied) return denied;
  const { data } = JoinSchema.safeParse(await readSmallJson(request));
  const cookie = data && guestCookie(request, data.token);
  if (!cookie) return accessError(404, "This invite link no longer works.");
  const headers = new Headers({ "Cache-Control": "no-store" });
  // The owner trying a link out stays the owner.
  if (!isOwner(request)) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 204, headers });
}

function isOwner(request: Request): boolean {
  try {
    return resolveViewer(request).role === "owner";
  } catch {
    return false;
  }
}
