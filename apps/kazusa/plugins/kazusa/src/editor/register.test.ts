import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { packPortraits } from "../scene/pack-portraits.ts";
import { readPortraits } from "../scene/portraits.ts";
import { readStickers } from "../stickers/stickers.ts";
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
    workspace,
    remove: (kind: string, name: string) =>
      post(
        "/kazusa/wiki/picture/remove",
        Buffer.from(JSON.stringify({ kind, owner: "aris", name })),
        "application/json",
      ),
    has: (file: string) => existsSync(path.join(workspace, file)),
    outfits: () =>
      Object.keys(JSON.parse(readFileSync(manifest, "utf8")).outfits),
    upload: (query: string) =>
      post(`/kazusa/wiki/picture?owner=aris&${query}`, PNG, "image/png"),
    save: (changes: object) =>
      post(
        "/kazusa/wiki/stickers/save",
        Buffer.from(JSON.stringify({ id: "aris", ...changes })),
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
    expect((await world.save({ outfits: { [word]: "New" } })).status).toBe(400);
  expect(world.outfits()).toEqual(["band"]);
  expect((await world.save({ outfits: { maid: "New" } })).status).toBe(200);
  // Describing one that is there again is no new outfit.
  expect((await world.save({ outfits: { band: "New" } })).status).toBe(200);
  expect(world.outfits()).toEqual(["band", "maid"]);
});

/** Gives the character three portraits that differ in the face, and packs them. */
async function packed(world: ReturnType<typeof setup>): Promise<void> {
  const face = (color: string) =>
    sharp({
      create: { width: 200, height: 400, channels: 3, background: "#d02020" },
    })
      .composite([
        {
          input: {
            create: { width: 40, height: 40, channels: 3, background: color },
          },
          left: 80,
          top: 80,
        },
      ])
      .png()
      .toBuffer();
  for (const [name, color] of [
    ["neutral", "#ffffff"],
    ["happy", "#20a020"],
    ["shy", "#2020d0"],
  ] as const)
    writeFileSync(
      path.join(world.workspace, "portraits", `${name}.png`),
      await face(color),
    );
  // The setup's own sticker would keep the outfit's square from being set.
  rmSync(path.join(world.workspace, "stickers/rain-dance.png"));
  await packPortraits(world.workspace);
}

it("replaces and removes looks kept as patches, and stickers cut from them", async () => {
  const world = setup();
  await packed(world);
  const stickers = () => readStickers(world.workspace).stickers;
  const portraits = () => readPortraits(world.workspace).portraits;
  expect([...stickers().keys()]).toEqual(["happy", "neutral", "shy"]);

  // A new portrait takes over, and the sticker stays as it was.
  expect((await world.upload("kind=portrait&name=happy")).status).toBe(200);
  expect(portraits().get("happy")?.file).toMatch(/portraits\/happy\.png$/);
  expect(world.has("portraits/patches/happy.webp")).toBe(false);
  expect(world.has("stickers/happy.webp")).toBe(true);

  // A look without a file of its own is removed all the same.
  expect((await world.remove("portrait", "neutral")).status).toBe(200);
  expect(portraits().has("neutral")).toBe(false);
  expect(portraits().has("shy")).toBe(true);

  // As is a sticker; one put there later shows again.
  expect((await world.remove("sticker", "shy")).status).toBe(200);
  expect(stickers().has("shy")).toBe(false);
  expect((await world.remove("sticker", "shy")).status).toBe(400);
  expect((await world.upload("kind=sticker&name=shy")).status).toBe(200);
  expect(stickers().has("shy")).toBe(true);
});

it("cuts a sticker from any portrait, or moves its whole outfit's square", async () => {
  const world = setup();
  await packed(world);
  const stickers = () => readStickers(world.workspace).stickers;
  const shared = stickers().get("shy")?.cut;
  expect(shared).toBeDefined();

  // Only the one that was moved, from a portrait of another name.
  const cut = { portrait: "shy", square: [10, 20, 90] };
  expect((await world.save({ cuts: { happy: cut } })).status).toBe(200);
  expect(stickers().get("happy")?.cut).toEqual([10, 20, 90]);
  expect(stickers().get("shy")?.cut).toEqual(shared);

  // A new one, and one that had a file: that would win if it were still there.
  expect((await world.upload("kind=sticker&name=neutral")).status).toBe(200);
  const own = { portrait: "neutral", square: [0, 0, 100] };
  expect(
    (await world.save({ cuts: { neutral: own, "band-calm": own } })).status,
  ).toBe(200);
  expect(world.has("stickers/neutral.png")).toBe(false);
  expect(stickers().get("neutral")?.cut).toEqual([0, 0, 100]);
  expect(stickers().get("band-calm")).toMatchObject({ outfitWord: "band" });

  // The outfit's square moves those that follow it, and takes this one back in.
  expect(
    (await world.save({ cuts: { neutral: { ...own, outfit: true } } })).status,
  ).toBe(200);
  for (const name of ["neutral", "shy"])
    expect(stickers().get(name)?.cut).toEqual([0, 0, 100]);
  expect(stickers().get("happy")?.cut).toEqual([10, 20, 90]);

  // Without its portrait, each stays as it was.
  expect((await world.remove("portrait", "shy")).status).toBe(200);
  expect(world.has("stickers/shy.webp")).toBe(true);
  expect(world.has("stickers/happy.webp")).toBe(true);
  expect((await world.save({ cuts: { happy: cut } })).status).toBe(400);

  // Removed and put back.
  expect((await world.remove("sticker", "band-calm")).status).toBe(200);
  expect(stickers().has("band-calm")).toBe(false);
  expect((await world.save({ cuts: { "band-calm": own } })).status).toBe(200);
  expect(stickers().has("band-calm")).toBe(true);
});
