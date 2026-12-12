import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { pictureType, writeWhole } from "../editor/files.ts";
import type { PictureRef } from "../messaging/conversations.ts";
import { sentPicturesDir } from "./place.ts";

/** The largest picture a person may send, as OpenClaw's describer takes it. */
export const SENT_PICTURE_MAX_BYTES = 10_000_000;

const CONTENT_TYPES: Readonly<Record<PictureRef["ext"], string>> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  avif: "image/avif",
};

export const sentPictureType = (ref: PictureRef): string =>
  CONTENT_TYPES[ref.ext];

export const sentPictureFile = (ref: PictureRef, dir = sentPicturesDir()) =>
  path.join(dir, `${ref.id}.${ref.ext}`);

/** `<hash>.<ext>`, how the client names a picture it uploaded. */
export const sentPictureName = (ref: PictureRef): string =>
  `${ref.id}.${ref.ext}`;

export function parseSentPictureName(name: string): PictureRef | undefined {
  const match = /^([a-f0-9]{64})\.(webp|png|jpg|gif|avif)$/.exec(name);
  return match
    ? { id: match[1], ext: match[2] as PictureRef["ext"] }
    : undefined;
}

export const sentPictureUrl = (ref: PictureRef): string =>
  `/kazusa/sent-picture?${new URLSearchParams({ id: sentPictureName(ref) })}`;

/**
 * Keeps a picture under the hash of its bytes, so sending it twice keeps it
 * once. Undefined when the bytes aren't a raster picture of the type claimed.
 */
export function keepSentPicture(
  bytes: Buffer,
  claimed: string | undefined,
  dir = sentPicturesDir(),
): PictureRef | undefined {
  const type = pictureType(bytes, claimed);
  if (!type) return undefined;
  const ref: PictureRef = {
    id: createHash("sha256").update(bytes).digest("hex"),
    ext: type.ext as PictureRef["ext"],
  };
  const file = sentPictureFile(ref, dir);
  if (!existsSync(file)) writeWhole(file, bytes);
  return ref;
}
