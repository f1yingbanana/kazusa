import { PassThrough } from "node:stream";
import { requireMaintainer } from "../../lib/auth/access";
import type { PublishRegistry, PublishState } from "../../lib/publish/publish";
import { runScript } from "../../lib/run-script";

/**
 * The publish under way, how to stop it, the codes given to it, and how the
 * last one ended.
 */
let controller: AbortController | undefined;
let codes: PassThrough | undefined;
let progress: PublishState["publishing"] = null;
let last: PublishState["last"] = null;

/** The registry's name is asked for once an hour, or until it answers. */
const REGISTRY_TTL_MS = 60 * 60_000;
let registry: { readonly at: number; readonly name: string } | undefined;

async function registryName(): Promise<string | null> {
  if (registry && Date.now() - registry.at < REGISTRY_TTL_MS)
    return registry.name;
  const result = await runScript("world.mjs", ["publish-registry"], 30_000);
  const name = result.ok ? result.value.name : null;
  registry = typeof name === "string" ? { at: Date.now(), name } : undefined;
  return registry?.name ?? null;
}

/**
 * How publishing the world is going (`scripts/world.mjs publish`), with
 * `?check=1` what it would send, and with `?registry=1` where it would go. The
 * owner only, like `/update`.
 */
export async function GET(request: Request): Promise<Response> {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  if (searchParams.has("registry"))
    return Response.json({
      name: await registryName(),
    } satisfies PublishRegistry);
  if (searchParams.has("check")) {
    const result = await runScript("world.mjs", ["publish-check"], 60_000);
    return result.ok
      ? Response.json(result.value)
      : Response.json(
          { error: result.error, about: result.about },
          { status: 500 },
        );
  }
  return Response.json({ publishing: progress, last } satisfies PublishState);
}

/** Starts publishing. Answers at once; `GET` says how it's going. */
export function POST(request: Request): Response {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  if (controller)
    return Response.json(
      { error: "This world is being published already." },
      { status: 409 },
    );
  const current = new AbortController();
  controller = current;
  codes = new PassThrough();
  last = null;
  progress = { stage: "starting", percent: 0 };
  void runScript(
    "world.mjs",
    ["publish"],
    0,
    (value) => {
      progress = value as PublishState["publishing"];
    },
    current.signal,
    codes,
  ).then((result) => {
    controller = undefined;
    codes = undefined;
    progress = null;
    if (current.signal.aborted) return;
    last = result.ok
      ? {
          ok: true,
          version: Number(result.value.version),
          listed: result.value.listed === true,
          page: String(result.value.page),
        }
      : { ok: false, error: result.error, about: result.about };
  });
  return Response.json({ started: true }, { status: 202 });
}

/** The code the registry gave its creator. `GET` says whether it was right. */
export async function PUT(request: Request): Promise<Response> {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  const { code } = (await request.json().catch(() => ({}))) as {
    code?: unknown;
  };
  if (typeof code !== "string" || !/^\w{1,20}$/.test(code))
    return Response.json({ error: "That isn't a code." }, { status: 400 });
  if (!codes || progress?.stage !== "confirming")
    return Response.json(
      { error: "Nothing is waiting for a code." },
      { status: 409 },
    );
  progress = { stage: "starting", percent: 0 };
  codes.write(`${code}\n`);
  return Response.json({});
}

/**
 * Stops it, or once it's over forgets how it ended. Not while the registry
 * takes it, since nobody could say then whether it's out.
 */
export function DELETE(request: Request): Response {
  const denied = requireMaintainer(request);
  if (denied) return denied;
  if (progress?.stage !== "checking") controller?.abort();
  last = null;
  return Response.json({});
}
