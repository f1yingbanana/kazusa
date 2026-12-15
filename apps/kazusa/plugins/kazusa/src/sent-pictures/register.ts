import { stat } from "node:fs/promises";
import {
  MODEL_OFF,
  PictureModelSelectPayloadSchema,
  type PictureModelsResponse,
  type SentPictureUploadResponse,
  SENT_PICTURE_MAX_BYTES,
} from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { currentConfig } from "../current-config.ts";
import {
  createRouteRegistrar,
  readBytes,
  readJsonBody,
  sendFile,
  sendJson,
} from "../http/helpers.ts";
import type { PictureRef } from "../messaging/conversations.ts";
import { preferred, modelsConfig } from "../models/config.ts";
import { pictureModels, type PictureModel } from "../models/http.ts";
import type { ModelSelectionStore } from "../models/selection.ts";
import { adminCall } from "../providers/http.ts";
import { pluginSkillText, type SkillText } from "../skill-text.ts";
import {
  keepSentPicture,
  parseSentPictureName,
  sentPictureFile,
  sentPictureName,
  sentPictureType,
} from "./store.ts";

/** How long a catalog read answers for the picture model, so sends don't wait. */
const CATALOG_MS = 60_000;
/** The most of a description a line keeps; the skill asks for far less. */
const MAX_DESCRIPTION = 1_200;
/** Descriptions kept for a retried send, which must carry the same words. */
const KEPT_DESCRIPTIONS = 200;

export interface SentPictures {
  /**
   * What everyone will read of the picture, from the picture model; the same
   * words for the same picture and caption while the Gateway runs, so a retried
   * send is the same message.
   */
  readonly describe: (ref: PictureRef, caption?: string) => Promise<string>;
}

/**
 * The picture model in force: picked, else the first of `models.picture`
 * served, else the world's chat model if it takes pictures.
 */
export function pictureModelFor(
  options: readonly PictureModel[],
  picked: string | undefined,
  worldModel: string | undefined,
  config: {
    readonly picture: readonly string[];
    readonly providers: readonly string[];
  },
): { readonly current?: PictureModel; readonly configured?: PictureModel } {
  const usable = options.filter((option) => option.available);
  const configured =
    preferred(usable, config.picture, config.providers, (option) => option) ??
    usable.find((option) => option.ref === worldModel);
  if (picked === MODEL_OFF) return configured ? { configured } : {};
  const chosen = usable.find((option) => option.ref === picked);
  return {
    ...((chosen ?? configured) ? { current: chosen ?? configured } : {}),
    ...(configured ? { configured } : {}),
  };
}

/** One paragraph of plain words: no Markdown a model may have added anyway. */
export function plainDescription(text: string): string {
  const plain = text
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > MAX_DESCRIPTION
    ? `${plain.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`
    : plain;
}

export function describePrompt(text: SkillText, caption?: string): string {
  const prompt = text("picture-description#prompt");
  const words = caption?.trim();
  return words
    ? `${prompt}\n\n${text("picture-description#caption", { caption: words })}`
    : prompt;
}

/**
 * Pictures a person sends into a chat. Kept under `.state` by the hash of their
 * bytes, described once by the world's picture model with the
 * `picture-description` skill's words, and from then on read by everyone as
 * that description: characters never see the picture. The picture model is
 * picked like the decision model, kept in Kazusa's selection, never in
 * `openclaw.json`.
 */
export function registerSentPictures(
  api: OpenClawPluginApi,
  deps: {
    readonly selection: ModelSelectionStore;
    readonly worldModel: () => Promise<string | undefined>;
    readonly call?: (method: string, params: unknown) => Promise<unknown>;
    readonly text?: SkillText;
  },
): SentPictures {
  const route = createRouteRegistrar(api);
  const config = modelsConfig(api.pluginConfig);
  const call = deps.call ?? adminCall(api);
  const text = deps.text ?? pluginSkillText(api);

  let catalog: { at: number; models: Promise<PictureModel[]> } | undefined;
  const options = (fresh = false): Promise<PictureModel[]> => {
    if (fresh || !catalog || Date.now() - catalog.at > CATALOG_MS) {
      const models = call("models.list", {
        view: "all",
        includeDetails: true,
      }).then(pictureModels);
      catalog = { at: Date.now(), models };
      models.catch(() => {
        if (catalog?.models === models) catalog = undefined;
      });
    }
    return catalog.models;
  };

  const state = async (fresh = false): Promise<PictureModelsResponse> => {
    const models = await options(fresh);
    const { current, configured } = pictureModelFor(
      models,
      (await deps.selection.read()).picture,
      await deps.worldModel(),
      config,
    );
    return {
      ...(current ? { current: current.ref } : {}),
      ...(configured ? { configured: configured.ref } : {}),
      options: models.map((model) => ({
        ref: model.ref,
        provider: model.provider,
        name: model.alias ?? model.name,
        available: model.available,
      })),
    };
  };

  const kept = new Map<string, Promise<string>>();
  const describe = async (ref: PictureRef, caption?: string) => {
    const key = `${sentPictureName(ref)}\0${caption?.trim() ?? ""}`;
    const known = kept.get(key);
    if (known) return await known;
    const work = (async () => {
      const models = await options();
      const { current } = pictureModelFor(
        models,
        (await deps.selection.read()).picture,
        await deps.worldModel(),
        config,
      );
      if (!current)
        throw new Error(
          "No model here can look at pictures. Pick a picture model in Settings, under Models.",
        );
      const result =
        await api.runtime.mediaUnderstanding.describeImageFileWithModel({
          filePath: sentPictureFile(ref),
          mime: sentPictureType(ref),
          cfg: currentConfig(api),
          provider: current.provider,
          model: current.id,
          prompt: describePrompt(text, caption),
          timeoutMs: 60_000,
        });
      const description = plainDescription(result.text ?? "");
      if (!description)
        throw new Error(
          `${current.alias ?? current.name} said nothing about the picture.`,
        );
      return description;
    })();
    kept.set(key, work);
    work.catch(() => kept.delete(key));
    while (kept.size > KEPT_DESCRIPTIONS)
      kept.delete(kept.keys().next().value as string);
    return await work;
  };

  route("sent-picture/upload", "POST", async (req, res) => {
    const bytes = await readBytes(req, SENT_PICTURE_MAX_BYTES).catch(() => {
      throw new Error("That picture is larger than 10 MB.");
    });
    const ref = keepSentPicture(bytes, req.headers["content-type"]);
    if (!ref)
      throw new Error(
        "That isn't a picture that can be sent: use WebP, PNG, JPEG, GIF or AVIF.",
      );
    sendJson(res, 200, {
      id: sentPictureName(ref),
    } satisfies SentPictureUploadResponse);
  });

  route("sent-picture", "GET", async (req, res) => {
    const id = new URL(req.url ?? "/", "http://localhost").searchParams.get(
      "id",
    );
    const ref = id ? parseSentPictureName(id) : undefined;
    const file = ref ? sentPictureFile(ref) : undefined;
    const size = file ? await stat(file).catch(() => undefined) : undefined;
    if (!ref || !file || !size?.isFile()) {
      sendJson(res, 404, { error: "No such picture." });
      return;
    }
    res.writeHead(200, {
      "Content-Type": sentPictureType(ref),
      "Content-Length": size.size,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    await sendFile(res, file);
  });

  // Settings always reads the catalog as it is now, so a key just added shows;
  // only sends reuse the catalog for a minute.
  route("models/picture", "GET", async (_req, res) => {
    sendJson(res, 200, (await state(true)) satisfies PictureModelsResponse);
  });

  route("models/picture/select", "POST", async (req, res) => {
    const { ref } = PictureModelSelectPayloadSchema.parse(
      await readJsonBody(req),
    );
    if (ref !== null && ref !== MODEL_OFF) {
      const model = (await options(true)).find((option) => option.ref === ref);
      if (!model) {
        sendJson(res, 404, { error: `${ref} can't look at pictures.` });
        return;
      }
      if (!model.available) {
        sendJson(res, 409, {
          error: `${model.alias ?? model.name} through ${model.provider} needs its key first.`,
        });
        return;
      }
    }
    await deps.selection.update({ picture: ref ?? undefined });
    sendJson(res, 200, (await state()) satisfies PictureModelsResponse);
  });

  return { describe };
}
