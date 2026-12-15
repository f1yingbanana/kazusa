import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { brainFor, isConsoleChat, readFace, speaksAs } from "./console.ts";

const WEARING = { agent: "console", member: "arona" };
const NOBODY = { agent: "console", member: "console" };

describe("brainFor", () => {
  it("sends the operator's line in the console's chat to the console", () => {
    expect(
      brainFor(WEARING, "arona", "agent:arona:chat:direct:user:sensei"),
    ).toBe("console");
    expect(
      brainFor(NOBODY, "console", "agent:console:chat:direct:user:sensei"),
    ).toBe("console");
  });

  it("never sends a character's or guest's line to the console", () => {
    for (const sessionKey of [
      "agent:arona:chat:direct:hoshino",
      "agent:arona:chat:group:abc123",
      "agent:arona:chat:huddle:def456",
      "agent:arona:chat:direct:guest:discord-ab12cd34ef",
      "agent:arona:tasks",
    ])
      expect(brainFor(WEARING, "arona", sessionKey)).toBe("arona");
  });

  it("leaves everyone else, and a world with no console, alone", () => {
    expect(
      brainFor(WEARING, "hoshino", "agent:hoshino:chat:direct:arona"),
    ).toBe("hoshino");
    expect(brainFor({}, "arona", "agent:arona:chat:direct:user:sensei")).toBe(
      "arona",
    );
  });

  it("follows who the console wears: the one it wore before has their brain back", () => {
    expect(
      brainFor(
        { agent: "console", member: "hoshino" },
        "arona",
        "agent:arona:chat:direct:user:sensei",
      ),
    ).toBe("arona");
  });
});

describe("speaksAs", () => {
  it("is who the console wears for its turns, and everyone themself", () => {
    expect(speaksAs(WEARING, "console")).toBe("arona");
    expect(speaksAs(WEARING, "arona")).toBe("arona");
    expect(speaksAs(NOBODY, "console")).toBe("console");
  });
});

describe("isConsoleChat", () => {
  it("is the console's member with a person, alone", () => {
    expect(isConsoleChat(WEARING, ["user:sensei", "arona"])).toBe(true);
    expect(isConsoleChat(WEARING, ["hoshino", "arona"])).toBe(false);
    expect(isConsoleChat(WEARING, ["user:sensei", "hoshino"])).toBe(false);
    expect(isConsoleChat(WEARING, ["user:sensei", "arona", "hoshino"])).toBe(
      false,
    );
  });
});

describe("readFace", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });
  const world = (kazusa: unknown) => {
    const dir = mkdtempSync(path.join(tmpdir(), "kazusa-face-"));
    dirs.push(dir);
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "w", kazusa }),
    );
    return dir;
  };

  it("reads who the world's package.json names, or nobody", () => {
    expect(readFace(world({ systemAgent: "arona" }))).toBe("arona");
    expect(readFace(world({}))).toBeUndefined();
  });

  it("reads it again once the file changes", () => {
    const dir = world({ systemAgent: "arona" });
    expect(readFace(dir)).toBe("arona");
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "w", kazusa: { systemAgent: "hoshino-x" } }),
    );
    expect(readFace(dir)).toBe("hoshino-x");
  });
});
