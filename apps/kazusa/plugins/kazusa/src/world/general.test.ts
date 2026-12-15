import { describe, expect, it } from "vitest";
import { applyGeneral, generalOf } from "./general.ts";

const CAST = ["arona", "hoshino", "sensei"];
const RAW = {
  name: "kivotos",
  displayName: "Kivotos",
  version: "0.6.0",
  kazusa: {
    systemAgent: "arona",
    defaultUserCharacter: "sensei",
    defaultGroup: "Club",
    config: { user: { id: "user:sensei" } },
  },
};

describe("applyGeneral", () => {
  it("writes under the manifest's own names, keeping the rest", () => {
    const next = applyGeneral(
      RAW,
      { displayName: " Kivotos Nights ", systemAgent: "hoshino" },
      { cast: CAST, playing: "sensei" },
    );
    expect(next).toEqual({
      ...RAW,
      displayName: "Kivotos Nights",
      kazusa: { ...RAW.kazusa, systemAgent: "hoshino" },
    });
  });

  it("drops the field for nobody", () => {
    const next = applyGeneral(
      RAW,
      { systemAgent: null, defaultUserCharacter: null, description: "" },
      { cast: CAST },
    );
    expect(next.kazusa).not.toHaveProperty("systemAgent");
    expect(next.kazusa).not.toHaveProperty("defaultUserCharacter");
    expect(next).not.toHaveProperty("description");
  });

  it("never makes the one played the system agent, now or in a new game", () => {
    expect(() =>
      applyGeneral(
        RAW,
        { systemAgent: "hoshino" },
        { cast: CAST, playing: "hoshino" },
      ),
    ).toThrow(/You're playing them/);
    expect(() =>
      applyGeneral(RAW, { systemAgent: "sensei" }, { cast: CAST }),
    ).toThrow(/A new game plays them/);
    expect(() =>
      applyGeneral(RAW, { defaultUserCharacter: "arona" }, { cast: CAST }),
    ).toThrow(/A new game plays them/);
  });

  it("refuses anyone outside the cast", () => {
    expect(() =>
      applyGeneral(RAW, { defaultCharacters: ["console"] }, { cast: CAST }),
    ).toThrow(/Character not found: console/);
  });
});

describe("generalOf", () => {
  it("reads a face no longer in the cast as nobody", () => {
    expect(
      generalOf(
        {
          name: "kivotos",
          kazusa: {
            systemAgent: "gone",
            defaultCharacters: ["hoshino", "gone"],
            config: {},
          },
        },
        CAST,
      ),
    ).toEqual({
      displayName: "kivotos",
      description: "",
      systemAgent: null,
      defaultUserCharacter: null,
      defaultCharacters: ["hoshino"],
    });
  });
});
