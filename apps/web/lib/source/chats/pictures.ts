import {
  SendResponseSchema,
  SentPictureUploadResponseSchema,
  type SendResponse,
  type SentPictureSendPayload,
} from "@kazusa/client";
import { buildUrl, postJson, request } from "../http";

/** What the Gateway keeps and its describer takes. */
export const SENT_PICTURE_MAX_BYTES = 10_000_000;
export const SENT_PICTURE_TYPES = [
  "image/webp",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/avif",
] as const;

/** Past this on its longer side, a picture is scaled down before it goes. */
const LONGEST_SIDE = 2048;
/** A still picture at least this big is re-encoded even at a small size. */
const REENCODE_BYTES = 2_000_000;

/**
 * The picture as it is sent: as chosen when it is small already or a GIF (one
 * frame of it would lose the rest), else scaled to fit 2048 px and saved as
 * WebP, which every describer reads.
 */
export async function shrinkPicture(file: Blob): Promise<Blob> {
  if (file.type === "image/gif") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= LONGEST_SIDE && file.size < REENCODE_BYTES) return file;
    const scale = Math.min(1, LONGEST_SIDE / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const shrunk = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.85),
    );
    return shrunk && shrunk.size < file.size ? shrunk : file;
  } finally {
    bitmap.close();
  }
}

/** Keeps the picture on the Gateway; the answer names it for `sendPicture`. */
export async function uploadSentPicture(file: Blob): Promise<string> {
  const data = await request<unknown>(buildUrl("/kazusa/sent-picture/upload"), {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  return SentPictureUploadResponseSchema.parse(data).id;
}

/** Sends an uploaded picture once the picture model has described it. */
export async function sendPicture(
  payload: SentPictureSendPayload,
): Promise<SendResponse> {
  const data = await postJson<unknown>(
    buildUrl("/kazusa/sent-picture/send"),
    payload,
  );
  return SendResponseSchema.parse(data);
}
