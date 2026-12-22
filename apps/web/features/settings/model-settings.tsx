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
import {
  Callout,
  SettingsGroup,
  SettingsPage,
  SettingsSection,
} from "@/ui/settings";
import {
  ModelPicker,
  ModelRow,
  RoleRow,
  ThinkingPicker,
} from "./model-pickers";
import { ProviderSettings, useProviderRows } from "./provider-settings";
import { Unavailable } from "./unavailable";
import { VoiceModelRows } from "./voice-settings";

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

function ConsoleRow({ agentId }: { agentId: string }) {
  return (
    <ModelRow
      title="控制台"
      description="Answers you in the console and builds the world. It needs a model that is good with tools."
    >
      <ModelPicker
        agentId={agentId}
        label="控制台模型"
        ownDefault="Console default"
      />
      <ThinkingPicker agentId={agentId} label="控制台推理" />
    </ModelRow>
  );
}

function DecisionRow() {
  const { data, error, select } = useDecisionModels();
  const providerLabel = useProviderLabel();
  const options = data?.options ?? [];
  const current = options.find((option) => option.ref === data?.current);
  const missing =
    current && !current.available
      ? `Add a key for ${providerLabel(current.provider)} under Providers to use this.`
      : undefined;

  return (
    <RoleRow
      title="决策"
      model="Decision model"
      description="Judges whether something is worth a character's attention, so they don't react to everything."
      options={options}
      current={data?.current}
      loading={!data}
      error={error}
      onSelect={(ref) => void select(ref)}
      none={{
        label: "无",
        hint: "Characters react to everything, which costs more",
      }}
      note={
        missing ? <p className="text-xs text-ui-danger">{missing}</p> : null
      }
    />
  );
}

function MemorySearchRow() {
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
      ? `Add a key for ${providerLabel(current.provider)} under Providers to use this.`
      : progress && progress.embedded < progress.total
        ? `Indexing ${count.format(progress.embedded)} of ${count.format(progress.total)} passages.`
        : undefined;

  return (
    <>
      <RoleRow
        title="记忆搜索"
        model="Memory search model"
        description="Finds memories by what they mean, not only by their words."
        options={options}
        current={data?.current}
        loading={!data}
        error={error}
        onSelect={choose}
        none={{ label: "无", hint: "Memories are found by keywords" }}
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

function PictureRow() {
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
          ? `Add a key for ${providerLabel(current.provider)} under Providers to use this.`
          : undefined;

  return (
    <RoleRow
      title="图片"
      model="Picture model"
      description="Describes each picture you send. Characters read the description."
      options={options}
      current={data?.current}
      loading={!data}
      error={error}
      onSelect={(ref) => void select(ref)}
      none={{ label: "无", hint: "Nobody can send pictures" }}
      note={note ? <p className="text-xs text-ui-soft">{note}</p> : null}
    />
  );
}

export function ModelSettings() {
  const { enabled, data, error } = useModels();
  const { world } = useSources();
  const console = world?.console?.agent;
  // With no provider there is nothing to pick, so only the way to add one shows.
  const { phase } = useProviderRows();

  return (
    <SettingsPage title="模型">
      {!enabled ? (
        <>
          <Unavailable requires={["models"]} title="模型设置需要连接网关" />
          <ConfigFiles />
        </>
      ) : (
        <>
          <ProviderSettings />

          {phase === "ready" ? (
            <>
              <SettingsSection title="主要模型">
                {error && !data ? (
                  <Callout tone="danger">{error.message}</Callout>
                ) : null}
                <SettingsGroup>
                  <ModelRow
                    title="角色"
                    description="Runs what characters say, do and think. A character can have a model of their own."
                  >
                    <ModelPicker label="聊天模型" />
                    <ThinkingPicker label="推理" />
                  </ModelRow>
                  {console ? <ConsoleRow agentId={console} /> : null}
                </SettingsGroup>
              </SettingsSection>

              <SettingsSection
                title="辅助模型"
                description="Each is optional and does one small job."
              >
                <SettingsGroup>
                  <DecisionRow />
                  <MemorySearchRow />
                  <PictureRow />
                  <VoiceModelRows />
                </SettingsGroup>
              </SettingsSection>
            </>
          ) : null}

          {phase === "loading" ? null : <ConfigFiles />}
        </>
      )}
    </SettingsPage>
  );
}
