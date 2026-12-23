import {
  findModelInCatalog,
  loadPreparedModelCatalog,
} from "openclaw/plugin-sdk/agent-runtime";
import { splitModelRef } from "./selection.ts";

/**
 * Has `agentId`'s own model catalog list `modelRef` before a turn runs on it.
 *
 * OpenClaw keeps a catalog per agent, and a turn on a model its agent's lacks
 * fails ("Unknown model"). "Refresh models" refreshes only the world's, so a
 * character's catches up here, when it needs to. Refreshing everyone's along
 * with the world's held a 181-agent Gateway up for 2 to 6 s (lab, 2026-12-23).
 */
export async function ensureInOwnCatalog(
  agentId: string,
  modelRef: string,
  load: typeof loadPreparedModelCatalog = loadPreparedModelCatalog,
): Promise<void> {
  const ref = splitModelRef(modelRef);
  if (!ref) return;
  const catalog = await load({ agentId, readOnly: true });
  if (findModelInCatalog(catalog, ref.provider, ref.model)) return;
  await load({
    agentId,
    refreshFullCatalog: true,
    providerDiscoveryProviderIds: [ref.provider],
  });
}
