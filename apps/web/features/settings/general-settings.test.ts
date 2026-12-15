import { describe, expect, it } from "vitest";
import {
  castGroups,
  generalChanges,
  groupRef,
  startingCast,
} from "./general-settings";

const SAVED = {
  displayName: "Kivotos",
  description: "",
  systemAgent: "arona",
  defaultUserCharacter: "sensei",
  defaultGroups: ["club"],
  defaultCharacters: ["hoshino"],
};
const CAST = [
  { id: "airi", groups: ["club", "trinity"] },
  { id: "kazusa", groups: ["club"] },
  { id: "hoshino", groups: ["abydos"] },
  { id: "sensei" },
];

describe("generalChanges", () => {
  it("sends only what changed, nobody as null", () => {
    expect(
      generalChanges(SAVED, { ...SAVED, systemAgent: null, description: "x" }),
    ).toEqual({ systemAgent: null, description: "x" });
    expect(generalChanges(SAVED, SAVED)).toEqual({});
    expect(generalChanges(SAVED, { ...SAVED, defaultGroups: [] })).toEqual({
      defaultGroups: [],
    });
  });
});

describe("starting groups", () => {
  it("offers only groups two or more of the cast are in", () => {
    expect([...castGroups(CAST)]).toEqual([["club", ["airi", "kazusa"]]]);
  });

  it("reads a group a template names as its page id", () => {
    const groups = castGroups(CAST);
    const nameOf = (ref: string) => (ref === "club" ? "Sweets Club" : ref);
    expect(groupRef("Sweets Club", groups, nameOf)).toBe("club");
    expect(groupRef("club", groups, nameOf)).toBe("club");
    expect(groupRef("Gone Club", groups, nameOf)).toBe("Gone Club");
  });

  it("starts the groups' members and the others, once each", () => {
    expect([
      ...startingCast(
        { defaultGroups: ["club"], defaultCharacters: ["hoshino", "airi"] },
        castGroups(CAST),
      ),
    ]).toEqual(["airi", "kazusa", "hoshino"]);
  });
});
