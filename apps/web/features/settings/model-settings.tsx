"use client";

import { MODEL_OFF, type EmbeddingModelOption } from "@kazusa/client";
import { FolderOpenIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "@/ui/toast";
import { useAccess } from "@/hooks/use-access";
import {
  useDecisionModels,
  useEmbeddingModels,
  usePictureModels,
} from "@/hooks/use-model-roles";
import { useModels } from "@/hooks/use-models";
import { useProviderLabel } from "@/hooks/use-providers";
import { useSources } from "@/lib/source/provider";
import { Button } from "@/ui/button";
import { AlertDialog, AlertPanel } from "@/ui/dialog";
import { Callout, SettingsPage, SettingsSection } from "@/ui/settings";
import { ModelPicker, RoleField, ThinkingPicker } from "./model-pickers";
import { MusicModelSettings } from "./music-settings";
import { ProviderSettings } from "./provider-settings";
import { Unavailable } from "./unavailable";
import { VoiceModelSettings } from "./voice-settings";

const count = new Intl.NumberFormat("en");

function ConfigFiles() {
  const { isLocal } = useAccess();
  if (!isLocal) return null;

  async function reveal() {
    const response = await fetch("/reveal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file: "config" }),
    }).catch(() => null);
    const result = (await response?.json().catch(() => null)) as {
      path?: string;
      error?: string;
    } | null;
    if (!result?.path) {
      toast.error("Couldn't open that file", { description: result?.error });
      return;
    }
    toast.success("Opened the folder", { description: result.path });
  }

  return (
    <SettingsSection
      title="OpenClaw settings file"
      description="Edit advanced Gateway and model options by hand."
      action={
        <Button
          tone="soft"
          size="sm"
          icon={<FolderOpenIcon aria-hidden />}
          onClick={() => reveal()}
        >
          Show file
        </Button>
      }
    />
  );
}

function SystemAgentModel({ agentId }: { agentId: string }) {
  const { data, select } = useModels(agentId);
  return (
    <SettingsSection
      title="System console"
      action={
        data?.overrides?.model ? (
          <Button tone="link" size="sm" onClick={() => void select(null)}>
            Use console default
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-bold text-ui-ink">Model</span>
          <ModelPicker
            agentId={agentId}
            label="Console model"
            className="max-w-md"
            ownDefault="Console default"
          />
        </div>
        <ThinkingPicker
          agentId={agentId}
          label="Console reasoning"
          className="max-w-md"
        />
      </div>
    </SettingsSection>
  );
}

function DecisionSettings() {
  const { data, error, select } = useDecisionModels();
  const providerLabel = useProviderLabel();
  const options = data?.options ?? [];
  const current = options.find((option) => option.ref === data?.current);
  const missing =
    current && !current.available
      ? `Add a ${providerLabel(current.provider)} key under Providers to use this.`
      : undefined;

  return (
    <RoleField
      title="Decision model"
      description="Quick judge that decides whether a character should reply. Without one, characters react to everything (slower and higher token cost)."
      options={options}
      current={data?.current}
      loading={!data}
      error={error}
      onSelect={(ref) => void select(ref)}
      none={{ label: "None", hint: "Characters react to everything" }}
      note={
        missing ? <p className="text-xs text-ui-danger">{missing}</p> : null
      }
    />
  );
}

function MemorySearchSettings() {
  const { data, error, select } = useEmbeddingModels();
  const providerLabel = useProviderLabel();
  const [pending, setPending] = useState<EmbeddingModelOption>();
  const options = data?.options ?? [];
  const current = options.find((option) => option.ref === data?.current);

  const choose = (ref: string) => {
    if (ref === MODEL_OFF) return void select(ref);
    const next = options.find((option) => option.ref === ref);
    if (!next) return;
    if (current && next.vectors !== current.vectors) setPending(next);
    else void select(next.ref);
  };

  const progress = data?.progress;
  const status = !current
    ? undefined
    : !current.available
      ? `Add a ${providerLabel(current.provider)} key under Providers to use this.`
      : progress && progress.embedded < progress.total
        ? `Indexing ${count.format(progress.embedded)} of ${count.format(progress.total)} passages.`
        : undefined;

  return (
    <>
      <RoleField
        title="Memory search model"
        description="Finds memories by meaning instead of exact keywords alone."
        options={options}
        current={data?.current}
        loading={!data}
        error={error}
        onSelect={choose}
        none={{ label: "None", hint: "Memories are found by keywords" }}
        note={status ? <p className="text-xs text-ui-soft">{status}</p> : null}
      />

      <AlertDialog
        open={pending !== undefined}
        onOpenChange={(open) => {
          if (!open) setPending(undefined);
        }}
      >
        <AlertPanel
          title={pending ? `Switch to ${pending.name}?` : "Switch model?"}
          description="Memories are indexed again in the background. Until that finishes, characters recall by keywords. Switching back is instant."
          agentConfirm={
            pending
              ? `Switches memory search to ${pending.name} and re-indexes passages`
              : "Switches memory search model"
          }
          onConfirm={() => {
            if (pending) void select(pending.ref);
            setPending(undefined);
          }}
        />
      </AlertDialog>
    </>
  );
}

function PictureSettings() {
  const { data, error, select } = usePictureModels();
  const providerLabel = useProviderLabel();
  const options = data?.options ?? [];
  const current = options.find((option) => option.ref === data?.current);
  const note = !data
    ? undefined
    : !data.current && data.configured
      ? "None picked, so nobody can send a picture."
      : !data.current
        ? "No model here can look at pictures, so none can be sent. Add a key for a provider whose models do."
        : current && !current.available
          ? `Add a ${providerLabel(current.provider)} key under Providers to use this.`
          : undefined;

  return (
    <RoleField
      title="Picture model"
      description="Describes each picture you send. Characters only ever read its description."
      options={options}
      current={data?.current}
      loading={!data}
      error={error}
      onSelect={(ref) => void select(ref)}
      none={{ label: "None", hint: "Nobody can send pictures" }}
      note={note ? <p className="text-xs text-ui-soft">{note}</p> : null}
    />
  );
}

export function ModelSettings() {
  const { enabled, data, error } = useModels();
  const { world } = useSources();
  const console = world?.console?.agent;
  const current = data?.models.find((model) => model.ref === data.current);

  return (
    <SettingsPage
      title="Models"
      description="Models for your characters and provider API keys."
    >
      {!enabled ? (
        <>
          <Unavailable
            requires={["models"]}
            title="Model settings need a live Gateway"
          />
          <ConfigFiles />
        </>
      ) : (
        <>
          <SettingsSection
            title="Chat model"
            description="Powers character speech, actions, and thoughts. You can override this per character in their details."
          >
            {error && !data ? (
              <Callout tone="danger">{error.message}</Callout>
            ) : null}
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-bold text-ui-ink">Model</span>
                <ModelPicker label="Chat model" className="max-w-md" />
              </div>
              {current && current.thinkingLevels.length >= 2 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-bold text-ui-ink">
                    Reasoning
                  </span>
                  <ThinkingPicker label="Reasoning" className="max-w-md" />
                </div>
              ) : null}
            </div>
          </SettingsSection>

          {console ? <SystemAgentModel agentId={console} /> : null}

          <SettingsSection
            title="Background models"
            description="Optional helper models that reduce unnecessary replies, improve memory recall and let you send pictures."
          >
            <div className="flex flex-col gap-5">
              <DecisionSettings />
              <MemorySearchSettings />
              <PictureSettings />
            </div>
          </SettingsSection>

          <VoiceModelSettings />

          <MusicModelSettings />

          <ProviderSettings />

          <ConfigFiles />
        </>
      )}
    </SettingsPage>
  );
}
