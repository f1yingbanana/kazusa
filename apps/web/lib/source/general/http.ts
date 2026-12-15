import {
  GeneralSettingsSchema,
  type GeneralSettings,
  type GeneralSettingsSavePayload,
} from "@kazusa/client";
import { buildUrl, postJson, request } from "../http";

export const GENERAL_KEY = "kazusa/general";

export async function fetchGeneral(): Promise<GeneralSettings> {
  const data = await request<unknown>(buildUrl("/kazusa/general"));
  return GeneralSettingsSchema.parse(data);
}

export async function saveGeneral(
  payload: GeneralSettingsSavePayload,
): Promise<GeneralSettings> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/general/save"),
    payload,
  );
  return GeneralSettingsSchema.parse(data);
}
