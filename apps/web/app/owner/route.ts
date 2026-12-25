import { z } from "zod";
import { accessError, resolveViewer } from "../../lib/auth/access";
import {
  checkOwnerToken,
  clearedOwnerCookie,
  ownerCookie,
  signInRefused,
} from "../../lib/auth/owner-session";
import { readSmallJson } from "../../lib/read-capped";

const SignInSchema = z.object({ token: z.string() });

/** Signs this browser in as the owner, given the Gateway token. */
export async function POST(request: Request): Promise<Response> {
  const denied = signInRefused(request);
  if (denied) return denied;
  const body = await readSmallJson(request);
  if (body === null) return accessError(413, "That's too long.");
  const { data } = SignInSchema.safeParse(body);
  if (!data || !checkOwnerToken(data.token))
    return accessError(401, "That isn't this server's token.");
  const cookie = ownerCookie(request);
  // The answer is who this browser is now, as `/kazusa/access` would say.
  const headers = new Headers({ cookie: cookie.split(";")[0] });
  return Response.json(resolveViewer(headers), {
    headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" },
  });
}

/** Signs this browser out. Other signed-in devices stay signed in. */
export function DELETE(request: Request): Response {
  return (
    signInRefused(request) ??
    new Response(null, {
      status: 204,
      headers: {
        "Set-Cookie": clearedOwnerCookie(request),
        "Cache-Control": "no-store",
      },
    })
  );
}
