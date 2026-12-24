import { createHmac } from "node:crypto";
import { z } from "zod";
import { PersonSchema, type Person } from "@kazusa/client";
import { same } from "./owner-session";

/**
 * Someone the owner invited to play, as the server in front of this one vouches
 * for them on each request: `<payload>.<signature>`, where the payload is
 * base64url JSON `{ id, name }` and the signature an HMAC-SHA256 of
 * `kazusa-player:<payload>` keyed with the Gateway token. That server adds it
 * only while the invitation stands, and a browser never sees it, so taking an
 * invitation back works at once.
 */
export const PLAYER_PASS_HEADER = "x-kazusa-player";

const PAYLOAD = z.object({ id: z.string(), name: z.string() });

export function invitedPerson(pass: string | null): Person | undefined {
  const secret = process.env.OPENCLAW_GATEWAY_TOKEN?.trim();
  const match = /^([\w-]+)\.([\w-]+)$/.exec(pass ?? "");
  if (!secret || !match) return undefined;
  const [, payload, signature] = match;
  const expected = createHmac("sha256", secret)
    .update(`kazusa-player:${payload}`)
    .digest("base64url");
  if (!same(signature, expected)) return undefined;
  try {
    const { id, name } = PAYLOAD.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    // Apart from the owner's own id, whatever that is.
    return PersonSchema.parse({ id: `user:invited-${id}`, name });
  } catch {
    return undefined;
  }
}
