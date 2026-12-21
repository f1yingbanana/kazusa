#!/usr/bin/env node
/**
 * Who is active in the running world, and making characters active or inactive:
 * for the system agent, when the player asks (its `kazusa-player` skill). Run
 * from the world's folder, where its commands start:
 *
 * - `list [text]`: each character with their id and groups, or those whose name,
 *   id or group has `text` in it.
 * - `on <who>...`, `off <who>...`: by id or full name. Someone being played stays
 *   active.
 *
 * It asks the Gateway, as Characters → Who's active does.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const USAGE = "Use: active.mjs list [text] | on <who>... | off <who>...";

/** Where the world's Gateway is, and the token it takes. */
export function gatewayOf(world, env = process.env) {
  const read = (file) => {
    const at = path.join(world, file);
    return existsSync(at) ? readFileSync(at, "utf8") : "";
  };
  const port = JSON.parse(read("openclaw.json") || "{}").gateway?.port ?? 18789;
  const token =
    env.OPENCLAW_GATEWAY_TOKEN?.trim() ||
    parseEnv(read(".state/.env")).OPENCLAW_GATEWAY_TOKEN;
  return { url: `http://127.0.0.1:${port}/kazusa`, token };
}

/** Runs one command and returns what to print. */
export async function run([command, ...rest], { url, token }) {
  const call = async (route, body) => {
    const response = await fetch(`${url}/${route}`, {
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(60_000),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(answer.error ?? `HTTP ${response.status}`);
    return answer;
  };
  if (!["list", "on", "off"].includes(command)) throw new Error(USAGE);
  if (command !== "list" && !rest.length) throw new Error(USAGE);
  const { characters } = await call("characters");
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  if (command === "list") {
    const text = rest.join(" ").toLowerCase();
    const found = characters.filter(({ id, name, groups }) =>
      [id, name, ...(groups ?? [])].some((one) =>
        one.toLowerCase().includes(text),
      ),
    );
    const active = characters.filter(({ status }) => status.onstage).length;
    return [
      ...found.map(
        ({ id, name, groups, status }) =>
          `${status.onstage ? "active  " : "inactive"} ${id} (${name})${groups?.length ? `: ${groups.join(", ")}` : ""}`,
      ),
      `${active} of ${characters.length} are active.`,
    ].join("\n");
  }

  const ids = rest.map((who) => {
    const one =
      characters.find(({ id }) => same(id, who)) ??
      characters.find(({ name }) => same(name, who));
    if (!one)
      throw new Error(`Nobody is called "${who}". Find them with: list <text>`);
    return one.id;
  });
  await call("character/stage", { ids, onstage: command === "on" });
  // Read back, since someone being played stays active.
  const after = (await call("characters")).characters;
  return [
    ...after
      .filter(({ id }) => ids.includes(id))
      .map(
        ({ name, status }) =>
          `${name} is ${status.onstage ? "active" : "inactive"}.`,
      ),
    `${after.filter(({ status }) => status.onstage).length} of ${after.length} are active.`,
  ].join("\n");
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(await run(process.argv.slice(2), gatewayOf(process.cwd())));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
