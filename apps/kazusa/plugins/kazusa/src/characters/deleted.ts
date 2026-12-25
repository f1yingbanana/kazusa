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
import type {
  OpenClawConfig,
  OpenClawPluginApi,
} from "openclaw/plugin-sdk/core";
import { z } from "zod";
import { castOf } from "../console.ts";

/**
 * A deleted character, kept so they can come back: their workspace, moved into
 * the hidden `.deleted/` beside everyone's, with this record in it. Hidden
 * folders are nobody's workspace: not checked, updated or published, but saved
 * with the game. What else is stored about them stays where it is, by id.
 */
const DELETED = z.object({
  id: z.string(),
  name: z.string(),
  /** Real time, to list the latest first. */
  at: z.number(),
  /** Where their workspace was, from the Gateway's working directory. */
  workspace: z.string(),
  /** Their place in the cast, as `openclaw.json` had it. */
  entry: z.record(z.string(), z.unknown()),
  /** The group chats they were in. */
  groups: z.array(z.string()),
  /** Their World Wiki page, and what taking the links to it out changed. */
  page: z
    .object({
      path: z.string(),
      text: z.string(),
      edits: z.array(
        z.object({ path: z.string(), before: z.string(), after: z.string() }),
      ),
    })
    .optional(),
});
export type DeletedCharacter = z.infer<typeof DELETED>;

const RECORD = "deleted.json";

/** The folder of everyone's workspaces; the console's is apart from them. */
export function workspacesDir(
  api: OpenClawPluginApi,
  config: OpenClawConfig,
): string {
  const [anyone] = castOf(config);
  return anyone
    ? path.dirname(api.runtime.agent.resolveAgentWorkspaceDir(config, anyone))
    : path.resolve("workspaces");
}

/** Where the workspace of someone deleted is, among `workspaces`. */
export const deletedWorkspace = (workspaces: string, id: string): string =>
  path.join(workspaces, ".deleted", id);

export function readDeleted(
  workspaces: string,
  id: string,
): DeletedCharacter | undefined {
  try {
    const file = path.join(deletedWorkspace(workspaces, id), RECORD);
    const record = DELETED.parse(JSON.parse(readFileSync(file, "utf8")));
    return record.id === id ? record : undefined;
  } catch {
    return undefined;
  }
}

/** Everyone deleted, the latest first. */
export function listDeleted(workspaces: string): DeletedCharacter[] {
  const root = path.join(workspaces, ".deleted");
  return (existsSync(root) ? readdirSync(root) : [])
    .flatMap((id) => readDeleted(workspaces, id) ?? [])
    .sort((a, b) => b.at - a.at);
}

/** Moves the workspace of someone just deleted out of the way, to be kept. */
export function setAside(workspaces: string, record: DeletedCharacter): void {
  const workspace = path.resolve(record.workspace);
  const kept = deletedWorkspace(workspaces, record.id);
  mkdirSync(workspace, { recursive: true });
  writeFileSync(
    path.join(workspace, RECORD),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  mkdirSync(path.dirname(kept), { recursive: true });
  // Someone added by hand under the id of someone deleted, then deleted too:
  // the earlier one can't be restored, but nothing of theirs is lost.
  if (existsSync(kept)) renameSync(kept, `${kept}.${Date.now()}`);
  renameSync(workspace, kept);
}

/** Moves the workspace of someone deleted back to where it was. */
export function bringBack(workspaces: string, record: DeletedCharacter): void {
  const workspace = path.resolve(record.workspace);
  mkdirSync(path.dirname(workspace), { recursive: true });
  renameSync(deletedWorkspace(workspaces, record.id), workspace);
}

/** Once they are back: there is nothing left to restore. */
export function dropRecord(record: DeletedCharacter): void {
  rmSync(path.join(path.resolve(record.workspace), RECORD), { force: true });
}
