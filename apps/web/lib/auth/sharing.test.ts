import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readPerson, VIEWER_PERSON_HEADER } from "@kazusa/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as join } from "../../app/join/route";
import { GET as proxy, POST as play } from "../../app/kazusa/[...path]/route";
import { GET as read, POST as change } from "../../app/sharing/route";
import { PrivateWorldError, resolveViewer } from "./access";
import { ownerCookie } from "./owner-session";
import { readSharing, type Sharing } from "./sharing";

const TOKEN = "a".repeat(64);
const ORIGIN = "https://kazusa.example";
const upstream = vi.fn<typeof fetch>();
let world: string;
let owner: string;

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), "kazusa-sharing-"));
  vi.stubEnv("KAZUSA_AUTH_MODE", "public");
  vi.stubEnv("KAZUSA_OWNER_SIGN_IN", "1");
  vi.stubEnv("OPENCLAW_GATEWAY_TOKEN", TOKEN);
  vi.stubEnv("KAZUSA_WORLD_DIR", world);
  vi.stubGlobal("fetch", upstream);
  upstream.mockReset();
  upstream.mockImplementation(() => Promise.resolve(Response.json({})));
  owner = ownerCookie(new Request(ORIGIN)).split(";")[0];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(world, { recursive: true, force: true });
});

function post(
  handler: (request: Request) => Promise<Response>,
  body: unknown,
  headers: HeadersInit = {},
): Promise<Response> {
  return handler(
    new Request(`${ORIGIN}/`, {
      method: "POST",
      headers: { Origin: ORIGIN, Host: "kazusa.example", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

async function asOwner(body: unknown): Promise<Sharing> {
  const response = await post(change, body, { cookie: owner });
  expect(response.status).toBe(200);
  return (await response.json()) as Sharing;
}

/** Opens an invite link, as the cookie the browser sends from then on. */
async function open(token: string): Promise<string> {
  const response = await post(join, { token });
  expect(response.status).toBe(204);
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}

const viewer = (cookie: string) => resolveViewer(new Headers({ cookie }));

function events(cookie: string): Promise<Response> {
  upstream.mockImplementationOnce((_url, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener("abort", () =>
          controller.error(new Error("aborted")),
        );
      },
    });
    return Promise.resolve(
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    );
  });
  return proxy(
    new Request(`${ORIGIN}/kazusa/events`, { headers: { cookie } }),
    {
      params: Promise.resolve({ path: ["events"] }),
    },
  );
}

/** Whether the stream is still open a moment later. */
function stillOpen(response: Response): Promise<boolean> {
  const reader = response.body!.getReader();
  return Promise.race([
    reader.read().then(
      () => false,
      () => false,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 20)),
  ]);
}

describe("a world's sharing", () => {
  it("is private, and shut when its file can't be read", async () => {
    expect(readSharing()).toEqual({ watch: false, invites: [] });
    await asOwner({ watch: true });
    expect(viewer("").role).toBe("visitor");
    writeFileSync(path.join(world, ".state/kazusa/sharing.json"), "{ broken");
    expect(() => viewer("")).toThrow(PrivateWorldError);
  });

  it("lets a friend in to play with their link, under their own name", async () => {
    const { invites } = await asOwner({ invite: "  Mina  " });
    const [mina] = invites;
    expect(mina.name).toBe("Mina");
    const cookie = await open(mina.token);
    expect(viewer(cookie)).toMatchObject({
      role: "collaborator",
      local: false,
      person: { id: `user:invited-${mina.id}`, name: "Mina" },
    });
    expect((await post(change, { watch: true }, { cookie })).status).toBe(403);
    // Links are the owner's: a friend can't read the others'.
    expect(
      read(new Request(`${ORIGIN}/sharing`, { headers: { cookie } })).status,
    ).toBe(403);
  });

  it("asks the world for a friend's own chats, never the visitors' copy", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    const cookie = await open(invites[0].token);
    upstream.mockClear();
    upstream.mockImplementation(async () => new Response("{}"));
    for (let i = 0; i < 2; i++)
      await proxy(
        new Request(`${ORIGIN}/kazusa/chats`, { headers: { cookie } }),
        { params: Promise.resolve({ path: ["chats"] }) },
      );
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(
      new Headers(upstream.mock.calls[1][1]?.headers).get("x-kazusa-role"),
    ).toBe("collaborator");
  });

  it("keeps the links where nobody else on the machine reads them", async () => {
    await asOwner({ invite: "Mina" });
    const file = path.join(world, ".state/kazusa/sharing.json");
    expect(readFileSync(file, "utf8")).toContain("Mina");
    if (process.platform !== "win32")
      // eslint-disable-next-line vitest/no-conditional-expect
      expect(statSync(file).mode & 0o077).toBe(0);
  });

  it("refuses a made-up, doubled or cross-site link", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    expect((await post(join, { token: "nope" })).status).toBe(404);
    expect((await post(join, {})).status).toBe(404);
    const crossSite = await post(
      join,
      { token: invites[0].token },
      { Origin: "https://evil.example" },
    );
    expect(crossSite.status).toBe(403);
    expect(crossSite.headers.get("set-cookie")).toBeNull();
    const cookie = await open(invites[0].token);
    expect(() => viewer(`${cookie}; ${cookie}`)).toThrow(PrivateWorldError);
  });

  it("leaves the owner the owner when they open a friend's link", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    const response = await post(
      join,
      { token: invites[0].token },
      { cookie: owner },
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("cuts a removed friend off at once and hands back who they played", async () => {
    await asOwner({ invite: "Mina" });
    const { invites } = await asOwner({ invite: "Ren" });
    const [mina, ren] = await Promise.all(invites.map((i) => open(i.token)));
    const minaStream = await events(mina);
    const renStream = await events(ren);
    const ownerStream = await events(owner);
    upstream.mockClear();
    const left = await asOwner({ uninvite: invites[0].id });
    expect(left.invites.map(({ name }) => name)).toEqual(["Ren"]);
    expect(() => viewer(mina)).toThrow(PrivateWorldError);
    expect((await post(join, { token: invites[0].token })).status).toBe(404);
    expect(await stillOpen(minaStream)).toBe(false);
    expect(await stillOpen(renStream)).toBe(true);
    expect(await stillOpen(ownerStream)).toBe(true);
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:18789/kazusa/player");
    expect(init?.body).toBe('{"characterId":null}');
    expect(
      readPerson(new Headers(init?.headers).get(VIEWER_PERSON_HEADER) ?? ""),
    ).toEqual({ id: `user:invited-${invites[0].id}`, name: "Mina" });
  });

  it("refuses what a removed friend was still sending", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    const cookie = await open(invites[0].token);
    let finish = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"characterId":'));
        finish = () => {
          controller.enqueue(new TextEncoder().encode('"hina"}'));
          controller.close();
        };
      },
    });
    const sending = play(
      new Request(`${ORIGIN}/kazusa/player`, {
        method: "POST",
        headers: { Origin: ORIGIN, Host: "kazusa.example", cookie },
        body,
        duplex: "half",
      } as RequestInit),
      { params: Promise.resolve({ path: ["player"] }) },
    );
    await asOwner({ uninvite: invites[0].id });
    upstream.mockClear();
    finish();
    expect((await sending).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("changes nothing when the invites there can't be read", async () => {
    await asOwner({ invite: "Mina" });
    const file = path.join(world, ".state/kazusa/sharing.json");
    const damaged = readFileSync(file, "utf8").replace('"Mina"', '""');
    writeFileSync(file, damaged);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await post(change, { invite: "Ren" }, { cookie: owner });
    expect(response.status).toBe(500);
    expect(readFileSync(file, "utf8")).toBe(damaged);
  });

  it("removes a friend even while the Gateway is down", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    upstream.mockRejectedValue(new Error("down"));
    expect((await asOwner({ uninvite: invites[0].id })).invites).toEqual([]);
  });

  it("ends every watcher's stream when watching goes off", async () => {
    const { invites } = await asOwner({ invite: "Mina" });
    await asOwner({ watch: true });
    const mina = await events(await open(invites[0].token));
    const watcher = await events("");
    await asOwner({ watch: false });
    expect(await stillOpen(watcher)).toBe(false);
    expect(await stillOpen(mina)).toBe(true);
    expect(() => viewer("")).toThrow(PrivateWorldError);
  });

  it("lets whoever hosts it look in with its token, and only look", () => {
    const look = (bearer: string) =>
      resolveViewer(new Headers({ authorization: `Bearer ${bearer}` }));
    expect(look(TOKEN)).toMatchObject({ role: "visitor" });
    expect(() => look("b".repeat(64))).toThrow(PrivateWorldError);
  });

  it("refuses a change that isn't one", async () => {
    for (const body of [
      null,
      {},
      { watch: "yes" },
      { invite: "" },
      { watch: true, invite: "Mina" },
    ])
      expect((await post(change, body, { cookie: owner })).status).toBe(400);
    expect(readSharing()).toEqual({ watch: false, invites: [] });
  });
});
