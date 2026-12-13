// @vitest-environment jsdom
import type { CharacterSummary } from "@kazusa/client";
import { cleanup, renderHook } from "@testing-library/react";
import { withNuqsTestingAdapter } from "nuqs/adapters/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isCast } from "@/hooks/use-characters";
import { useCastBook } from "./cast";

const CHARACTERS: CharacterSummary[] = [
  { id: "hoshino", name: "Hoshino", kind: "agent", groups: [], aliases: [] },
  {
    id: "arona",
    name: "ARONA",
    kind: "agent",
    isSystemAgent: true,
    groups: [],
    aliases: [],
  },
  { id: "clerk", name: "Clerk", kind: "npc", groups: [], aliases: [] },
];

vi.mock("@/hooks/use-characters", async (original) => ({
  ...(await original<typeof import("@/hooks/use-characters")>()),
  useCharacters: () => ({ characters: CHARACTERS }),
}));
vi.mock("@/hooks/use-stage", () => ({ useOffstage: () => new Set(["arona"]) }));
vi.mock("@/hooks/use-wiki", () => ({ usePageName: () => (id: string) => id }));
afterEach(cleanup);

describe("useCastBook", () => {
  it("lists the system agent with everyone who can be made active, NPCs left out", () => {
    const { result } = renderHook(() => useCastBook(), {
      wrapper: withNuqsTestingAdapter(),
    });
    expect(result.current.cast.map(({ id }) => id)).toEqual([
      "arona",
      "hoshino",
    ]);
    // Who plays or is asked for still leaves her out.
    expect(CHARACTERS.filter(isCast).map(({ id }) => id)).toEqual(["hoshino"]);
  });

  it("shows her among the inactive when she is", () => {
    const { result } = renderHook(() => useCastBook(), {
      wrapper: withNuqsTestingAdapter({ searchParams: "?chars.show=offstage" }),
    });
    expect(result.current.order).toEqual(["arona"]);
  });
});
