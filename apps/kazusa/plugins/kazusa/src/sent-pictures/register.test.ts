import { MODEL_OFF } from "@kazusa/client";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAs } from "../messaging/conversations.ts";
import { pictureModels, type PictureModel } from "../models/http.ts";
import { bundledSkillText } from "../skill-text.ts";
import {
  describePrompt,
  pictureModelFor,
  plainDescription,
} from "./register.ts";
import {
  keepSentPicture,
  parseSentPictureName,
  sentPictureFile,
  sentPictureName,
} from "./store.ts";

const model = (ref: string, name: string, available = true): PictureModel => {
  const [provider, ...id] = ref.split("/");
  return { ref, provider, id: id.join("/"), name, available };
};

const CONFIG = {
  picture: ["Gemini 3.8 Flash", "GPT-5.4 Mini"],
  providers: ["openrouter", "venice"],
};

describe("pictureModels", () => {
  it("lists only models that take pictures, tools or not, with a key", () => {
    expect(
      pictureModels({
        models: [
          { id: "glm", name: "GLM", provider: "venice", input: ["text"] },
          {
            id: "gemini-3-8-flash",
            name: "Gemini 3.8 Flash",
            provider: "venice",
            input: ["text", "image"],
            supportsTools: false,
          },
          {
            id: "gpt-5.4-mini",
            name: "GPT-5.4 Mini",
            provider: "openai",
            input: ["text", "image"],
            unavailableReason: "missing-auth",
          },
          { id: "old", name: "Old", provider: "venice" },
        ],
      }),
    ).toEqual([model("venice/gemini-3-8-flash", "Gemini 3.8 Flash")]);
  });
});

describe("pictureModelFor", () => {
  const gemini = model("venice/gemini-3-8-flash", "Gemini 3.8 Flash");
  const mini = model("openai/gpt-5.4-mini", "GPT-5.4 Mini");
  const kimi = model("openrouter/moonshotai/kimi-k2.6", "Kimi K2.6");

  it("runs the pick, else the first preferred model served", () => {
    expect(
      pictureModelFor([mini, gemini, kimi], kimi.ref, undefined, CONFIG),
    ).toEqual({ current: kimi, configured: gemini });
    expect(
      pictureModelFor([mini, gemini, kimi], undefined, undefined, CONFIG),
    ).toEqual({ current: gemini, configured: gemini });
  });

  it("runs nothing when None is picked, but still says what would run", () => {
    expect(
      pictureModelFor([mini, gemini, kimi], MODEL_OFF, undefined, CONFIG),
    ).toEqual({ configured: gemini });
  });

  it("falls back to the world's chat model only when it takes pictures", () => {
    expect(pictureModelFor([kimi], undefined, kimi.ref, CONFIG)).toEqual({
      current: kimi,
      configured: kimi,
    });
    expect(pictureModelFor([kimi], undefined, "venice/glm", CONFIG)).toEqual(
      {},
    );
  });

  it("finds a preferred model by its own name when the catalog renames it", () => {
    const [fast] = pictureModels({
      models: [
        {
          id: "gemini-3-8-flash",
          name: "Gemini 3.8 Flash",
          alias: "Fast",
          provider: "venice",
          input: ["text", "image"],
        },
      ],
    });
    expect(fast).toMatchObject({ name: "Gemini 3.8 Flash", alias: "Fast" });
    expect(pictureModelFor([fast], undefined, undefined, CONFIG)).toEqual({
      current: fast,
      configured: fast,
    });
  });

  it("passes over a pick or preference whose key is gone", () => {
    const keyless = { ...gemini, available: false };
    expect(
      pictureModelFor([keyless, mini], keyless.ref, undefined, CONFIG),
    ).toEqual({ current: mini, configured: mini });
  });
});

describe("plainDescription", () => {
  it("makes one paragraph of plain words from a model's Markdown", () => {
    expect(
      plainDescription(
        "**A cat** on a desk.\n\n* **Fur:** grey\n* `Eyes`: shut\n## Setting\nAn office.",
      ),
    ).toBe("A cat on a desk. Fur: grey Eyes: shut Setting An office.");
  });

  it("cuts a description that runs on", () => {
    const long = plainDescription("word ".repeat(400));
    expect(long.length).toBeLessThanOrEqual(1_200);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("describePrompt", () => {
  it("asks the skill's prompt, and adds the caption only when there is one", () => {
    const text = bundledSkillText();
    const bare = describePrompt(text);
    expect(bare).toMatch(/^Describe this picture/);
    expect(bare).not.toContain("{caption}");
    expect(describePrompt(text, "  ")).toBe(bare);
    const captioned = describePrompt(text, "my cat Mochi");
    expect(captioned.startsWith(bare)).toBe(true);
    expect(captioned).toContain('"my cat Mochi"');
  });
});

describe("sent picture files", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("rest of a png"),
  ]);

  it("keeps a picture once, by the hash of its bytes", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "sent-pictures-"));
    const ref = keepSentPicture(png, "image/png", dir);
    expect(ref?.ext).toBe("png");
    expect(ref?.id).toMatch(/^[a-f0-9]{64}$/);
    expect(keepSentPicture(png, "image/png", dir)).toEqual(ref);
    expect(readFileSync(sentPictureFile(ref!, dir))).toEqual(png);
    expect(parseSentPictureName(sentPictureName(ref!))).toEqual(ref);
  });

  it("refuses what isn't the picture it claims to be, and names outside the folder", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "sent-pictures-"));
    expect(keepSentPicture(png, "image/webp", dir)).toBeUndefined();
    expect(keepSentPicture(Buffer.from("<svg/>"), undefined, dir)).toBe(
      undefined,
    );
    expect(parseSentPictureName(`../${"a".repeat(64)}.png`)).toBeUndefined();
    expect(parseSentPictureName(`${"a".repeat(64)}.svg`)).toBeUndefined();
  });
});

describe("readAs", () => {
  it("reads a picture as its description", () => {
    expect(
      readAs({
        text: "A grey cat asleep.",
        type: "picture",
      }),
    ).toBe("[picture: A grey cat asleep.]");
  });
});
