import { statfsSync } from "node:fs";

/**
 * What can be wrong with a world's file, or with bringing a world in, that
 * people can do something about.
 */
export type FileProblem =
  | { readonly problem: "other" | "damaged" }
  | {
      readonly problem: "newer";
      readonly version: string;
      readonly here: string;
    }
  | {
      readonly problem: "no-room";
      readonly needed: number;
      readonly free: number;
    }
  /** Another world took its place, or was set up already. */
  | { readonly problem: "replaced" | "set-up" }
  /** Nobody is in the world, so its file couldn't be opened. */
  | { readonly problem: "empty" }
  /** A page of the world's holds a key. */
  | { readonly problem: "key"; readonly file: string };

/** One that says which, so the interface can say it in the reader's language. */
export class WorldFileError extends Error {
  readonly about: FileProblem;
  constructor(message: string, about: FileProblem, cause?: unknown) {
    super(message, { cause });
    this.about = about;
  }
}

/** Room to leave on the disk, so what else runs there goes on. */
const SPARE = 200 * 1024 ** 2;

const freeBytes = (dir: string): number => {
  const { bavail, bsize } = statfsSync(dir);
  return bavail * bsize;
};

const gigabytes = (bytes: number): string =>
  `${Math.max(0.1, bytes / 1024 ** 3).toFixed(1)} GB`;

/** Refuses what would fill the disk that `dir` is on. */
export function needRoom(dir: string, bytes: number): void {
  const free = freeBytes(dir);
  if (free < bytes + SPARE)
    throw new WorldFileError(
      `There isn't enough free space: it needs ${gigabytes(bytes + SPARE)}, and ${gigabytes(free)} is free.`,
      { problem: "no-room", needed: bytes + SPARE, free },
    );
}
