import {
  GeneralSettingsSchema,
  type GeneralSettings,
  type GeneralSettingsSavePayload,
  type WorldPictureKind,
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

/** Where the world's cover or display picture is shown from, by its version. */
export function worldPictureUrl(kind: WorldPictureKind, version: string) {
  return buildUrl("/kazusa/general/picture", { kind, v: version });
}

export async function uploadWorldPicture(
  kind: WorldPictureKind,
  file: Blob,
): Promise<GeneralSettings> {
  const data = await request<unknown>(
    buildUrl("/kazusa/general/picture/upload", { kind }),
    {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    },
  );
  return GeneralSettingsSchema.parse(data);
}

export async function removeWorldPicture(
  kind: WorldPictureKind,
): Promise<GeneralSettings> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/general/picture/remove", { kind }),
    {},
  );
  return GeneralSettingsSchema.parse(data);
}
