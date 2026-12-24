import { requireMaintainer } from "../../../../lib/auth/access";
import { streamScript } from "../../../../lib/run-script";
import { handedOver, packing } from "../../../../lib/world-file";

/** The file `/saves/file` made, as it is written. It can be over 1 GB. */
export function GET(request: Request): Response {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const file = packing();
  if (!file?.name)
    return Response.json({ error: "There's no file yet." }, { status: 404 });
  return new Response(
    streamScript("world.mjs", ["read-file"], request.signal, () =>
      handedOver(file),
    ),
    {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="world.kazusa"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "no-store",
      },
    },
  );
}
