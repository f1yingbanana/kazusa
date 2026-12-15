import { readFileSync } from "node:fs";
import path from "node:path";
import {
  GeneralSettingsSavePayloadSchema,
  type GeneralSettings,
  type GeneralSettingsSavePayload,
  type WorldPackage,
} from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { castOf, createConsole } from "../console.ts";
import { currentConfig } from "../current-config.ts";
import { writeWhole } from "../editor/files.ts";
import {
  createRouteRegistrar,
  readJsonBody,
  sendJson,
} from "../http/helpers.ts";
import { readWorldPackage, WORLD_PACKAGE } from "./package.ts";

/** What General shows of a world's `package.json`. */
export function generalOf(
  world: WorldPackage,
  cast: readonly string[],
): GeneralSettings {
  const { kazusa } = world;
  const inCast = (id: string | undefined) =>
    id && cast.includes(id) ? id : null;
  return {
    displayName: world.displayName ?? world.name,
    description: world.description ?? "",
    ...(world.version ? { version: world.version } : {}),
    systemAgent: inCast(kazusa.systemAgent),
    defaultUserCharacter: inCast(kazusa.defaultUserCharacter),
    defaultGroups: [
      ...new Set([
        ...(kazusa.defaultGroup ? [kazusa.defaultGroup] : []),
        ...(kazusa.defaultGroups ?? []),
      ]),
    ],
    defaultCharacters: (kazusa.defaultCharacters ?? []).filter((id) =>
      cast.includes(id),
    ),
  };
}

/**
 * `raw`, the parsed `package.json`, with `change` applied under the manifest's
 * own names. Refuses ids outside the cast, and the system agent being who is
 * played (now, or in a new game): one person can't be both.
 */
export function applyGeneral(
  raw: Record<string, unknown>,
  change: GeneralSettingsSavePayload,
  context: { readonly cast: readonly string[]; readonly playing?: string },
): Record<string, unknown> {
  const kazusa = { ...(raw.kazusa as Record<string, unknown>) };
  const next: Record<string, unknown> = { ...raw, kazusa };
  const known = (id: string) => {
    if (!context.cast.includes(id))
      throw new Error(`Character not found: ${id}`);
    return id;
  };
  const set = (
    target: Record<string, unknown>,
    key: string,
    value: unknown,
  ) => {
    if (value === null || value === undefined) delete target[key];
    else target[key] = value;
  };
  if (change.displayName !== undefined)
    set(next, "displayName", change.displayName.trim());
  if (change.description !== undefined)
    set(next, "description", change.description.trim() || undefined);
  if (change.systemAgent !== undefined)
    set(kazusa, "systemAgent", change.systemAgent && known(change.systemAgent));
  if (change.defaultUserCharacter !== undefined)
    set(
      kazusa,
      "defaultUserCharacter",
      change.defaultUserCharacter && known(change.defaultUserCharacter),
    );
  if (change.defaultGroups !== undefined) {
    delete kazusa.defaultGroup;
    set(
      kazusa,
      "defaultGroups",
      change.defaultGroups.length ? change.defaultGroups : undefined,
    );
  }
  if (change.defaultCharacters !== undefined)
    set(kazusa, "defaultCharacters", change.defaultCharacters.map(known));
  const face = kazusa.systemAgent;
  if (face !== undefined && face === context.playing)
    throw new Error(
      "You're already playing as them. Play someone else, or nobody, to make them the console operator.",
    );
  if (face !== undefined && face === kazusa.defaultUserCharacter)
    throw new Error(
      "A new game plays them, so they can't be the console operator too.",
    );
  return next;
}

/**
 * Settings → General (`GET /kazusa/general`, `POST /kazusa/general/save`): the
 * world's `package.json`, who the system agent appears as among it. A change of
 * who it wears stops the console's turn and what waited for it: the next starts
 * as the new one.
 */
export function registerGeneral(
  api: OpenClawPluginApi,
  deps: {
    readonly playing: () => Promise<{ readonly id: string } | undefined>;
    /** Stops the console's turn and clears what waits for it. */
    readonly restartConsole: (agentId: string) => Promise<void>;
    readonly worldDir?: string;
  },
): void {
  const route = createRouteRegistrar(api);
  const dir = deps.worldDir ?? process.cwd();
  const file = path.join(dir, WORLD_PACKAGE);
  const systemConsole = createConsole(api, dir);
  const read = (): GeneralSettings => {
    const world = readWorldPackage(dir);
    if (!world) throw new Error(`This world has no ${WORLD_PACKAGE}.`);
    return generalOf(world, castOf(currentConfig(api)));
  };

  route("general", "GET", async (_req, res) => {
    sendJson(res, 200, read());
  });

  route("general/save", "POST", async (req, res) => {
    const change = GeneralSettingsSavePayloadSchema.parse(
      await readJsonBody(req),
    );
    // Asked first: from reading the manifest to writing it, nothing waits, so
    // two saves never write over each other with a stale copy.
    const playing = (await deps.playing())?.id;
    const before = systemConsole.member();
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<
      string,
      unknown
    >;
    const next = applyGeneral(raw, change, {
      cast: castOf(currentConfig(api)),
      ...(playing ? { playing } : {}),
    });
    writeWhole(file, `${JSON.stringify(next, null, 2)}\n`);
    const agent = systemConsole.agent();
    if (agent && systemConsole.member() !== before)
      await deps.restartConsole(agent);
    sendJson(res, 200, read());
  });
}
