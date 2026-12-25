import {
  PersonSchema,
  VIEWER_PERSON_HEADER,
  VIEWER_ROLE_HEADER,
  writePerson,
} from "@kazusa/client";
import { z } from "zod";
import { accessError, requireMaintainer } from "../../lib/auth/access";
import { recheckStreams } from "../../lib/auth/open-streams";
import {
  invite,
  personOf,
  readSharing,
  setWatching,
  uninvite,
  type Invite,
  type Sharing,
} from "../../lib/auth/sharing";
import { readSmallJson } from "../../lib/read-capped";

const GATEWAY_TIMEOUT_MS = 3_000;

const ChangeSchema = z.union([
  z.strictObject({ watch: z.boolean() }),
  z.strictObject({ invite: PersonSchema.shape.name }),
  z.strictObject({ uninvite: z.uuid() }),
]);

const answer = (sharing: Sharing): Response =>
  Response.json(sharing, { headers: { "Cache-Control": "no-store" } });

/** Who may enter this world, invite links included: only its owner's to see. */
export function GET(request: Request): Response {
  return requireMaintainer(request) ?? answer(readSharing());
}

/** Lets anyone watch or not, invites a friend, or takes an invite back. */
export async function POST(request: Request): Promise<Response> {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const { data } = ChangeSchema.safeParse(await readSmallJson(request));
  if (!data) return accessError(400, "That change isn't valid.");
  try {
    return await apply(data);
  } catch (error) {
    console.error("sharing not changed", error);
    return accessError(500, "The sharing settings couldn't be saved.");
  }
}

async function apply(data: z.infer<typeof ChangeSchema>): Promise<Response> {
  if ("invite" in data) return answer(invite(data.invite));
  if ("watch" in data) {
    const sharing = setWatching(data.watch);
    recheckStreams();
    return answer(sharing);
  }
  const gone = readSharing().invites.find(({ id }) => id === data.uninvite);
  const sharing = uninvite(data.uninvite);
  recheckStreams();
  if (gone) await stopPlaying(gone);
  return answer(sharing);
}

/**
 * Hands back the character they played. A Gateway that doesn't answer does it
 * by itself once they have been away a while (`stage/absence.ts`).
 */
async function stopPlaying(gone: Invite): Promise<void> {
  const base = (
    process.env.KAZUSA_GATEWAY_URL ?? "http://127.0.0.1:18789"
  ).replace(/\/+$/, "");
  await fetch(`${base}/kazusa/player`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENCLAW_GATEWAY_TOKEN?.trim() ?? ""}`,
      "Content-Type": "application/json",
      [VIEWER_ROLE_HEADER]: "collaborator",
      [VIEWER_PERSON_HEADER]: writePerson(personOf(gone)),
    },
    body: JSON.stringify({ characterId: null }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  }).catch(() => undefined);
}
