import { readFileSync } from "node:fs";
import path from "node:path";
import { splitPictureName } from "@kazusa/client";
import { z } from "zod";
import {
  fileMtime,
  pictureVersion,
  readPictures,
  type Picture,
  type PictureSource,
} from "../pictures.ts";
import {
  byFileName,
  portraitsDir,
  readPortraitFiles,
  readPortraitsManifest,
} from "../scene/portrait-files.ts";

/** `stickers/stickers.json`: what the files can't say. */
const MANIFEST = z.object({
  /** Every outfit but the usual clothes, by the word that prefixes its names. */
  outfits: z.record(z.string(), z.string().trim().min(1)).optional(),
  stickers: z
    .record(
      z.string(),
      z
        .object({
          look: z.string().trim().min(1).optional(),
          /** Not one of theirs, though their portrait could give it. */
          hidden: z.boolean().optional().catch(undefined),
        })
        .loose(),
    )
    .optional(),
});

export interface Sticker extends PictureSource {
  readonly name: string;
  /** The file's mtime in base 36: a new file is a new URL. */
  readonly version: string;
  /** What it shows, mood first. */
  readonly look: string;
  /** What is worn, when it isn't the usual clothes. */
  readonly outfit?: string;
  /** That outfit's word, as a character's `outfit` state names it. */
  readonly outfitWord?: string;
}

export interface StickerSet {
  /** By name, sorted. */
  readonly stickers: ReadonlyMap<string, Sticker>;
  /** Outfit word → what is worn, for outfits some sticker shows. */
  readonly outfits: ReadonlyMap<string, string>;
}

const EMPTY: StickerSet = { stickers: new Map(), outfits: new Map() };

/** The manifest, or none when it is missing or broken: names alone. */
function readManifest(file: string): z.infer<typeof MANIFEST> {
  try {
    return MANIFEST.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return {};
  }
}

/**
 * Outfit word → what is worn, as a workspace's `stickers/stickers.json`
 * declares them, whether or not a sticker shows them. Portraits share this
 * vocabulary.
 */
export function declaredOutfits(
  workspace: string,
): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(
      readManifest(path.join(workspace, "stickers", "stickers.json")).outfits ??
        {},
      // A blank word names nothing anyone could wear or be told of.
    ).filter(([word]) => word.trim() !== ""),
  );
}

/**
 * The stickers a workspace's packed portraits give, each the square its
 * outfit's `placement.sticker` in `portraits.json` names. A whole portrait
 * gives none, since one put there by hand may be framed any way.
 */
export function cutStickers(workspace: string): Picture[] {
  const portraits = readPortraitsManifest(workspace);
  const { placement = {} } = portraits;
  if (!Object.values(placement).some(({ sticker }) => sticker)) return [];
  const manifest = readManifest(
    path.join(workspace, "stickers", "stickers.json"),
  );
  const outfits = new Map(Object.entries(manifest.outfits ?? {}));
  const dir = portraitsDir(workspace);
  const written = fileMtime(path.join(dir, "portraits.json")) ?? 0;
  return readPortraitFiles(workspace, portraits).flatMap(
    (portrait): Picture[] => {
      const { name, file } = portrait;
      if (path.dirname(file) === dir || manifest.stickers?.[name]?.hidden)
        return [];
      const { prefix = "" } = splitPictureName(name, outfits);
      const cut = placement[name]?.sticker ?? placement[prefix]?.sticker;
      const modified = Math.max(portrait.modified, written);
      return cut
        ? [{ ...portrait, contentType: "image/webp", modified, cut }]
        : [];
    },
  );
}

/**
 * A workspace's stickers: the files in `stickers/`, and those its portraits
 * give, where a file of the same name wins.
 */
export function readStickerFiles(workspace: string): Picture[] {
  const files = readPictures(path.join(workspace, "stickers")) ?? [];
  const names = new Set(files.map(({ name }) => name));
  const cuts = cutStickers(workspace).filter(({ name }) => !names.has(name));
  return cuts.length ? [...files, ...cuts].sort(byFileName) : files;
}

const sets = new Map<
  string,
  { readonly key: string; readonly set: StickerSet }
>();

/**
 * A workspace's stickers (`<workspace>/stickers/`), read from disk on every
 * call and parsed again whenever a picture or the manifest changes, so edits
 * apply from the next turn without a restart. Synchronous, for tool factories.
 * A broken manifest leaves the pictures usable under their bare names.
 */
export function readStickers(workspace: string): StickerSet {
  const dir = path.join(workspace, "stickers");
  const manifestFile = path.join(dir, "stickers.json");
  const pictures = readStickerFiles(workspace);
  if (pictures.length === 0) return EMPTY;
  const key = JSON.stringify([
    fileMtime(manifestFile) ?? null,
    pictures.map(({ name, file, modified }) => [name, file, modified]),
  ]);
  const cached = sets.get(dir);
  if (cached?.key === key) return cached.set;

  const manifest = readManifest(manifestFile);
  const declared = new Map(Object.entries(manifest.outfits ?? {}));
  const stickers = new Map<string, Sticker>();
  const outfits = new Map<string, string>();
  for (const picture of pictures) {
    const { name, modified } = picture;
    const { prefix: outfitWord, rest } = splitPictureName(name, declared);
    const mood = rest.replaceAll("-", " ");
    const outfit = outfitWord ? declared.get(outfitWord) : undefined;
    if (outfitWord && outfit) outfits.set(outfitWord, outfit);
    stickers.set(name, {
      ...picture,
      version: pictureVersion(modified),
      look: manifest.stickers?.[name]?.look ?? mood,
      ...(outfitWord && outfit ? { outfit, outfitWord } : {}),
    });
  }
  const set = { stickers, outfits };
  sets.set(dir, { key, set });
  return set;
}

/**
 * The stickers a character is offered: those of what they are wearing (`worn`,
 * an outfit's word, or nothing in the usual clothes), or where that outfit has
 * none, those that name no outfit. Not every world draws stickers per outfit.
 */
export function wornStickers(
  set: StickerSet,
  worn: string | undefined,
): Sticker[] {
  const of = (outfit: string | undefined) =>
    [...set.stickers.values()].filter(
      ({ outfitWord }) => outfitWord === outfit,
    );
  const theirs = of(worn);
  return theirs.length ? theirs : of(undefined);
}

/**
 * What everyone reads for a sticker, frozen when it is sent: "Aris, laughing
 * with eyes shut, in a maid dress".
 */
export function stickerText(senderName: string, sticker: Sticker): string {
  return [
    senderName,
    sticker.look,
    ...(sticker.outfit ? [`in ${sticker.outfit}`] : []),
  ].join(", ");
}

/** Browser URL of a sent sticker; the version keeps it cacheable forever. */
export function stickerUrl(
  agentId: string,
  sticker: { readonly name: string; readonly v: string },
): string {
  const query = new URLSearchParams({
    id: agentId,
    name: sticker.name,
    v: sticker.v,
  });
  return `/kazusa/sticker?${query}`;
}
