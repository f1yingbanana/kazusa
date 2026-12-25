import { spawn } from "node:child_process";
import path from "node:path";
import { Readable } from "node:stream";
import type { FileProblem } from "../../kazusa/plugins/kazusa/src/world/file-problem.ts";

/**
 * The repository's root: the frontend runs from `apps/web`. Untraced, or
 * Turbopack would watch the whole repository, the live world's state included.
 */
export const ROOT = path.resolve(
  /* turbopackIgnore: true */ process.cwd(),
  "../..",
);

export type ScriptResult<About = FileProblem> =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | {
      readonly ok: false;
      readonly error: string;
      /** What went wrong, for the page to say in the reader's language. */
      readonly about?: About;
    };

/** How far a long script has got, as it reports it (`{"progress": …}`). */
export interface ScriptProgress {
  readonly stage: string;
  readonly percent: number;
}

/**
 * Runs one of the repository's `scripts/`, which ends with one JSON object
 * (with `error` when it fails) and may first print `{"progress": …}` lines,
 * handed to `onProgress` as they come. `timeout` 0 waits as long as it takes.
 * One that asks for something on its way reads it from `input`.
 */
export function runScript<About = FileProblem>(
  script: string,
  args: readonly string[],
  timeout: number,
  onProgress?: (progress: ScriptProgress) => void,
  signal?: AbortSignal,
  input?: Readable,
): Promise<ScriptResult<About>> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, error: "Cancelled." });
      return;
    }
    const child = spawn(
      process.execPath,
      [path.join(ROOT, "scripts", script), ...args],
      { cwd: ROOT, stdio: "pipe" },
    );
    // Written to after it ended: nobody is listening any more.
    child.stdin.on("error", () => input?.unpipe());
    if (input) input.pipe(child.stdin);
    else child.stdin.end();
    const onAbort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    let buffered = "";
    let body: Record<string, unknown> | undefined;
    let stderr = "";
    const take = (line: string) => {
      if (!line.trim()) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed.progress && typeof parsed.progress === "object")
        onProgress?.(parsed.progress as ScriptProgress);
      else body = parsed;
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) take(line);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    const timer = timeout
      ? setTimeout(() => child.kill("SIGTERM"), timeout)
      : undefined;
    child.on("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      if (timer) clearTimeout(timer);
      resolve({ ok: false, error: error.message });
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (timer) clearTimeout(timer);
      take(buffered);
      if (signal?.aborted) resolve({ ok: false, error: "Cancelled." });
      else if (code === 0 && body) resolve({ ok: true, value: body });
      else
        resolve({
          ok: false,
          error:
            typeof body?.error === "string"
              ? body.error
              : stderr.trim() || `${script} didn't answer.`,
          about: body?.about as About | undefined,
        });
    });
  });
}

/**
 * What a script writes, as it writes it, for what is too big to hold. One that
 * fails breaks the stream off, so nobody takes a part for the whole; `onEnd` is
 * called after the last of it was read.
 */
export function streamScript(
  script: string,
  args: readonly string[],
  signal: AbortSignal,
  onEnd: () => Promise<void>,
): ReadableStream<Uint8Array> {
  const child = spawn(
    process.execPath,
    [path.join(ROOT, "scripts", script), ...args],
    { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], signal },
  );
  const ended = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
  async function* written() {
    yield* child.stdout;
    if ((await ended) !== 0) throw new Error(`${script} didn't finish.`);
    await onEnd();
  }
  return Readable.toWeb(Readable.from(written())) as ReadableStream<Uint8Array>;
}

/**
 * A world's download as git reports it (`scripts/world.mjs clone` or
 * `download`), kept in memory by whoever runs it, with when it started for a
 * time left.
 */
export interface WorldDownload {
  readonly stage: string;
  readonly percent: number;
  readonly startedAt: number;
  readonly updatedAt: number;
}

/** Turns a script's progress reports into a download's, timed. */
export function tracking(
  set: (download: WorldDownload | undefined) => void,
): (progress: ScriptProgress) => void {
  const startedAt = Date.now();
  return ({ stage, percent }) =>
    set({ stage, percent, startedAt, updatedAt: Date.now() });
}
