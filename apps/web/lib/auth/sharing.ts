import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { PersonSchema, type Person } from "@kazusa/client";
import { z } from "zod";
import { cookieOf, cookieFor, same } from "./cookies";

/**
 * Who may enter this world besides its owner. A world is private until its
 * owner invites someone or lets anyone watch.
 *
 * It is this server's own file, beside the world's state
 * (`.state/kazusa/sharing.json`): it holds while the Gateway starts or is down,
 * a save's load leaves it, and a new world begins without it.
 */
const InviteSchema = z.object({
  id: z.uuid(),
  name: PersonSchema.shape.name,
  /** What their link carries: whoever has it is them. */
  token: z.string().min(22),
});
export type Invite = z.infer<typeof InviteSchema>;

const SharingSchema = z.object({
  /** Anyone with the world's address may watch. */
  watch: z.boolean(),
  invites: z.array(InviteSchema),
});
export type Sharing = z.infer<typeof SharingSchema>;

const PRIVATE: Sharing = { watch: false, invites: [] };

export const GUEST_COOKIE = "kazusa_guest";
/** As long as browsers keep one: taking an invite back is what ends it. */
const GUEST_MAX_AGE_S = 400 * 24 * 60 * 60;

function sharingFile(): string | undefined {
  const world = process.env.KAZUSA_WORLD_DIR?.trim();
  return world
    ? path.join(/* turbopackIgnore: true */ world, ".state/kazusa/sharing.json")
    : undefined;
}

let last: { readonly version: string; readonly sharing: Sharing } | undefined;

/**
 * Read on every request, so the file is only opened again once it changed.
 * Throws when there is one that can't be read: a change made from nothing would
 * drop every invite in it.
 */
function storedSharing(): Sharing {
  const file = sharingFile();
  const stat = file && statSync(file, { throwIfNoEntry: false });
  if (!stat) return PRIVATE;
  const version = `${file} ${stat.ino} ${stat.mtimeMs} ${stat.size}`;
  if (last?.version !== version)
    last = {
      version,
      sharing: SharingSchema.parse(JSON.parse(readFileSync(file, "utf8"))),
    };
  return last.sharing;
}

/** Nobody but the owner when the file can't be read. */
export function readSharing(): Sharing {
  try {
    return storedSharing();
  } catch {
    return PRIVATE;
  }
}

/** Whole or not at all, and read by nobody else on the machine. */
function writeSharing(sharing: Sharing): Sharing {
  const file = sharingFile();
  if (!file) throw new Error("This server doesn't know where its world is.");
  mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.tmp`;
  writeFileSync(partial, JSON.stringify(sharing), { mode: 0o600 });
  renameSync(partial, file);
  return sharing;
}

export function setWatching(watch: boolean): Sharing {
  return writeSharing({ ...storedSharing(), watch });
}

export function invite(name: string): Sharing {
  const { invites, ...rest } = storedSharing();
  const added: Invite = {
    id: randomUUID(),
    name,
    token: randomBytes(24).toString("base64url"),
  };
  return writeSharing({ ...rest, invites: [...invites, added] });
}

export function uninvite(id: string): Sharing {
  const { invites, ...rest } = storedSharing();
  return writeSharing({
    ...rest,
    invites: invites.filter((invited) => invited.id !== id),
  });
}

/** An invited friend as the world knows them, never the owner's own id. */
export function personOf({ id, name }: Invite): Person {
  return PersonSchema.parse({ id: `user:invited-${id}`, name });
}

function inviteWith(token: string): Invite | undefined {
  return readSharing().invites.find((invited) => same(invited.token, token));
}

/** The friend this `Cookie` header is from, while their invite stands. */
export function invitedPerson(cookieHeader: string | null): Person | undefined {
  const token = cookieOf(cookieHeader, GUEST_COOKIE);
  const invited = token && inviteWith(token);
  return invited ? personOf(invited) : undefined;
}

/** The cookie an invite link's token earns, or nothing for one taken back. */
export function guestCookie(
  request: Request,
  token: string,
): string | undefined {
  const invited = inviteWith(token);
  return (
    invited && cookieFor(request, GUEST_COOKIE, invited.token, GUEST_MAX_AGE_S)
  );
}
