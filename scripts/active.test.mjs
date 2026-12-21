import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it } from "vitest";
import { run } from "./active.mjs";

let server;
let gateway;
let cast;

beforeEach(async () => {
  cast = [
    { id: "airi", name: "Airi Kurimura", groups: ["sweets"], on: true },
    { id: "hina", name: "Hina Sorasaki", groups: ["prefects"], on: false },
    { id: "sensei", name: "Sensei", groups: [], on: true, played: true },
  ];
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (status, value) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.headers.authorization !== "Bearer secret")
      return send(401, { error: "Unauthorized" });
    if (req.url === "/kazusa/character/stage") {
      const { ids, onstage } = JSON.parse(body);
      for (const one of cast)
        if (ids.includes(one.id) && !(one.played && !onstage)) one.on = onstage;
      return send(200, { statuses: {} });
    }
    send(200, {
      characters: cast.map(({ on, ...one }) => ({
        ...one,
        status: { onstage: on },
      })),
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  gateway = {
    url: `http://127.0.0.1:${server.address().port}/kazusa`,
    token: "secret",
  };
});
afterEach(() => new Promise((done) => server.close(done)));

it("lists who is active, by name, id or group", async () => {
  expect(await run(["list"], gateway)).toContain("2 of 3 are active.");
  const found = await run(["list", "prefects"], gateway);
  expect(found).toContain("inactive hina (Hina Sorasaki): prefects");
  expect(found).not.toContain("airi");
});

it("makes people active and inactive, by id or full name", async () => {
  expect(await run(["on", "Hina Sorasaki"], gateway)).toBe(
    "Hina Sorasaki is active.\n3 of 3 are active.",
  );
  expect(await run(["off", "hina", "airi"], gateway)).toContain(
    "1 of 3 are active.",
  );
});

it("says so when someone being played stays active", async () => {
  expect(await run(["off", "sensei"], gateway)).toContain("Sensei is active.");
});

it("changes nobody when a name is unknown", async () => {
  await expect(run(["on", "hina", "nobody"], gateway)).rejects.toThrow(
    'Nobody is called "nobody"',
  );
  expect(cast[1].on).toBe(false);
});

it("passes on why the Gateway refused", async () => {
  await expect(run(["list"], { ...gateway, token: "no" })).rejects.toThrow(
    "Unauthorized",
  );
});
