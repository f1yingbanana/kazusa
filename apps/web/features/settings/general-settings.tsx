"use client";

import type {
  GeneralSettings as General,
  GeneralSettingsSavePayload,
} from "@kazusa/client";
import { XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAccess } from "@/hooks/use-access";
import { useGeneral } from "@/hooks/use-general";
import { useSources } from "@/lib/source/provider";
import { IconButton } from "@/ui/button";
import { AddPicker, OnePicker, type PickOption } from "@/ui/combobox";
import { TextareaField, TextField } from "@/ui/field";
import { Note } from "@/ui/note";
import { Callout, SaveBar, SettingsPage, SettingsSection } from "@/ui/settings";
import { toast } from "@/ui/toast";
import { useCharacterOptions } from "../characters/character-picker";
import { Unavailable } from "./unavailable";

const LABEL = "text-sm font-bold text-ui-ink";

/** What `draft` changes of `saved`, under the payload's names. */
export function generalChanges(
  saved: General,
  draft: General,
): GeneralSettingsSavePayload {
  const change: Record<string, unknown> = {};
  for (const key of [
    "displayName",
    "description",
    "systemAgent",
    "defaultUserCharacter",
    "defaultCharacters",
  ] as const)
    if (JSON.stringify(saved[key]) !== JSON.stringify(draft[key]))
      change[key] = draft[key];
  return change;
}

/**
 * Who each picker offers. The system agent is never who is played, now or at
 * the start of a new game, and the other way round.
 */
export function generalOptions(
  options: readonly PickOption[],
  draft: Pick<
    General,
    "systemAgent" | "defaultUserCharacter" | "defaultCharacters"
  >,
  playing: string | undefined,
): {
  readonly systemAgent: PickOption[];
  readonly playAs: PickOption[];
  readonly startActive: PickOption[];
} {
  return {
    systemAgent: options.filter(
      ({ value }) => value !== playing && value !== draft.defaultUserCharacter,
    ),
    playAs: options.filter(({ value }) => value !== draft.systemAgent),
    startActive: options.filter(
      ({ value }) => !draft.defaultCharacters.includes(value),
    ),
  };
}

function GeneralForm({
  saved,
  onSave,
}: {
  saved: General;
  onSave: (change: GeneralSettingsSavePayload) => Promise<void>;
}) {
  const { canManage } = useAccess();
  const { player, watching } = useSources();
  const { options, mediaOf } = useCharacterOptions({ agentOnly: true });
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const change = generalChanges(saved, draft);
  const dirty = Object.keys(change).length > 0;
  const offered = generalOptions(
    options,
    draft,
    watching ? undefined : player.id,
  );
  const nameOf = (id: string) =>
    options.find((option) => option.value === id)?.label ?? id;
  const set = (next: Partial<General>) => setDraft({ ...draft, ...next });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !dirty || saving) return;
    setSaving(true);
    try {
      await onSave(change);
      toast.success("Saved");
    } catch (caught) {
      toast.error("Couldn't save", {
        description: caught instanceof Error ? caught.message : String(caught),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-7"
    >
      <SettingsSection
        title="World"
        action={
          saved.version ? (
            <span className="text-xs font-bold text-ui-soft">
              Version {saved.version}
            </span>
          ) : undefined
        }
      >
        <TextField
          label="Name"
          value={draft.displayName}
          disabled={!canManage}
          onValueChange={(displayName) => set({ displayName })}
        />
        <TextareaField
          label="Description"
          rows={3}
          value={draft.description}
          disabled={!canManage}
          onValueChange={(description) => set({ description })}
        />
      </SettingsSection>

      <SettingsSection title="System agent">
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>Appears as</span>
          <OnePicker
            label="Appears as"
            placeholder="Nobody"
            options={offered.systemAgent}
            value={draft.systemAgent ?? undefined}
            onChange={(id) => set({ systemAgent: id ?? null })}
          />
        </div>
      </SettingsSection>

      <SettingsSection title="New games">
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>Play as</span>
          <OnePicker
            label="Play as"
            placeholder="Nobody"
            options={offered.playAs}
            value={draft.defaultUserCharacter ?? undefined}
            onChange={(id) => set({ defaultUserCharacter: id ?? null })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>Starts active</span>
          {draft.defaultCharacters.length ? (
            <ul className="flex flex-col gap-1.5">
              {draft.defaultCharacters.map((id) => (
                <li
                  key={id}
                  className="flex items-center gap-2.5 rounded-[0.875rem] bg-ui-ground py-1 ps-3 pe-1"
                >
                  {mediaOf(id)}
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">
                    {nameOf(id)}
                  </span>
                  <IconButton
                    label={`Take out ${nameOf(id)}`}
                    size="sm"
                    disabled={!canManage}
                    onClick={() =>
                      set({
                        defaultCharacters: draft.defaultCharacters.filter(
                          (one) => one !== id,
                        ),
                      })
                    }
                  >
                    <XIcon aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
          <AddPicker
            label="Add someone who starts active"
            placeholder="Add someone"
            options={offered.startActive}
            onAdd={(id) =>
              set({ defaultCharacters: [...draft.defaultCharacters, id] })
            }
          />
        </div>
      </SettingsSection>

      <SaveBar
        dirty={dirty}
        saving={saving}
        onDiscard={() => setDraft(saved)}
      />
    </form>
  );
}

export function GeneralSettings() {
  const { enabled, data, error, save } = useGeneral();
  return (
    <SettingsPage title="General">
      {!enabled ? (
        <Unavailable
          requires={["general"]}
          title="General settings need a live Gateway"
        />
      ) : data ? (
        <GeneralForm key={JSON.stringify(data)} saved={data} onSave={save} />
      ) : error ? (
        <Callout tone="danger" title="Couldn't load these settings">
          {error.message}
        </Callout>
      ) : (
        <Note>Loading…</Note>
      )}
    </SettingsPage>
  );
}
