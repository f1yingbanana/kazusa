import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendFile } from "./send-file";

const MB = 1024 * 1024;
let parts: { at: number; size: number }[];
let ids: Set<string | null>;
/** Answers each part in turn; what isn't here takes the whole part. */
let answers: ((at: number, size: number) => unknown)[];

beforeEach(() => {
  parts = [];
  ids = new Set();
  answers = [];
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1_000 });
  vi.stubGlobal("fetch", async (url: string, init: { body: Blob }) => {
    const { searchParams } = new URL(url, "http://kazusa");
    ids.add(searchParams.get("id"));
    const at = Number(searchParams.get("at"));
    const { size } = init.body;
    parts.push({ at, size });
    const answer = answers.shift() ?? (() => ({ received: at + size }));
    return Response.json(answer(at, size));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const send = (bytes: number) =>
  sendFile(
    "mine",
    new File([new Uint8Array(bytes)], "world.kazusa"),
    new AbortController().signal,
  );

it("sends the start alone, then the rest in parts", async () => {
  expect(await send(40 * MB)).toBeNull();
  expect(parts).toEqual([
    { at: 0, size: 1024 },
    { at: 1024, size: 16 * MB },
    { at: 1024 + 16 * MB, size: 16 * MB },
    { at: 1024 + 32 * MB, size: 8 * MB - 1024 },
  ]);
  expect([...ids]).toEqual(["mine"]);
});

it("stops at the start of a file that can't be opened", async () => {
  answers = [() => ({ error: "", about: { problem: "other" } })];
  expect(await send(40 * MB)).toMatchObject({
    about: { problem: "other" },
  });
  expect(parts).toHaveLength(1);
});

it("says at once that an empty file is none", async () => {
  expect(await send(0)).toMatchObject({ about: { problem: "other" } });
  expect(parts).toEqual([]);
});

it("goes on from where a part was cut off", async () => {
  answers = [
    (at, size) => ({ received: at + size }),
    () => {
      throw new Error("The connection dropped.");
    },
    (at) => ({ received: at + 5 * MB }),
  ];
  expect(await send(20 * MB)).toBeNull();
  expect(parts.map(({ at }) => at)).toEqual([0, 1024, 1024, 1024 + 5 * MB]);
});
