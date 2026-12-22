import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import {
  MUSIC_WHEN_MAX,
  MusicNameSchema,
  type MusicKind,
} from "@kazusa/client";
import { z } from "zod";
import { writeWhole } from "../editor/files.ts";
import { pictureVersion } from "../pictures.ts";

/** What every browser that runs the client plays. */
const AUDIO_TYPES: Readonly<Record<string, string>> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
};

const DESCRIBED = z.record(MusicNameSchema, z.string().trim().min(1));

/** `shared/music/music.json`: when each folder of tracks fits. */
const MANIFEST = z.object({ moods: DESCRIBED, misreads: DESCRIBED });
type Manifest = z.infer<typeof MANIFEST>;

export interface Track {
  readonly name: string;
  readonly file: string;
  readonly contentType: string;
  readonly version: string;
  readonly bytes: number;
}

/** One folder of tracks that fit the same moment. */
export interface TrackSet {
  /** When it fits, in the words the decision model chooses by. */
  readonly when: string;
  readonly tracks: readonly Track[];
}

export type TrackSets = ReadonlyMap<string, TrackSet>;
export type MusicLibrary = Readonly<Record<MusicKind, TrackSets>>;

function readTracks(dir: string): Track[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const tracks = entries.flatMap((entry) => {
    const { name, ext } = path.parse(entry);
    const contentType = AUDIO_TYPES[ext.slice(1).toLowerCase()];
    if (!contentType || !MusicNameSchema.safeParse(name).success) return [];
    const file = path.join(dir, entry);
    const found = statSync(file, { throwIfNoEntry: false });
    return found?.isFile()
      ? [
          {
            name,
            file,
            contentType,
            version: pictureVersion(found.mtimeMs),
            bytes: found.size,
          },
        ]
      : [];
  });
  // As people count: 2 before 10.
  return tracks.sort((a, b) =>
    a.name.localeCompare(b.name, "en", { numeric: true }),
  );
}

/** Throws on one that can't be read, so an edit never writes over it. */
function readManifest(dir: string): Manifest {
  const file = path.join(dir, "music.json");
  if (!existsSync(file)) return { moods: {}, misreads: {} };
  return MANIFEST.parse(JSON.parse(readFileSync(file, "utf8")));
}

/**
 * The world's music, `shared/music/`: `music.json` says when each mood fits,
 * and `<mood>/` holds its tracks. Empty for a world without music.
 */
export function readMusic(dir: string): MusicLibrary {
  let manifest: Manifest;
  try {
    manifest = readManifest(dir);
  } catch {
    manifest = { moods: {}, misreads: {} };
  }
  const read = (described: Readonly<Record<string, string>>): TrackSets =>
    new Map(
      Object.entries(described).map(([name, when]) => [
        name,
        { when, tracks: readTracks(path.join(dir, name)) },
      ]),
    );
  return { moods: read(manifest.moods), misreads: read(manifest.misreads) };
}

/** Those with a track: nothing is ever chosen that can't play. */
export const playable = (sets: TrackSets): TrackSets =>
  new Map([...sets].filter(([, { tracks }]) => tracks.length > 0));

const label = (name: string): string => name.replaceAll("-", " ");

/** Adds a mood, or changes when it fits. */
export function describeMood(
  dir: string,
  kind: MusicKind,
  name: string,
  when: string,
): void {
  const manifest = readManifest(dir);
  // Both kinds keep their tracks beside each other, in folders by name.
  if (Object.hasOwn(manifest[kind === "moods" ? "misreads" : "moods"], name))
    throw new Error(`There is already a "${label(name)}". Use another name.`);
  if (when.length > MUSIC_WHEN_MAX)
    throw new Error(`Keep it under ${MUSIC_WHEN_MAX} characters.`);
  manifest[kind][name] = when;
  writeManifest(dir, manifest);
}

function writeManifest(dir: string, manifest: Manifest): void {
  writeWhole(
    path.join(dir, "music.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

const known = (manifest: Manifest, name: string): boolean =>
  Object.hasOwn(manifest.moods, name) || Object.hasOwn(manifest.misreads, name);

/** Removes a mood and its tracks. */
export function removeMood(dir: string, name: string): void {
  const manifest = readManifest(dir);
  if (!known(manifest, name)) return;
  delete manifest.moods[name];
  delete manifest.misreads[name];
  writeManifest(dir, manifest);
  rmSync(path.join(dir, name), { recursive: true, force: true });
}

export function removeTrack(dir: string, name: string, track: string): void {
  if (!known(readManifest(dir), name)) return;
  for (const { name: one, file } of readTracks(path.join(dir, name)))
    if (one === track) rmSync(file, { force: true });
}

/** `mp3` or `m4a` by the bytes themselves, whatever the browser called them. */
function audioType(bytes: Buffer): string | undefined {
  if (bytes.toString("latin1", 0, 3) === "ID3") return "mp3";
  // An MPEG frame's sync; without a layer it would be AAC in ADTS.
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && bytes[1] & 0x06)
    return "mp3";
  return bytes.toString("latin1", 4, 8) === "ftyp" ? "m4a" : undefined;
}

/** Adds a track to a mood there is; a name already taken gets a number. */
export function addTrack(
  dir: string,
  name: string,
  track: string,
  bytes: Buffer,
): void {
  if (!known(readManifest(dir), name))
    throw new Error(`There is no "${label(name)}" to add it to.`);
  const type = audioType(bytes);
  if (!type) throw new Error("Use an MP3 or M4A file.");
  const folder = path.join(dir, name);
  const taken = new Set(readTracks(folder).map((one) => one.name));
  let free = track;
  for (let number = 2; taken.has(free); number++) free = `${track}-${number}`;
  writeWhole(path.join(folder, `${free}.${type}`), bytes);
}
