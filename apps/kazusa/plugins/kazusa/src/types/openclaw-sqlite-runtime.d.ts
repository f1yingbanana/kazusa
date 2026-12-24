/** The part of OpenClaw's SQLite runtime used here; its package has no types. */
declare module "openclaw/plugin-sdk/sqlite-runtime" {
  import type { DatabaseSync } from "node:sqlite";

  /** An agent's own database, made with its schema when it isn't there. */
  export function openOpenClawAgentDatabase(options: {
    readonly agentId: string;
    readonly path?: string;
    readonly env?: NodeJS.ProcessEnv;
  }): { readonly db: DatabaseSync };
}
