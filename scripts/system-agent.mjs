#!/usr/bin/env node
/**
 * The system agent is the console: a brain of its own, outside the world, that
 * wears a character of the cast in the operator's chat
 * (`plugins/kazusa/src/console.ts`). Its tools and skills belong to the app,
 * not the world: they grow with each release, and a world outlives many. So
 * before every Gateway start this rewrites them:
 *
 * - Its entry: the world's config holds only `{ "$include": ... }`, and the
 *   included file, rewritten from `apps/kazusa/base.json`, holds the rest:
 *   tools, its workspace (in `.state`, apart from the cast's), name and cwd. No
 *   entry has keys beside an `$include`, or OpenClaw refuses every write under
 *   `agents.entries`.
 * - Its skills: Kazusa's own guides (`.agents/` at its root), copied into its
 *   workspace's `.agents/`. A copy, not a link: a link stores where Kazusa was,
 *   so moving the folder broke it, and some drives (FAT32, exFAT) can't hold
 *   one at all.
 *
 * A world whose system agent was a character of its own (ARONA, before the
 * console) is brought over first: she stays, a character like the rest, and the
 * console comes beside her.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Where the world's config finds it, relative to it (setup writes this too). */
export const SYSTEM_AGENT_INCLUDE = "./.state/kazusa/system-agent.json";

/** The console's agent id. */
export const CONSOLE_ID = "console";

/** The console's workspace, relative to the world: never in `workspaces/`. */
export const CONSOLE_WORKSPACE = "./.state/kazusa/console";

const worldOf = (root) => path.join(root, "apps/kazusa/world");

/** Whether `inner` is somewhere under `outer`. */
function within(inner, outer) {
  const relative = path.relative(outer, inner);
  if (relative === "" || path.isAbsolute(relative)) return false;
  return relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

/**
 * Makes `console` the world's system agent, its entry the include alone. The
 * one before it, a character with its own `$include`, becomes a plain entry
 * (`workspace`, `identity`). Returns what it changed, to report.
 */
export function migrateToConsole(world) {
  const configFile = path.join(world, "openclaw.json");
  if (!existsSync(configFile)) return [];
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  const agents = (config.agents ??= {});
  const entries = (agents.entries ??= {});
  const defaults = (agents.defaults ??= {});
  const before = defaults.systemAgent?.agentId;
  const entry = entries[CONSOLE_ID];
  if (
    before === CONSOLE_ID &&
    entry &&
    Object.keys(entry).length === 1 &&
    entry.$include === SYSTEM_AGENT_INCLUDE
  )
    return [];
  const changed = [];
  if (before && before !== CONSOLE_ID && entries[before]) {
    const { $include: _include, cwd: _cwd, ...rest } = entries[before];
    entries[before] = rest;
    changed.push(`${before} is a character like the rest now.`);
  }
  entries[CONSOLE_ID] = { $include: SYSTEM_AGENT_INCLUDE };
  defaults.systemAgent = { ...defaults.systemAgent, agentId: CONSOLE_ID };
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
  return [...changed, "The system agent is the console now."];
}

/**
 * Rewrites the included file from `base.json`, once setup has made a world.
 * Returns what changed in the world's config, to report.
 */
export function syncSystemAgent(root, world = worldOf(root)) {
  if (!existsSync(path.join(world, "openclaw.json"))) return [];
  const changed = migrateToConsole(world);
  const { systemAgent } = JSON.parse(
    readFileSync(path.join(root, "apps/kazusa/base.json"), "utf8"),
  );
  const target = path.join(world, SYSTEM_AGENT_INCLUDE);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(
    target,
    `${JSON.stringify(
      {
        workspace: CONSOLE_WORKSPACE,
        identity: { name: "Console" },
        // Its file tools start in the world's folder.
        cwd: path.resolve(world),
        ...systemAgent,
      },
      null,
      2,
    )}\n`,
  );
  return changed;
}

/**
 * Removes `target` without following it: a link (an older Kazusa's junction)
 * goes alone, never what it points at.
 */
function remove(target) {
  let stat;
  try {
    stat = lstatSync(target);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) unlinkSync(target);
  else rmSync(target, { recursive: true, force: true, maxRetries: 5 });
}

/** Whether anything, a dangling link included, is at `target`. */
function occupied(target) {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Puts a copy of `source` at `target`, whatever was there before. The copy is
 * made beside it first, and the old one goes only once the new one is in place,
 * so a copy that fails partway (a full disk) leaves the last one working. Both
 * spares end in `.tmp`, which every world's git ignores.
 */
function replaceWithCopy(source, target) {
  const fresh = `${target}.new.tmp`;
  const old = `${target}.old.tmp`;
  remove(fresh);
  remove(old);
  try {
    cpSync(source, fresh, { recursive: true, dereference: true });
  } catch (error) {
    remove(fresh);
    throw error;
  }
  const had = occupied(target);
  if (had) renameSync(target, old);
  try {
    renameSync(fresh, target);
  } catch (error) {
    if (had) renameSync(old, target);
    remove(fresh);
    throw error;
  }
  remove(old);
}

/**
 * Replaces the console's `.agents/` with a fresh copy of Kazusa's, once setup
 * has made a world. Returns where it went, or undefined when there was nothing
 * to do.
 */
export function syncSystemAgentSkills(root, world = worldOf(root)) {
  const source = path.join(root, ".agents");
  if (!existsSync(path.join(world, "openclaw.json")) || !existsSync(source))
    return undefined;
  const workspace = path.resolve(world, CONSOLE_WORKSPACE);
  mkdirSync(workspace, { recursive: true });
  // A hand-made world could put its state inside Kazusa's own guides.
  const from = realpathSync.native(source);
  const into = path.join(realpathSync.native(workspace), ".agents");
  if (from === into || within(into, from) || within(from, into))
    throw new Error(
      `The console's workspace overlaps Kazusa's own guides: ${workspace}`,
    );
  const target = path.join(workspace, ".agents");
  replaceWithCopy(source, target);
  return target;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  // A world elsewhere (a lab) by its folder; else the live one.
  const world = process.argv[2] ? path.resolve(process.argv[2]) : worldOf(root);
  for (const line of syncSystemAgent(root, world)) console.log(line);
  syncSystemAgentSkills(root, world);
}
