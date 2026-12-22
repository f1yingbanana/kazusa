import type { VoiceModelOption, VoiceModelsResponse } from "@kazusa/client";
import { describe, expect, it } from "vitest";
import {
  capabilities,
  heardOn,
  translateOptions,
  spokenLanguages,
  startCommand,
  switchWarning,
} from "./voice-settings";

const option = (patch: Partial<VoiceModelOption> = {}): VoiceModelOption => ({
  ref: "openai/tts-1",
  provider: "openai",
  name: "tts-1",
  available: true,
  presets: true,
  clone: false,
  describe: false,
  cues: true,
  ...patch,
});

const models = (
  voiced: Record<string, number>,
  withVoice: number,
): VoiceModelsResponse => ({ options: [], voiced, withVoice });

describe("switching voice models", () => {
  it("warns how many fall silent, since a voice belongs to one model", () => {
    const warning = switchWarning(models({ "openai/tts-1": 1 }, 4), option());
    expect(warning).toBe(
      "3 of 4 characters with a voice have none on tts-1 and go silent. Their voices are kept for switching back.",
    );
  });

  it("switches quietly when everyone is heard there, or nobody has a voice", () => {
    expect(switchWarning(models({ "openai/tts-1": 2 }, 2), option())).toBe(
      undefined,
    );
    expect(switchWarning(models({}, 0), option())).toBe(undefined);
  });
});

describe("spokenLanguages", () => {
  it("names what the model says it speaks", () => {
    expect(spokenLanguages(option({ languages: ["ja"] }))).toBe(
      "Speaks Japanese only.",
    );
    expect(spokenLanguages(option({ languages: ["ja", "en", "zh"] }))).toBe(
      "Speaks Japanese, English and Chinese.",
    );
    expect(spokenLanguages(option())).toBe(undefined);
    expect(
      spokenLanguages(
        option({ languages: ["ja", "en", "zh", "ko", "fr", "de"] }),
      ),
    ).toBe("Speaks 6 languages.");
  });
});

describe("speech.cpp", () => {
  it("says how to start it again with the picked model where it runs", () => {
    expect(startCommand("irodori-tts-v5-mf", "http://127.0.0.1:8090")).toBe(
      "speech serve irodori-tts-v5-mf --port 8090",
    );
    expect(startCommand("drama-3", "http://192.168.1.5:8080")).toBe(
      "speech serve drama-3 --port 8080 --host 192.168.1.5",
    );
    expect(startCommand("drama-3")).toBe("speech serve drama-3");
  });
});

describe("heardOn", () => {
  it("says how many with a voice are heard on the model in force", () => {
    expect(heardOn(2, 3)).toBe("2 of 3 characters with a voice are heard.");
    expect(heardOn(0, 0)).toBe("No character has a voice yet.");
  });
});

describe("translateOptions", () => {
  it("offers the languages with a name, by name", () => {
    expect(translateOptions(["ja", "zzz", "en", "en"])).toEqual([
      { value: "en", label: "English" },
      { value: "ja", label: "Japanese" },
    ]);
    expect(translateOptions([]).length).toBeGreaterThan(3);
  });
});

describe("capabilities", () => {
  it("says what a voice model takes as a voice", () => {
    expect(capabilities(option())).toBe("Voices");
    expect(
      capabilities(option({ presets: false, clone: true, describe: true })),
    ).toBe("Clones · Designs");
    expect(capabilities(option({ presets: false }))).toBe(undefined);
  });
});
