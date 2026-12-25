import type { FileProblem } from "../../../kazusa/plugins/kazusa/src/world/world-file.ts";

/** Why a file can't be opened: `about`, where the page has words for it. */
export interface FileFailure {
  readonly error: string;
  readonly about?: FileProblem;
}

/** What `/setup/file` answers a part with. */
export type FileAnswer = { readonly received: number } | FileFailure;

/** The file's own first lines, sent alone (`src/world/world-file.ts`). */
const START = 1024;
/** What is in front of a hosted Kazusa may refuse more than this at once. */
const PART = 16 * 1024 * 1024;
const TRIES = 30;

/**
 * Sends a world's file to this Kazusa, a part at a time, and resolves once all
 * of it is there, with what is wrong with it if anything is. A part that is cut
 * off is asked for again: the answer says where to go on from.
 */
export async function sendFile(
  file: File,
  signal: AbortSignal,
): Promise<FileFailure | null> {
  // `randomUUID` isn't there on a page opened over plain HTTP.
  const id = crypto.getRandomValues(new Uint32Array(3)).join("-");
  let at = 0;
  let failed = 0;
  while (at < file.size) {
    signal.throwIfAborted();
    const part = file.slice(at, at === 0 ? START : at + PART);
    const answer = (await fetch(
      `/setup/file?id=${id}&at=${at}&bytes=${file.size}`,
      {
        method: "POST",
        body: part,
        signal,
      },
    )
      .then((response) => response.json())
      .catch(() => null)) as FileAnswer | null;
    if (!answer || typeof answer !== "object") {
      signal.throwIfAborted();
      if (++failed >= TRIES) return { error: "" };
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      continue;
    }
    if (!("received" in answer)) return answer;
    if (answer.received > at) failed = 0;
    else if (++failed >= TRIES) return { error: "" };
    at = answer.received;
  }
  return null;
}
