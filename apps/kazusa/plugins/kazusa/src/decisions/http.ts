import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import {
  DecisionModelSelectPayloadSchema,
  MODEL_OFF,
  type DecisionModelsResponse,
} from "@kazusa/client";
import {
  createRouteRegistrar,
  readJsonBody,
  sendJson,
} from "../http/helpers.ts";
import type { ModelsConfig } from "../models/config.ts";
import type { ModelSelectionStore } from "../models/selection.ts";
import { resetDecisionHealth } from "./direct.ts";
import { decisionFailures } from "./failures.ts";
import {
  decisionRoutes,
  jevRoute,
  ollamaRoute,
  routeRef,
  routesWithPick,
  type JevRoute,
} from "./jev.ts";
import { OLLAMA } from "./ollama.ts";

/**
 * The decision model, picked like the chat model: the same Jev under each
 * provider whose key can run it, or one on a player's own provider or Ollama,
 * in Kazusa's selection; unpicked, or once its key is gone, the first of
 * `models.decision` with a key (`jevRoute`). `MODEL_OFF` picks none: nobody is
 * asked, and characters react to all. A pick takes effect on the next decision,
 * with nothing written to `openclaw.json`.
 */
export function registerDecisionModelsHttp(
  api: OpenClawPluginApi,
  deps: {
    readonly selection: ModelSelectionStore;
    readonly keyConfigured: (provider: string) => boolean;
    readonly config: ModelsConfig;
    /** Where Ollama runs. */
    readonly ollamaRoot: () => string;
    /** The decision models it has there. */
    readonly ollamaModels: (root: string) => Promise<readonly string[]>;
  },
): void {
  const route = createRouteRegistrar(api);

  const ollamaRoutes = async (): Promise<JevRoute[]> => {
    if (!deps.keyConfigured(OLLAMA)) return [];
    const root = deps.ollamaRoot();
    return (await deps.ollamaModels(root)).map((model) =>
      ollamaRoute(model, root),
    );
  };

  /** Picks a model or none; what the last one did doesn't count against it. */
  const pick = async (decision: string): Promise<DecisionModelsResponse> => {
    await deps.selection.update({ decision });
    resetDecisionHealth();
    decisionFailures().clear();
    return state();
  };

  const state = async (): Promise<DecisionModelsResponse> => {
    const [{ decision }, onOllama] = await Promise.all([
      deps.selection.read(),
      ollamaRoutes(),
    ]);
    const routes = routesWithPick(decision, deps.ollamaRoot());
    const current =
      decision === MODEL_OFF
        ? undefined
        : jevRoute(decision, deps.keyConfigured, deps.config, routes);
    const known = new Set(routes.map(routeRef));
    return {
      ...(current ? { current: routeRef(current) } : {}),
      options: [
        ...routes,
        ...onOllama.filter((option) => !known.has(routeRef(option))),
      ].map((option) => {
        const available = deps.keyConfigured(option.provider);
        return {
          ref: routeRef(option),
          provider: option.provider,
          name: option.name,
          available,
          ...(available ? {} : { unavailableReason: "missing-auth" as const }),
        };
      }),
    };
  };

  route("models/decision", "GET", async (_req, res) => {
    sendJson(res, 200, (await state()) satisfies DecisionModelsResponse);
  });

  route("models/decision/select", "POST", async (req, res) => {
    const { ref } = DecisionModelSelectPayloadSchema.parse(
      await readJsonBody(req),
    );
    if (ref === MODEL_OFF) {
      sendJson(
        res,
        200,
        (await pick(MODEL_OFF)) satisfies DecisionModelsResponse,
      );
      return;
    }
    const option = [...decisionRoutes(), ...(await ollamaRoutes())].find(
      (candidate) => routeRef(candidate) === ref,
    );
    if (!option) {
      sendJson(res, 404, { error: `${ref} isn't a decision model.` });
      return;
    }
    if (!deps.keyConfigured(option.provider)) {
      sendJson(res, 409, {
        error: `${option.name} through ${option.provider} needs its key first.`,
      });
      return;
    }
    sendJson(res, 200, (await pick(ref)) satisfies DecisionModelsResponse);
  });
}
