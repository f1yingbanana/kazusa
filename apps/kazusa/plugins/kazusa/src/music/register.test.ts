import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import {
  MusicLibraryResponseSchema,
  MusicResponseSchema,
  VIEWER_ROLE_HEADER,
  type MusicEditPayload,
} from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import type {
  DecisionBatch,
  DecisionOutcome,
} from "openclaw/plugin-sdk/decisions";
import { describe, expect, it, vi } from "vitest";
import { createSkillLoader } from "../context-engine/skill-loader.ts";
import { createRouteRegistrar } from "../http/helpers.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import type { ModelSelection } from "../models/selection.ts";
import { registerMusic } from "./register.ts";

type Handler = (req: unknown, res: unknown) => Promise<void>;

const TALK = [
  { senderName: "Momoi", params: { text: "Is it on?" } },
  {
    senderName: "Momoi",
    params: { text: "pokes the console", type: "action" },
  },
  { senderName: "Midori", params: { text: "Yeah, it's dead." } },
].map((line, index) => ({
  ...line,
  id: `m${index}`,
  timestamp: Date.UTC(2026, 10, 24, 9, 45),
})) as unknown as MessageDelivery[];

const chosen = (
  question: string,
  probabilities: Record<string, number>,
): DecisionOutcome => ({
  status: "ok",
  result: {
    model: "jev",
    answers: {
      [question]: {
        type: "choice",
        choice: Object.keys(probabilities)[0],
        probabilities,
      },
    },
  },
  provenance: { providerId: "jev", rubricVersion: "1", runtimeGeneration: "1" },
});

async function setup(
  answer: (batch: DecisionBatch) => DecisionOutcome,
  { music = true } = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), "kazusa-music-"));
  const dir = path.join(root, "shared", "music");
  if (music) {
    for (const mood of ["cozy", "tender", "funeral"]) {
      await mkdir(path.join(dir, mood), { recursive: true });
      await writeFile(path.join(dir, mood, "1.mp3"), mood);
    }
    await writeFile(path.join(dir, "cozy", "notes.txt"), "secret");
    await writeFile(
      path.join(dir, "music.json"),
      JSON.stringify({
        moods: {
          cozy: "Resting.",
          tender: "Sincere.",
          tense: "Has no track yet.",
        },
        misreads: { funeral: "Someone has died." },
      }),
    );
  }
  const routes: Record<string, Handler> = {};
  const api = {
    config: { gateway: { auth: { token: "test-service-token" } } },
    pluginConfig: { location: { wikiDir: path.join(root, "shared", "wiki") } },
    registerHttpRoute: (opts: { path: string; handler: Handler }) => {
      routes[opts.path] = opts.handler;
    },
  } as unknown as OpenClawPluginApi;
  const evaluate = vi.fn(async (batch: DecisionBatch) => answer(batch));
  let picks: ModelSelection = {};
  registerMusic(api, createRouteRegistrar(api), {
    selection: {
      read: async () => picks,
      update: async (patch) => (picks = { ...picks, ...patch }),
    },
    evaluate,
    talkUpTo: async (id, limit) => {
      const at = TALK.findIndex((line) => line.id === id);
      return TALK.slice(Math.max(0, at + 1 - limit), at + 1);
    },
    skills: createSkillLoader({ worldDir: path.join(root, "none") }),
  });
  const call = async (url: string, role: string, body?: Buffer) => {
    const res = Object.assign(new PassThrough(), {
      status: 0,
      headers: {},
      headersSent: false,
      setHeader: vi.fn(),
      writeHead(status: number, headers: Record<string, unknown>) {
        res.status = status;
        res.headers = headers;
        res.headersSent = true;
      },
    });
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    await routes[new URL(url, "http://localhost").pathname]?.(
      Object.assign(Readable.from(body ? [body] : []), {
        method: body ? "POST" : "GET",
        url,
        socket: new Socket(),
        headers: {
          authorization: "Bearer test-service-token",
          [VIEWER_ROLE_HEADER]: role,
        },
      }),
      res,
    );
    const headers: Record<string, unknown> = res.headers;
    return {
      status: res.status,
      headers,
      body: Buffer.concat(chunks).toString(),
    };
  };
  const get = (url: string, role = "owner") => call(url, role);
  const edit = (change: MusicEditPayload, role = "owner") =>
    call("/kazusa/music/edit", role, Buffer.from(JSON.stringify(change)));
  const upload = (query: string, bytes: Buffer) =>
    call(`/kazusa/music/upload?${query}`, "owner", bytes);
  const library = async () =>
    MusicLibraryResponseSchema.parse(
      JSON.parse((await get("/kazusa/music/library")).body),
    );
  return { get, edit, upload, library, evaluate, dir };
}

describe("music routes", () => {
  it("lists the moods that have tracks, and serves only those tracks", async () => {
    const { get } = await setup(() => chosen("mood", {}));
    const listed = MusicResponseSchema.parse(
      JSON.parse((await get("/kazusa/music")).body),
    );
    expect(Object.keys(listed.moods)).toEqual(["cozy", "tender"]);
    expect(Object.keys(listed.misreads)).toEqual(["funeral"]);
    const track = await get(listed.moods.cozy[0]);
    expect(track).toMatchObject({ status: 200, body: "cozy" });
    expect(track.headers["Content-Type"]).toBe("audio/mpeg");
    for (const url of [
      "/kazusa/music/track?mood=cozy&name=notes",
      "/kazusa/music/track?mood=..&name=1",
      "/kazusa/music/track?mood=cozy&name=../funeral/1",
    ])
      expect((await get(url)).status).toBe(404);
  });

  it("judges a talk's mood from its last lines, once per line", async () => {
    const { get, evaluate } = await setup(() => chosen("mood", { cozy: 1 }));
    const answers = await Promise.all([
      get("/kazusa/music/mood?message=m2"),
      get("/kazusa/music/mood?message=m2"),
    ]);
    for (const { body } of answers)
      expect(JSON.parse(body)).toEqual({ moods: { cozy: 1 } });
    expect(evaluate).toHaveBeenCalledOnce();
    const [batch] = evaluate.mock.calls[0];
    expect(batch.state).toEqual({
      time: "Tuesday 09:45",
      recentLines: [
        "Momoi: Is it on?",
        "Momoi *pokes the console*",
        "Midori: Yeah, it's dead.",
      ],
    });
    expect(batch.questions.mood).toMatchObject({
      criteria: { cozy: "Resting.", tender: "Sincere." },
    });
  });

  it("misreads a line from its words alone, only when it is clear", async () => {
    let likely = 0.9;
    const { get, evaluate } = await setup(() =>
      chosen("misread", { funeral: likely, ordinary: 1 - likely }),
    );
    expect(
      JSON.parse((await get("/kazusa/music/misread?message=m2")).body),
    ).toEqual({ misread: "funeral" });
    const [batch] = evaluate.mock.calls[0];
    expect(batch.state).toEqual({ line: "Yeah, it's dead." });
    expect(batch.questions.misread).toMatchObject({
      criteria: { funeral: "Someone has died.", ordinary: expect.any(String) },
    });
    likely = 0.4;
    expect(
      JSON.parse((await get("/kazusa/music/misread?message=m0")).body),
    ).toEqual({});
  });

  it("gives a visitor what was judged, and never asks for them", async () => {
    const { get, evaluate } = await setup(() => chosen("mood", { cozy: 1 }));
    const mood = "/kazusa/music/mood?message=m2";
    expect(JSON.parse((await get(mood, "visitor")).body)).toEqual({
      moods: {},
    });
    await get("/kazusa/music/misread?message=m2", "visitor");
    expect(evaluate).not.toHaveBeenCalled();
    await get(mood);
    expect(JSON.parse((await get(mood, "visitor")).body)).toEqual({
      moods: { cozy: 1 },
    });
    expect(evaluate).toHaveBeenCalledOnce();
  });

  it("answers empty and asks again when nobody could judge", async () => {
    const { get, evaluate } = await setup(() => ({
      status: "unavailable",
      reason: "credentials-unavailable",
    }));
    for (let i = 0; i < 2; i++)
      expect(
        JSON.parse((await get("/kazusa/music/mood?message=m2")).body),
      ).toEqual({ moods: {} });
    expect(evaluate).toHaveBeenCalledTimes(2);
  });

  it("asks nothing for an unknown line or a world without music", async () => {
    const world = await setup(() => chosen("mood", { cozy: 1 }));
    await world.get("/kazusa/music/mood?message=nope");
    expect(world.evaluate).not.toHaveBeenCalled();
    const bare = await setup(() => chosen("mood", {}), { music: false });
    expect(JSON.parse((await bare.get("/kazusa/music")).body)).toEqual({
      moods: {},
      misreads: {},
    });
    await bare.get("/kazusa/music/mood?message=m2");
    await bare.get("/kazusa/music/misread?message=m2");
    expect(bare.evaluate).not.toHaveBeenCalled();
  });

  it("goes silent when turned off, and asks nothing", async () => {
    const { get, edit, evaluate } = await setup(() =>
      chosen("mood", { cozy: 1 }),
    );
    await edit({ action: "settings", on: false });
    expect(JSON.parse((await get("/kazusa/music")).body)).toEqual({
      moods: {},
      misreads: {},
    });
    await get("/kazusa/music/mood?message=m2");
    await get("/kazusa/music/misread?message=m2");
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("asks for visitors once the owner says so", async () => {
    const { get, edit, evaluate } = await setup(() =>
      chosen("misread", { funeral: 0.9 }),
    );
    await edit({ action: "settings", visitors: true });
    const answer = await get("/kazusa/music/misread?message=m2", "visitor");
    expect(JSON.parse(answer.body)).toEqual({ misread: "funeral" });
    expect(evaluate).toHaveBeenCalledOnce();
  });

  it("plays the only mood there is without asking", async () => {
    const { get, edit, evaluate } = await setup(() => chosen("mood", {}));
    await edit({ action: "remove", name: "tender" });
    expect(
      JSON.parse((await get("/kazusa/music/mood?message=m2")).body),
    ).toEqual({ moods: { cozy: 1 } });
    expect(evaluate).not.toHaveBeenCalled();
  });
});

const MP3 = Buffer.from("ID3 a tune");

describe("changing the music", () => {
  it("adds a mood, uploads to it, and asks with its description at once", async () => {
    const world = await setup(() => chosen("mood", { cozy: 1 }));
    await world.get("/kazusa/music/mood?message=m2");
    await world.edit({
      action: "describe",
      kind: "moods",
      name: "festival",
      when: "Drums and flutes. Fireworks.",
    });
    // No track yet: never offered.
    await world.get("/kazusa/music/mood?message=m2");
    expect(world.evaluate.mock.lastCall?.[0].questions.mood).not.toHaveProperty(
      "criteria.festival",
    );
    await world.upload("mood=festival&track=stalls", MP3);
    await world.upload("mood=festival&track=stalls", MP3);
    const { moods } = await world.library();
    const festival = moods.find(({ name }) => name === "festival");
    expect(festival?.tracks.map(({ name }) => name)).toEqual([
      "stalls",
      "stalls-2",
    ]);
    await world.get("/kazusa/music/mood?message=m2");
    expect(world.evaluate.mock.lastCall?.[0].questions.mood).toHaveProperty(
      "criteria.festival",
      "Drums and flutes. Fireworks.",
    );
  });

  it("removes a track, then a mood with the rest", async () => {
    const { edit, upload, library, dir } = await setup(() =>
      chosen("mood", {}),
    );
    await upload("mood=cozy&track=tea", MP3);
    await edit({ action: "remove-track", name: "cozy", track: "1" });
    expect((await library()).moods[0]?.tracks).toMatchObject([{ name: "tea" }]);
    await edit({ action: "remove", name: "cozy" });
    expect((await library()).moods.map(({ name }) => name)).not.toContain(
      "cozy",
    );
    expect(existsSync(path.join(dir, "cozy"))).toBe(false);
  });

  it("refuses what isn't audio, a mood there isn't, and a name in use", async () => {
    const { edit, upload, library } = await setup(() => chosen("mood", {}));
    const before = await library();
    for (const answer of [
      await upload("mood=cozy&track=page", Buffer.from("<html></html>")),
      await upload("mood=nowhere&track=tea", MP3),
      await upload("mood=..&track=tea", MP3),
      await upload("mood=constructor&track=tea", MP3),
      await edit({
        action: "describe",
        kind: "moods",
        name: "funeral",
        when: "Again.",
      }),
      await edit({
        action: "describe",
        kind: "misreads",
        name: "ordinary",
        when: "Again.",
      }),
      await edit({ action: "settings", on: false }, "visitor"),
    ])
      expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await library()).toEqual(before);
  });

  it("never writes over a music.json it can't read", async () => {
    const { edit, dir } = await setup(() => chosen("mood", {}));
    const file = path.join(dir, "music.json");
    await writeFile(file, "{ half");
    const answer = await edit({
      action: "describe",
      kind: "moods",
      name: "festival",
      when: "Drums.",
    });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await readFile(file, "utf8")).toBe("{ half");
  });
});
