import {
  MilestonesResponseSchema,
  type MilestonesResponse,
} from "@kazusa/client";
import { buildUrl, request } from "../http";

export const MILESTONES_KEY = "kazusa/milestones";

/** When the world first did things; its owner's only. */
export async function fetchMilestones(): Promise<MilestonesResponse> {
  const data = await request<unknown>(buildUrl("/kazusa/milestones"));
  return MilestonesResponseSchema.parse(data);
}
