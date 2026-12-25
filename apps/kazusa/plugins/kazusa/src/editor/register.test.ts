import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { registerWikiEditor } from "./register.ts";

type Handler = (req: unknown, res: unknown) => Promise<void>;

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** One character with a band outfit, a general sticker and a portrait. */
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "kazusa-editor-"));
  const workspace = path.join(root, "aris");
  for (const dir of ["stickers", "portraits"])
    mkdirSync(path.join(workspace, dir), { recursive: true });
  const manifest = path.join(workspace, "stickers", "stickers.json");
  writeFileSync(manifest, JSON.stringify({ outfits: { band: "A shirt" } }));
  writeFileSync(path.join(workspace, "stickers", "rain-dance.png"), PNG);
  writeFileSync(path.join(workspace, "portraits", "snow-day.png"), PNG);

  const routes: Record<string, Handler> = {};
  const config = {
    gateway: { auth: { token: "test-service-token" } },
    agents: { list: [{ id: "aris", workspace }] },
  };
  registerWikiEditor(
    {
      config,
      pluginConfig: { location: { wikiDir: path.join(root, "wiki") } },
      runtime: {
        agent: { resolveAgentWorkspaceDir: () => workspace },
        config: { current: () => config },
      },
      registerHttpRoute: (opts: { path: string; handler: Handler }) => {
        routes[opts.path] = opts.handler;
      },
    } as unknown as OpenClawPluginApi,
    { places: () => undefined },
  );

  const post = async (url: string, body: Buffer, type: string) => {
    const req = Object.assign(new PassThrough(), {
      method: "POST",
      url,
      headers: {
        authorization: "Bearer test-service-token",
        "content-type": type,
      },
      socket: { remoteAddress: "127.0.0.1" },
    });
    const res = Object.assign(new PassThrough(), {
      status: 0,
      statusCode: 0,
      headersSent: false,
      setHeader: vi.fn(),
      writeHead(status: number) {
        res.status = status;
        res.headersSent = true;
        return res;
      },
    });
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.end(body);
    await routes[url.split("?")[0]](req, res);
    return {
      status: res.status || res.statusCode,
      text: Buffer.concat(chunks).toString(),
    };
  };
  return {
    has: (file: string) => existsSync(path.join(workspace, file)),
    outfits: () =>
      Object.keys(JSON.parse(readFileSync(manifest, "utf8")).outfits),
    upload: (query: string) =>
      post(`/kazusa/wiki/picture?owner=aris&${query}`, PNG, "image/png"),
    declare: (word: string) =>
      post(
        "/kazusa/wiki/stickers/save",
        Buffer.from(JSON.stringify({ id: "aris", outfits: { [word]: "New" } })),
        "application/json",
      ),
  };
}

it("refuses a new picture that would land in another outfit", async () => {
  const world = setup();
  const refused = await world.upload(
    "kind=sticker&name=band-practice&mood=band-practice",
  );
  expect(refused.status).toBe(400);
  expect(refused.text).toContain("start with band");
  expect(world.has("stickers/band-practice.png")).toBe(false);

  const added = await world.upload("kind=sticker&name=band-shy&mood=shy");
  expect(added.status).toBe(200);
  expect(world.has("stickers/band-shy.png")).toBe(true);
  // Replacing one that is there says no mood.
  expect((await world.upload("kind=sticker&name=band-shy")).status).toBe(200);
});

it("refuses a new outfit that would take a picture already there", async () => {
  const world = setup();
  for (const word of ["rain", "snow"])
    expect((await world.declare(word)).status).toBe(400);
  expect(world.outfits()).toEqual(["band"]);
  expect((await world.declare("maid")).status).toBe(200);
  // Describing one that is there again is no new outfit.
  expect((await world.declare("band")).status).toBe(200);
  expect(world.outfits()).toEqual(["band", "maid"]);
});
