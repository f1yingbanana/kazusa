import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import type { Migration } from "./index.ts";

/**
 * #151, the console: the system agent is a brain of its own now (`console.ts`),
 * and the character it was (ARONA) lives in the world like everyone, the one
 * the console wears. `scripts/system-agent.mjs` moved the config before the
 * Gateway started; this moves her files. Her World Wiki page is who she is, and
 * OpenClaw reads every file below into her own turns now:
 *
 * - `IDENTITY.md` and `SOUL.md`: the system agent's card and rules, which are the
 *   console's (`kazusa-deliveries#console`);
 * - `USER.md`: what Settings → Profile said of the operator, for the console
 *   alone;
 * - `.agents/`: Kazusa's own guides, copied for the system agent; the console has
 *   its own copy now (`scripts/system-agent.mjs`).
 *
 * Her files go only with a page of hers, so she is never left with no card at
 * all. Either way the console thinks with the model and reasoning she was given
 * as the system agent, unless it has its own.
 */
export interface AronaInWorldDeps {
  /** Who the console wears: the world's system agent until now. */
  readonly face: () => string | undefined;
  readonly workspaceOf: (id: string) => string;
  readonly hasPage: (id: string) => boolean;
  /**
   * Gives the console `id`'s model choices, unless it has its own; whether it
   * did.
   */
  readonly keepModel: (id: string) => Promise<boolean>;
}

export const OLD_FILES = [
  "IDENTITY.md",
  "SOUL.md",
  "USER.md",
  ".agents",
] as const;

export function aronaInWorldMigration(deps: AronaInWorldDeps): Migration {
  return {
    id: "0151-arona-in-world",
    run: async () => {
      const id = deps.face();
      if (!id) return undefined;
      const kept = await deps.keepModel(id);
      const workspace = deps.workspaceOf(id);
      // Their card stays until a page of theirs can take its place.
      const gone = (deps.hasPage(id) ? OLD_FILES : []).filter((name) => {
        const file = path.join(workspace, name);
        if (!existsSync(file)) return false;
        rmSync(file, { recursive: true, force: true });
        return true;
      });
      const did = [
        ...(gone.length ? [`their ${gone.join(", ")} went`] : []),
        ...(kept ? ["the console keeps their model"] : []),
      ];
      return did.length
        ? `${id} lives in the world: ${did.join("; ")}`
        : undefined;
    },
  };
}
