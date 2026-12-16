import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyGeneral, generalOf, worldPicture } from "./general.ts";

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
    ).toThrow(/You're already playing as them/);
    expect(() =>
      applyGeneral(RAW, { systemAgent: "sensei" }, { cast: CAST }),
    ).toThrow(/A new game plays them/);
    expect(() =>
      applyGeneral(RAW, { defaultUserCharacter: "arona" }, { cast: CAST }),
    ).toThrow(/A new game plays them/);
  });

  it("keeps starting groups in one field", () => {
    const next = applyGeneral(
      RAW,
      { defaultGroups: ["club", "prefect_team"] },
      { cast: CAST },
    );
    expect(next.kazusa).not.toHaveProperty("defaultGroup");
    expect(next.kazusa).toHaveProperty("defaultGroups", [
      "club",
      "prefect_team",
    ]);
    expect(
      applyGeneral(RAW, { defaultGroups: [] }, { cast: CAST }).kazusa,
    ).not.toHaveProperty("defaultGroups");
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
      defaultGroups: [],
      defaultCharacters: ["hoshino"],
      pictures: {},
    });
  });

  it("starts groups from both of the manifest's fields", () => {
    expect(
      generalOf(
        {
          name: "kivotos",
          kazusa: {
            defaultGroup: "Club",
            defaultGroups: ["Club", "Prefect Team"],
            config: {},
          },
        },
        CAST,
      ).defaultGroups,
    ).toEqual(["Club", "Prefect Team"]);
  });
});

describe("worldPicture", () => {
  it("finds a cover or display picture only inside the world", () => {
    const root = mkdtempSync(path.join(tmpdir(), "kazusa-general-"));
    const dir = path.join(root, "world");
    mkdirSync(path.join(dir, "shared"), { recursive: true });
    writeFileSync(path.join(dir, "shared/cover.webp"), "RIFF");
    writeFileSync(path.join(root, "secret.webp"), "secret");
    symlinkSync(
      path.join(root, "secret.webp"),
      path.join(dir, "shared/link.webp"),
    );
    const world = (kazusa: Record<string, unknown>) => ({
      name: "w",
      kazusa: { config: {}, ...kazusa },
    });
    expect(
      worldPicture(dir, world({ cover: "shared/cover.webp" }), "cover"),
    ).toMatchObject({ type: "image/webp" });
    expect(
      generalOf(world({ cover: "shared/cover.webp" }), [], dir).pictures,
    ).toHaveProperty("cover");
    for (const named of [
      "shared/link.webp",
      "../secret.webp",
      "shared/missing.webp",
      "package.json",
    ])
      expect(worldPicture(dir, world({ avatar: named }), "avatar")).toBe(
        undefined,
      );
  });
});
