import { createHmac } from "node:crypto";
import { readPerson } from "@kazusa/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST as PROXY_POST } from "../../app/kazusa/[...path]/route";
import { resolveViewer } from "./access";
import { ownerCookie } from "./owner-session";

const TOKEN = "a".repeat(64);
const ORIGIN = "https://kazusa.example";
const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("KAZUSA_AUTH_MODE", "public");
  vi.stubEnv("KAZUSA_OWNER_SIGN_IN", "1");
  vi.stubEnv("OPENCLAW_GATEWAY_TOKEN", TOKEN);
  vi.stubGlobal("fetch", upstream);
  upstream.mockReset();
  upstream.mockImplementation(async () => Response.json({ ok: true }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function passFor(
  payload: unknown,
  { key = TOKEN, domain = "kazusa-player:" } = {},
): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", key)
    .update(`${domain}${body}`)
    .digest("base64url");
  return `${body}.${signature}`;
}

const ICHIKA = { id: "invite-1", name: "Ichika 一花" };

function viewerWith(pass: string, cookie = "") {
  return resolveViewer(new Headers({ "x-kazusa-player": pass, cookie }));
}

function post(path: string[], headers: Record<string, string>) {
  return PROXY_POST(
    new Request(`${ORIGIN}/kazusa/${path.join("/")}`, {
      method: "POST",
      headers: { Origin: ORIGIN, Host: "kazusa.example", ...headers },
      body: "{}",
    }),
    { params: Promise.resolve({ path }) },
  );
}

describe("someone invited, vouched for by the server in front", () => {
  it("plays as themselves", () => {
    expect(viewerWith(passFor(ICHIKA))).toMatchObject({
      role: "collaborator",
      permissions: ["observe", "play"],
      person: { id: "user:invited-invite-1", name: "Ichika 一花" },
    });
  });

  it("is read as openrp.ai signs them", () => {
    // The same value is in OpenRP's `lib/kazusa/gate.test.ts`.
    expect(
      viewerWith(
        "eyJpZCI6Imludml0ZS0xIiwibmFtZSI6IkljaGlrYSDkuIDoirEifQ.PuP5xVgJiq13TgHXp80txPIh5DbF1coZLsFgb3Rf_tc",
      ).person,
    ).toEqual({ id: "user:invited-invite-1", name: "Ichika 一花" });
  });

  it("is a visitor on anything forged, malformed or doubled", () => {
    const good = passFor(ICHIKA);
    const [body, signature] = good.split(".");
    const other = Buffer.from(
      JSON.stringify({ id: "invite-2", name: "Kazusa" }),
    ).toString("base64url");
    for (const pass of [
      "",
      body,
      `${body}.`,
      `${other}.${signature}`,
      `${good}, ${good}`,
      passFor(ICHIKA, { key: "b".repeat(64) }),
      passFor(ICHIKA, { domain: "" }),
      passFor({ id: "invite-1" }),
      passFor("Ichika"),
    ])
      expect(viewerWith(pass).role).toBe("visitor");
  });

  it("means nothing without owner sign-in or the token", () => {
    vi.stubEnv("KAZUSA_OWNER_SIGN_IN", undefined);
    expect(viewerWith(passFor(ICHIKA)).role).toBe("visitor");
    vi.stubEnv("KAZUSA_OWNER_SIGN_IN", "1");
    vi.stubEnv("OPENCLAW_GATEWAY_TOKEN", "");
    expect(viewerWith(passFor(ICHIKA, { key: "" })).role).toBe("visitor");
  });

  it("stays the owner when they are the owner too", () => {
    const cookie = ownerCookie(new Request(ORIGIN)).split(";")[0];
    const viewer = viewerWith(passFor(ICHIKA), cookie);
    expect(viewer.role).toBe("owner");
    expect(viewer.person).toBeUndefined();
  });

  it("reaches the world as that person, and never the owner's routes", async () => {
    const pass = passFor(ICHIKA);
    const played = await post(["player"], {
      "x-kazusa-player": pass,
      // What a browser claims about itself goes nowhere.
      "x-kazusa-role": "owner",
      "x-kazusa-person": "forged",
    });
    expect(played.status).toBe(200);
    const sent = new Headers(upstream.mock.calls[0][1]?.headers);
    expect(sent.get("x-kazusa-role")).toBe("collaborator");
    expect(readPerson(sent.get("x-kazusa-person") ?? undefined)).toEqual({
      id: "user:invited-invite-1",
      name: "Ichika 一花",
    });
    expect(sent.get("x-kazusa-player")).toBeNull();
    upstream.mockClear();
    for (const path of [
      ["clock"],
      ["wiki", "save"],
      ["player", "release"],
      ["bridges", "account", "code"],
    ])
      expect(
        (await post(path, { "x-kazusa-player": pass })).status,
      ).toBeGreaterThanOrEqual(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("isn't served what was kept for visitors", async () => {
    const read = (headers: Record<string, string>) =>
      GET(new Request(`${ORIGIN}/kazusa/world`, { headers }), {
        params: Promise.resolve({ path: ["world"] }),
      });
    await read({});
    await read({ "x-kazusa-player": passFor(ICHIKA) });
    const roles = upstream.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get("x-kazusa-role"),
    );
    expect(roles).toEqual(["visitor", "collaborator"]);
  });
});
