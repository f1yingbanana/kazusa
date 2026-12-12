"use client";

import { useCallback } from "react";
import useSWR from "swr";
import { toast } from "@/ui/toast";
import type {
  DecisionModelsResponse,
  EmbeddingModelsResponse,
  PictureModelsResponse,
} from "@kazusa/client";
import {
  DECISION_MODELS_KEY,
  EMBEDDING_MODELS_KEY,
  PICTURE_MODELS_KEY,
  fetchDecisionModels,
  fetchEmbeddingModels,
  fetchPictureModels,
  selectDecisionModel,
  selectEmbeddingModel,
  selectPictureModel,
} from "@/lib/source/models/http";
import { useAccess } from "@/hooks/use-access";
import { useSources } from "@/lib/source/provider";

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Matches any role's cached read, so a new key can refresh them all. */
export function isRoleModelsKey(key: unknown): boolean {
  return (
    Array.isArray(key) &&
    (key[0] === DECISION_MODELS_KEY ||
      key[0] === EMBEDDING_MODELS_KEY ||
      key[0] === PICTURE_MODELS_KEY)
  );
}

/**
 * One model role besides chat: its choices and the one in force. A pick waits
 * for the Gateway (it may refuse one without a key), then shows its answer.
 */
function useRole<T extends { readonly current?: string }>(
  key: string,
  fetcher: () => Promise<T>,
  selecter: (ref: string | null) => Promise<T>,
  failure: string,
) {
  const { resolved } = useSources();
  const { canManage } = useAccess();
  const enabled = canManage && resolved.models === "live";
  const resource = useSWR<T, Error>(
    enabled ? ([key] as const) : null,
    () => fetcher(),
    { revalidateOnFocus: false },
  );
  const { mutate } = resource;

  const select = useCallback(
    async (ref: string | null): Promise<boolean> => {
      if (!canManage) return false;
      try {
        await mutate(selecter(ref), { revalidate: false });
        return true;
      } catch (error) {
        toast.error(failure, { description: describe(error) });
        return false;
      }
    },
    [canManage, failure, mutate, selecter],
  );

  return {
    enabled,
    data: resource.data,
    error: resource.error,
    select,
    refresh: () => mutate(),
  };
}

/** The decision model: which judge decides what reaches a character. */
export function useDecisionModels() {
  return useRole<DecisionModelsResponse>(
    DECISION_MODELS_KEY,
    fetchDecisionModels,
    selectDecisionModel,
    "Couldn't change the decision model",
  );
}

/** The memory search model, and how much of the wikis it has covered. */
export function useEmbeddingModels() {
  return useRole<EmbeddingModelsResponse>(
    EMBEDDING_MODELS_KEY,
    fetchEmbeddingModels,
    selectEmbeddingModel,
    "Couldn't change the memory search model",
  );
}

/** The picture model: who describes the pictures people send. */
export function usePictureModels() {
  return useRole<PictureModelsResponse>(
    PICTURE_MODELS_KEY,
    fetchPictureModels,
    selectPictureModel,
    "Couldn't change the picture model",
  );
}
