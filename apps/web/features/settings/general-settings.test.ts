import { describe, expect, it } from "vitest";
import { generalChanges, generalOptions } from "./general-settings";

const option = (value: string) => ({ value, label: value });
const OPTIONS = ["arona", "hoshino", "sensei"].map(option);
const SAVED = {
  displayName: "Kivotos",
  description: "",
  systemAgent: "arona",
  defaultUserCharacter: "sensei",
  defaultCharacters: ["hoshino"],
};

describe("generalOptions", () => {
  it("never offers the one played, now or in a new game, as the system agent", () => {
    const offered = generalOptions(OPTIONS, SAVED, "hoshino");
    expect(offered.systemAgent.map(({ value }) => value)).toEqual(["arona"]);
  });

  it("never offers the system agent to play", () => {
    const offered = generalOptions(OPTIONS, SAVED, undefined);
    expect(offered.playAs.map(({ value }) => value)).toEqual([
      "hoshino",
      "sensei",
    ]);
  });

  it("offers only who isn't starting active yet", () => {
    const offered = generalOptions(OPTIONS, SAVED, undefined);
    expect(offered.startActive.map(({ value }) => value)).toEqual([
      "arona",
      "sensei",
    ]);
  });
});

describe("generalChanges", () => {
  it("sends only what changed, nobody as null", () => {
    expect(
      generalChanges(SAVED, { ...SAVED, systemAgent: null, description: "x" }),
    ).toEqual({ systemAgent: null, description: "x" });
    expect(generalChanges(SAVED, SAVED)).toEqual({});
  });
});
