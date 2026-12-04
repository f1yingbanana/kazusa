/**
 * Where model calls Kazusa makes itself (embeddings, decisions) are reported
 * for the recorder. Process-wide, like the plugin's other state; with no
 * recorder running, reporting does nothing.
 */
export interface OwnCall {
  readonly kind: "decision" | "embed";
  readonly agentId?: string;
  readonly provider?: string;
  readonly model: string;
  readonly [key: string]: unknown;
}

const SINK = Symbol.for("kazusa.recorder.calls");

type Sink = (call: OwnCall) => void;

export function setCallSink(sink: Sink | undefined): void {
  (globalThis as { [SINK]?: Sink })[SINK] = sink;
}

/** Never throws: counting must not fail the call. */
export function noteCall(call: OwnCall): void {
  try {
    (globalThis as { [SINK]?: Sink })[SINK]?.(call);
  } catch {
    // The recorder reports its own write failures.
  }
}

const WRITES = Symbol.for("kazusa.recorder.writes");

type WriteSink = (file: string, text: string) => void;

export function setWriteSink(sink: WriteSink | undefined): void {
  (globalThis as { [WRITES]?: WriteSink })[WRITES] = sink;
}

/** A memory file was just written with `text`. Never throws. */
export function noteWrite(file: string, text: string): void {
  try {
    (globalThis as { [WRITES]?: WriteSink })[WRITES]?.(file, text);
  } catch {
    // The recorder reports its own write failures.
  }
}
