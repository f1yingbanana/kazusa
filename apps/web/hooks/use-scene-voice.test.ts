import { describe, expect, it } from "vitest";
import type { SceneLine } from "@/lib/scene/state";
import { encodeWav, monoOf } from "@/lib/voice/wav";
import { lineToHear } from "./use-scene-voice";

const line = (patch: Partial<SceneLine> = {}): SceneLine => ({
  speakerId: "akane",
  speakerName: "Akane",
  kind: "speech",
  text: "おはようございます、ご主人様。",
  cutOff: false,
  shownAt: 1_000,
  ...patch,
});

describe("lineToHear", () => {
  it("hears speech that just went on screen", () => {
    expect(lineToHear(line(), "sensei", undefined)).toEqual({
      speakerId: "akane",
      text: "おはようございます、ご主人様。",
    });
  });

  it("can speak the current historical subtitle when the viewer opens the scene", () => {
    const historical = line({ messageId: "m1", shownAt: undefined });
    const heard = lineToHear(historical, "sensei", undefined, true);
    expect(heard?.messageId).toBe("m1");
    expect(lineToHear(historical, "sensei", heard, true)).toBeUndefined();
  });

  it("hears nothing read from history, done, or said by the player", () => {
    expect(lineToHear(line({ shownAt: undefined }), "sensei", undefined)).toBe(
      undefined,
    );
    expect(lineToHear(line({ kind: "action" }), "sensei", undefined)).toBe(
      undefined,
    );
    expect(lineToHear(line({ speakerId: "sensei" }), "sensei", undefined)).toBe(
      undefined,
    );
    expect(lineToHear(undefined, "sensei", undefined)).toBe(undefined);
  });

  it("hears a line once while it is said and again when it commits or is cut", () => {
    const heard = lineToHear(
      line({ said: { from: 0, until: 9 } }),
      "x",
      undefined,
    );
    expect(lineToHear(line({ messageId: "m1" }), "x", heard)).toBe(undefined);
    expect(
      lineToHear(
        line({ messageId: "m1", text: "おはよう—", cutOff: true }),
        "x",
        heard,
      ),
    ).toBe(undefined);
  });

  it("tells two sent lines apart by their message, not their words", () => {
    const yes = lineToHear(
      line({ messageId: "m1", text: "Yes." }),
      "x",
      undefined,
    );
    expect(
      lineToHear(line({ messageId: "m2", text: "Yes. I agree." }), "x", yes),
    ).toBeDefined();
    expect(
      lineToHear(line({ messageId: "m3", text: "Yes." }), "x", yes),
    ).toBeDefined();
    expect(lineToHear(line({ messageId: "m1", text: "Yes." }), "x", yes)).toBe(
      undefined,
    );
  });

  it("hears identical words again when a new utterance starts", () => {
    const heard = lineToHear(line({ messageId: "m1" }), "x", undefined);
    expect(
      lineToHear(line({ said: { from: 100, until: 200 } }), "x", heard),
    ).toBeDefined();
  });

  it("hears the next line, and the same words from someone else", () => {
    const heard = lineToHear(line(), "x", undefined);
    expect(
      lineToHear(line({ text: "お茶をどうぞ。" }), "x", heard),
    ).toBeDefined();
    expect(lineToHear(line({ speakerId: "neru" }), "x", heard)).toBeDefined();
  });
});

describe("recordings as WAVE", () => {
  it("averages channels and stops at a minute", () => {
    const left = new Float32Array([1, 0, 0.5]);
    const right = new Float32Array([0, 0, 0.5]);
    expect([...monoOf([left, right], 8_000)]).toEqual([0.5, 0, 0.5]);
    const long = new Float32Array(61 * 10);
    expect(monoOf([long], 10)).toHaveLength(600);
  });

  it("writes 16-bit mono samples after a 44-byte head", async () => {
    const wav = encodeWav(new Float32Array([1, -1, 0]), 48_000);
    const bytes = new DataView(await wav.arrayBuffer());
    expect(wav.size).toBe(44 + 6);
    expect(bytes.getUint32(24, true)).toBe(48_000);
    expect(bytes.getInt16(44, true)).toBe(32_767);
    expect(bytes.getInt16(46, true)).toBe(-32_767);
  });
});
