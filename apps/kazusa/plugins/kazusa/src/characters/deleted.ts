import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * A deleted character, kept so they can come back: their workspace, moved into
 * the hidden `.deleted/` beside everyone's, with this record in it. Hidden
 * folders are nobody's workspace: not checked, updated or published, but saved
 * with the game. What else is stored about them stays where it is, by id.
 *
 * The record is written before anything else changes, so whoever has one and
 * isn't in the cast is deleted, and can be restored, wherever a delete or a
 * restore was cut short.
 */
const DELETED = z.object({
  id: z.string(),
  name: z.string(),
  /** Real time, to list the latest first. */
  at: z.number(),
  /** Their own model in `openclaw.json`, when they had one. */
  model: z
    .union([
      z.string(),
      z.object({
        primary: z.string().optional(),
        fallbacks: z.array(z.string()).optional(),
      }),
    ])
    .optional(),
  /** The tools they couldn't use. */
  deny: z.array(z.string()).readonly(),
  /** The group chats they were in. */
  groups: z.array(z.string()),
  /** Their World Wiki page, and what taking the links to it out changed. */
  page: z
    .object({
      path: z.string(),
      text: z.string(),
      edits: z
        .array(
          z.object({ path: z.string(), before: z.string(), after: z.string() }),
        )
        .readonly(),
    })
    .optional(),
});
export type DeletedCharacter = z.infer<typeof DELETED>;

const RECORD = "deleted.json";
const KEPT = ".deleted";

/** Everyone's workspaces, in the Gateway's working directory. */
export const workspacesDir = (): string => path.resolve("workspaces");

/** The folder of someone deleted: put away, or where a stop left it. */
export const deletedFolder = (workspaces: string, id: string): string =>
  [path.join(workspaces, KEPT, id), path.join(workspaces, id)].find((folder) =>
    existsSync(path.join(folder, RECORD)),
  ) ?? path.join(workspaces, KEPT, id);

/** The record in someone's workspace, wherever that is. */
export function readRecord(
  workspace: string,
  id: string,
): DeletedCharacter | undefined {
  try {
    const file = path.join(workspace, RECORD);
    const record = DELETED.parse(JSON.parse(readFileSync(file, "utf8")));
    return record.id === id ? record : undefined;
  } catch {
    return undefined;
  }
}

export const readDeleted = (
  workspaces: string,
  id: string,
): DeletedCharacter | undefined =>
  readRecord(deletedFolder(workspaces, id), id);

/**
 * Whether someone's workspace is put away, even with a record nobody can read.
 * It is until a restore begins, and from the end of a delete.
 */
export const isSetAside = (workspaces: string, id: string): boolean =>
  existsSync(path.join(workspaces, KEPT, id));

/** A record that also has `groups`. */
export const withGroups = (
  record: DeletedCharacter,
  groups: readonly string[],
): DeletedCharacter => ({
  ...record,
  groups: [...new Set([...record.groups, ...groups])],
});

/** Everyone deleted, so none of `cast`, the latest first. */
export function listDeleted(
  workspaces: string,
  cast: readonly string[],
): DeletedCharacter[] {
  const ids = [workspaces, path.join(workspaces, KEPT)].flatMap((dir) =>
    existsSync(dir) ? readdirSync(dir) : [],
  );
  return [...new Set(ids)]
    .filter((id) => !cast.includes(id))
    .flatMap((id) => readDeleted(workspaces, id) ?? [])
    .sort((a, b) => b.at - a.at);
}

/** Says in someone's workspace that they are deleted. */
export function writeRecord(workspace: string, record: DeletedCharacter): void {
  mkdirSync(workspace, { recursive: true });
  const file = path.join(workspace, RECORD);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export const dropRecord = (workspace: string): void =>
  rmSync(path.join(workspace, RECORD), { force: true });

/** Moves a folder; one already there is kept, under another name. */
function move(from: string, to: string, spare: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  if (existsSync(to)) {
    mkdirSync(path.dirname(spare), { recursive: true });
    renameSync(to, `${spare}.${Date.now()}`);
  }
  renameSync(from, to);
}

/** Puts the workspace of someone deleted away. */
export function setAside(
  workspaces: string,
  id: string,
  workspace: string,
): void {
  const kept = path.join(workspaces, KEPT, id);
  move(workspace, kept, kept);
}

/**
 * Moves the workspace of someone deleted back among everyone's. A folder there
 * is a last write of theirs from while they were being deleted.
 */
export function bringBack(workspaces: string, id: string): string {
  const kept = deletedFolder(workspaces, id);
  const workspace = path.join(workspaces, id);
  if (kept !== workspace)
    move(kept, workspace, path.join(workspaces, KEPT, id));
  return workspace;
}
