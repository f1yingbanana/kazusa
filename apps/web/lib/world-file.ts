import type { FileProblem } from "../../kazusa/plugins/kazusa/src/world/file-problem.ts";
import { runScript, tracking, type WorldDownload } from "./run-script";

/** The save being made into a file to download, or the last one that was. */
interface Packing {
  readonly ref: string;
  progress?: WorldDownload;
  /** What the browser calls it, once it's ready. */
  name?: string;
  commit?: string;
  error?: string;
  about?: FileProblem;
}

// One per process: Next loads this module apart for each route.
const PACKING = Symbol.for("kazusa.worldFile");
const shared = globalThis as { [PACKING]?: Packing };

export const packing = (): Packing | undefined => shared[PACKING];

/** Starts on `ref`, unless one is being made: that one is answered instead. */
export function pack(ref: string): Packing {
  const running = shared[PACKING];
  if (running && !running.name && !running.error) return running;
  const mine: Packing = { ref };
  shared[PACKING] = mine;
  void runScript(
    "world.mjs",
    ["pack", ref],
    0,
    tracking((progress) => {
      mine.progress = progress;
    }),
  ).then((result) => {
    if (result.ok) {
      mine.commit = String(result.value.commit);
      mine.name = String(result.value.name);
    } else {
      mine.about = result.about;
      mine.error = result.error;
    }
  });
  return mine;
}

/** It was read to its end, so its copy in the world's repository can go. */
export async function handedOver(file: Packing): Promise<void> {
  if (shared[PACKING] === file) shared[PACKING] = undefined;
  await runScript("world.mjs", ["forget-file", file.commit!], 30_000);
}
