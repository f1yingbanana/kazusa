import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

/**
 * The research recorder: what a run did, kept whole for measuring it later. It
 * only writes files of its own under `dir`; nothing it does reaches a
 * character. Turn it on with `KAZUSA_RECORD=1` (see `register.ts`).
 *
 * Layout under `dir`:
 *
 * - `prompts/YYYY-MM-DD.jsonl.gz`: every brain turn's input, one gzip member per
 *   line (`zcat` reads the concatenation). The system prompt is kept once per
 *   distinct text in `prompts/system/<sha256>.txt.gz`.
 * - `calls.jsonl`: one line per model call or run, with its purpose and the sim
 *   time.
 * - `replies.jsonl`: what each send answered.
 * - `memory.jsonl` and `memory/<sha256>.md.gz`: every version of every memory
 *   file, the first one seen at start-up included.
 */
export interface Recorder {
  readonly dir: string;
  prompt(record: PromptRecord): void;
  call(record: CallRecord): void;
  reply(record: ReplyRecord): void;
  /** Start watching memory files under each root, after a baseline. */
  watchMemory(roots: readonly MemoryRoot[]): void;
  close(): void;
}

export interface PromptRecord {
  readonly simTime: number;
  readonly agentId: string;
  readonly runId: string;
  readonly sessionKey: string;
  readonly purpose: string;
  readonly provider: string;
  readonly model: string;
  readonly systemPrompt?: string;
  readonly prompt: string;
  readonly historyMessages: readonly unknown[];
  readonly tools?: readonly unknown[];
  /** The turn's stimuli and chats (`turnChats`). */
  readonly turn?: unknown;
}

export interface CallRecord {
  /** `run` (a brain run's total), `call` (one model call), `decision`, `embed`. */
  readonly kind: "run" | "call" | "decision" | "embed";
  readonly purpose?: string;
  readonly simTime: number;
  readonly agentId?: string;
  readonly runId?: string;
  readonly callId?: string;
  readonly sessionKey?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly [key: string]: unknown;
}

export interface ReplyRecord {
  readonly simTime: number;
  readonly agentId: string;
  readonly runId?: string;
  readonly sessionKey: string;
  readonly messageIds: readonly string[];
  /** The lines in this chat that woke or steered the turn. */
  readonly replyTo: readonly string[];
  /** The latest line by someone else they had read in this chat. */
  readonly lastRead?: string;
}

export interface MemoryRoot {
  readonly dir: string;
  /** How its files are named in the log: `workspaces`, `world-wiki`. */
  readonly label: string;
  /** Which files under it are memory, by path relative to `dir`. */
  readonly keep: (relative: string) => boolean;
}

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const DEBOUNCE_MS = 300;

/** A character's MEMORY.md and personal wiki pages, under `workspaces/`. */
export const characterMemory = (relative: string): boolean => {
  const parts = relative.split(/[\\/]/);
  return (
    parts.length >= 2 &&
    !parts[0].startsWith(".") &&
    ((parts.length === 2 && parts[1] === "MEMORY.md") ||
      (parts[1] === "wiki" && relative.endsWith(".md")))
  );
};

export const markdown = (relative: string): boolean =>
  relative.endsWith(".md") &&
  !relative.split(/[\\/]/).some((part) => part.startsWith("."));

export function createRecorder(options: {
  readonly dir: string;
  readonly simTime: () => number;
  readonly warn: (message: string) => void;
  readonly now?: () => number;
}): Recorder {
  const { dir, warn } = options;
  const now = options.now ?? Date.now;
  const systemSeen = new Set<string>();
  const memorySeen = new Map<string, string>();
  const blobsSeen = new Set<string>();
  const watchers: FSWatcher[] = [];
  const timers = new Map<string, NodeJS.Timeout>();

  const ensure = (sub: string): string => {
    const target = path.join(dir, sub);
    mkdirSync(target, { recursive: true });
    return target;
  };
  // Synchronous appends: one line each, small, and in order. A failure is
  // reported and the run goes on.
  const append = (file: string, line: string | Buffer): void => {
    try {
      appendFileSync(path.join(dir, file), line);
    } catch (error: unknown) {
      warn(`Recorder: couldn't write ${file}: ${String(error)}`);
    }
  };
  const jsonLine = (file: string, value: object): void => {
    append(file, `${JSON.stringify({ wallTime: now(), ...value })}\n`);
  };
  const writeOnce = (file: string, text: string): void => {
    const target = path.join(dir, file);
    if (existsSync(target)) return;
    try {
      writeFileSync(target, gzipSync(text));
    } catch (error: unknown) {
      warn(`Recorder: couldn't write ${file}: ${String(error)}`);
    }
  };

  ensure("prompts/system");
  ensure("memory");

  const keepVersion = (label: string, root: string, relative: string): void => {
    const name = `${label}/${relative.split(path.sep).join("/")}`;
    let text: string | undefined;
    try {
      text = statSync(path.join(root, relative)).isFile()
        ? readFileSync(path.join(root, relative), "utf8")
        : undefined;
    } catch {
      text = undefined;
    }
    const hash = text === undefined ? null : sha256(text);
    if ((memorySeen.get(name) ?? null) === hash) return;
    if (hash === null) memorySeen.delete(name);
    else memorySeen.set(name, hash);
    if (text !== undefined && hash !== null && !blobsSeen.has(hash)) {
      blobsSeen.add(hash);
      writeOnce(`memory/${hash}.md.gz`, text);
    }
    jsonLine("memory.jsonl", {
      simTime: options.simTime(),
      path: name,
      hash,
      ...(text === undefined
        ? { deleted: true }
        : { bytes: Buffer.byteLength(text) }),
    });
  };

  const walk = (root: string, at = ""): string[] => {
    let entries;
    try {
      entries = readdirSync(path.join(root, at), { withFileTypes: true });
    } catch {
      return [];
    }
    return entries.flatMap((entry) => {
      if (entry.name.startsWith(".")) return [];
      const relative = at ? path.join(at, entry.name) : entry.name;
      return entry.isDirectory() ? walk(root, relative) : [relative];
    });
  };

  return {
    dir,
    prompt(record) {
      const { systemPrompt, ...rest } = record;
      let system: string | undefined;
      if (systemPrompt !== undefined) {
        system = sha256(systemPrompt);
        if (!systemSeen.has(system)) {
          systemSeen.add(system);
          writeOnce(`prompts/system/${system}.txt.gz`, systemPrompt);
        }
      }
      const day = new Date(now()).toISOString().slice(0, 10);
      append(
        `prompts/${day}.jsonl.gz`,
        gzipSync(
          `${JSON.stringify({ wallTime: now(), ...rest, ...(system ? { system } : {}) })}\n`,
        ),
      );
    },
    call(record) {
      jsonLine("calls.jsonl", record);
    },
    reply(record) {
      jsonLine("replies.jsonl", record);
    },
    watchMemory(roots) {
      for (const root of roots) {
        if (!existsSync(root.dir)) continue;
        for (const relative of walk(root.dir))
          if (root.keep(relative)) keepVersion(root.label, root.dir, relative);
        try {
          watchers.push(
            watch(root.dir, { recursive: true }, (_event, filename) => {
              if (!filename) return;
              const relative = filename.toString();
              if (!root.keep(relative)) return;
              // Writes land as a temporary file and a rename: read once they
              // settle.
              const key = `${root.label}\u0000${relative}`;
              clearTimeout(timers.get(key));
              const timer = setTimeout(() => {
                timers.delete(key);
                keepVersion(root.label, root.dir, relative);
              }, DEBOUNCE_MS);
              timer.unref();
              timers.set(key, timer);
            }),
          );
        } catch (error: unknown) {
          warn(`Recorder: can't watch ${root.dir}: ${String(error)}`);
        }
      }
    },
    close() {
      for (const watcher of watchers.splice(0)) watcher.close();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
