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
 *   alone.
 *
 * Only with a page of hers, so she is never left with no card at all.
 */
export interface AronaInWorldDeps {
  /** Who the console wears: the world's system agent until now. */
  readonly face: () => string | undefined;
  readonly workspaceOf: (id: string) => string;
  readonly hasPage: (id: string) => boolean;
}

export const OLD_FILES = ["IDENTITY.md", "SOUL.md", "USER.md"] as const;

export function aronaInWorldMigration(deps: AronaInWorldDeps): Migration {
  return {
    id: "0151-arona-in-world",
    run: () => {
      const id = deps.face();
      if (!id || !deps.hasPage(id)) return Promise.resolve(undefined);
      const workspace = deps.workspaceOf(id);
      const gone = OLD_FILES.filter((name) => {
        const file = path.join(workspace, name);
        if (!existsSync(file)) return false;
        rmSync(file);
        return true;
      });
      return Promise.resolve(
        gone.length
          ? `${id} lives in the world: their ${gone.join(", ")} went`
          : undefined,
      );
    },
  };
}
