import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { z } from "zod";
import {
  MAX_HEADER,
  packedWith,
} from "../../../../kazusa/plugins/kazusa/src/world/world-file.ts";
import { requireMaintainer } from "../../../lib/auth/access";
import { runScript } from "../../../lib/run-script";
import type { FileAnswer } from "../../../lib/setup/send-file";
import { setup, whyNot } from "../../../lib/setup/setup";

const PartSchema = z.object({
  id: z.string().min(1).max(100),
  at: z.coerce.number().int().min(0),
  bytes: z.coerce.number().int().min(1),
});

const answer = (body: FileAnswer, status = 200) =>
  Response.json(body, { status });

/**
 * Takes a world's file, `bytes` long, a part at a time from the byte `at`, and
 * answers how much of it is here (`setup.receive`). `id` says which sending of
 * a file it is part of. The first part is the start of the file alone, which
 * says whether this Kazusa can open it. The owner only, like `/setup`.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const parsed = PartSchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!parsed.success || !request.body)
    return answer({ error: "Which part of the file is that?" }, 400);
  const { id, at, bytes } = parsed.data;
  let part: AsyncIterable<Uint8Array> = Readable.fromWeb(
    request.body as ReadableStream<Uint8Array>,
  );
  if (at === 0) {
    // More than that is left out, and the answer says to go on from there.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of part) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= MAX_HEADER) break;
    }
    const start = Buffer.concat(chunks);
    const version = packedWith(start.toString("latin1"));
    if (!version)
      return answer({ error: "", about: { problem: "other" } }, 400);
    const checked = await runScript("world.mjs", ["is-newer", version], 30_000);
    if (checked.ok && checked.value.newer)
      return answer(
        {
          error: "",
          about: {
            problem: "newer",
            version,
            here: String(checked.value.here),
          },
        },
        400,
      );
    part = Readable.from([start]);
  }
  try {
    return answer(await setup.receive(id, at, bytes, part));
  } catch (error) {
    return answer(whyNot(error), 400);
  }
}
