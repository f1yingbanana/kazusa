import { z } from "zod";
import { requireMaintainer } from "../../../lib/auth/access";
import { pack, packing } from "../../../lib/world-file";

const RequestSchema = z.object({ ref: z.string().min(1) });

/** How far the file being made has got, and whether it can be downloaded. */
export function GET(request: Request): Response {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  return Response.json(packing() ?? null);
}

/**
 * Makes a save into a file of the whole world (the kazusa skill's
 * `references/worlds.md` §4.8), which `GET` says how far it is with, for
 * `/saves/file/download`. The owner only, like `/saves`.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const parsed = RequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json({ error: "Which save?" }, { status: 400 });
  return Response.json(pack(parsed.data.ref));
}
