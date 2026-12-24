import { existsSync } from "node:fs";
import path from "node:path";
import { AVATAR_TYPES } from "../characters/avatar.ts";
import { readStickers } from "../stickers/stickers.ts";
import {
  commitOf,
  githubRepo,
  originOf,
  PLAY,
  worldGit,
} from "../world/repo.ts";

/** A file in the world on GitHub, at the creator's commit the world stands on. */
export interface WorldOnGitHub {
  readonly repo: string;
  readonly commit: string;
  readonly root: string;
}

/** The world's repository on GitHub and its commit; none off GitHub. */
export function worldOnGitHub(world: string): WorldOnGitHub | undefined {
  const git = worldGit(world);
  if (!git) return undefined;
  const origin = originOf(git);
  const repo = origin ? githubRepo(origin) : undefined;
  const commit = commitOf(git, PLAY) ?? commitOf(git, "HEAD");
  return repo && commit ? { repo, commit, root: world } : undefined;
}

/** A world file's public address, or none when it is outside the world. */
export function rawUrl(world: WorldOnGitHub, file: string): string | undefined {
  const relative = path.relative(world.root, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    return undefined;
  const parts = relative.split(path.sep).map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${world.repo}/${world.commit}/${parts}`;
}

/**
 * Characters' avatars and stickers as pictures anyone on the internet can
 * fetch: the world's own files on GitHub, which Discord shows. A picture the
 * creator never committed has no address there, and shows nothing. The
 * repository and commit are looked up at most once a minute.
 */
export function publicPictures(deps: {
  readonly world: string;
  readonly workspaceOf: (agentId: string) => string | undefined;
}): {
  readonly avatarOf: (agentId: string) => string | undefined;
  readonly stickerOf: (agentId: string, name: string) => string | undefined;
} {
  let cached: { at: number; value: WorldOnGitHub | undefined } | undefined;
  const github = () => {
    if (!cached || Date.now() - cached.at > 60_000)
      cached = { at: Date.now(), value: worldOnGitHub(deps.world) };
    return cached.value;
  };
  const urlOf = (
    agentId: string,
    pick: (workspace: string) => string | undefined,
  ) => {
    const world = github();
    const workspace = deps.workspaceOf(agentId);
    if (!world || !workspace) return undefined;
    const file = pick(workspace);
    return file ? rawUrl(world, file) : undefined;
  };
  return {
    avatarOf: (agentId) =>
      urlOf(agentId, (workspace) =>
        AVATAR_TYPES.map(([ext]) => path.join(workspace, `avatar.${ext}`)).find(
          (file) => existsSync(file),
        ),
      ),
    stickerOf: (agentId, name) =>
      urlOf(
        agentId,
        (workspace) => readStickers(workspace).stickers.get(name)?.file,
      ),
  };
}
