"use client";

import { useMemo } from "react";
import { useTranslations } from "use-intl";
import {
  useDecisionModels,
  useEmbeddingModels,
  usePictureModels,
  useVoiceModels,
  useVoiceSettings,
} from "@/hooks/use-model-roles";
import { useModels } from "@/hooks/use-models";
import { andList } from "@/lib/format";
import { useSources } from "@/lib/source/provider";

/** What each model in force is for, in the page's order. */
export type Uses = readonly (readonly [use: string, ref: string | undefined])[];

/** `["characters", "decisions"]` by provider id, from the models in force. */
export function usesByProvider(uses: Uses): ReadonlyMap<string, string[]> {
  const byProvider = new Map<string, string[]>();
  for (const [use, ref] of uses) {
    const provider = ref?.slice(0, ref.indexOf("/"));
    if (!provider) continue;
    const known = byProvider.get(provider);
    if (known) known.push(use);
    else byProvider.set(provider, [use]);
  }
  return byProvider;
}

export interface RunsLineFormatter {
  readonly runs: (uses: string) => string;
  readonly notUsedYet: string;
  readonly list: (uses: readonly string[]) => string;
}

const DEFAULT_RUNS_LINE: RunsLineFormatter = {
  runs: (uses) => `Runs ${uses}`,
  notUsedYet: "Not used yet",
  list: (uses) => andList(uses, "en"),
};

/** "Runs characters, console and decisions". */
export function runsLine(
  uses: readonly string[] | undefined,
  format: RunsLineFormatter = DEFAULT_RUNS_LINE,
): string {
  return uses?.length ? format.runs(format.list(uses)) : format.notUsedYet;
}

export interface RemovalNoteFormatter {
  readonly removalRuns: (uses: string) => string;
  readonly removalRunsOwn: (uses: string) => string;
  readonly removalUnused: string;
  readonly removalUnusedOwn: string;
  readonly list: (uses: readonly string[]) => string;
}

const DEFAULT_REMOVAL_NOTE: RemovalNoteFormatter = {
  removalRuns: (uses) =>
    `It runs ${uses}, which will need another model. So will any character set to one of its models.`,
  removalRunsOwn: (uses) =>
    `It runs ${uses}, which will need another model. So will any character set to one of its models. Its address and model list are forgotten.`,
  removalUnused: "Any character set to one of its models will need another.",
  removalUnusedOwn:
    "Any character set to one of its models will need another. Its address and model list are forgotten.",
  list: (uses) => andList(uses, "en"),
};

/** What removing a provider does, naming what it runs. */
export function removalNote(
  uses: readonly string[] | undefined,
  own: boolean,
  format: RemovalNoteFormatter = DEFAULT_REMOVAL_NOTE,
): string {
  if (uses?.length) {
    const named = format.list(uses);
    return own ? format.removalRunsOwn(named) : format.removalRuns(named);
  }
  return own ? format.removalUnusedOwn : format.removalUnused;
}

export function useProviderUses(): ReadonlyMap<string, string[]> {
  const t = useTranslations("settingsPages.providers.uses");
  const consoleAgent = useSources().world?.console?.agent;
  const chat = useModels().data?.current;
  const console = useModels(consoleAgent).data?.current;
  const decision = useDecisionModels().data?.current;
  const memory = useEmbeddingModels().data?.current;
  const picture = usePictureModels().data?.current;
  const voice = useVoiceModels().data?.current;
  const translation = useVoiceSettings().data?.translationModel;
  return useMemo(
    () =>
      usesByProvider([
        [t("characters"), chat],
        [t("console"), consoleAgent ? console : undefined],
        [t("decisions"), decision],
        [t("memorySearch"), memory],
        [t("pictures"), picture],
        [t("voices"), voice],
        [t("translation"), translation || undefined],
      ]),
    [
      chat,
      console,
      consoleAgent,
      decision,
      memory,
      picture,
      t,
      translation,
      voice,
    ],
  );
}
