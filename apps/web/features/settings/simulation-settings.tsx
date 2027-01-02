"use client";

import {
  SimulationSettingsSchema,
  type SimulationOverrides,
  type SimulationSettings as Settings,
  type SimulationSettingsResponse,
} from "@kazusa/client";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { useCharacters } from "@/hooks/use-characters";
import { useSimulationSettings } from "@/hooks/use-simulation-settings";
import { AddPicker } from "@/ui/combobox";
import { NumberField } from "@/ui/field";
import { Note } from "@/ui/note";
import { Callout, SaveBar, SettingsPage, SettingsSection } from "@/ui/settings";
import { SwitchRow } from "@/ui/switch";
import { toast } from "@/ui/toast";
import { useCharacterOptions } from "../characters/character-picker";
import { PickedPersonChip } from "../characters/person-chip";
import { Unavailable } from "./unavailable";

const NUMBERS = {
  slowAfterHours: { unit: "hours", min: 1, max: 720, step: 1 },
  slowTurnMinutes: { unit: "minutes", min: 10, max: 720, step: 5 },
  minActivityMinutes: { unit: "minutes", min: 1, max: 240, step: 1 },
} as const;
type NumberName = keyof typeof NUMBERS;

/** Shown when slowing down is turned on in a world that never does. */
const SLOW_AFTER_HOURS = 6;

type Draft = {
  readonly slow: boolean;
  readonly mainCharacters: readonly string[];
} & Record<NumberName, number | null>;

const draftOf = (settings: Settings): Draft => ({
  ...settings,
  slow: settings.slowAfterHours !== "never",
  slowAfterHours:
    settings.slowAfterHours === "never"
      ? SLOW_AFTER_HOURS
      : settings.slowAfterHours,
});

/** Who never slows down. */
function MainCharacters({
  ids,
  onChange,
}: {
  ids: readonly string[];
  onChange: (ids: readonly string[]) => void;
}) {
  const t = useTranslations("settingsPages.simulation.fields.mainCharacters");
  const labelId = useId();
  const { byId } = useCharacters();
  const { options } = useCharacterOptions({ exclude: ids, agentOnly: true });
  // Someone deleted since stays marked, unseen.
  const people = ids.flatMap((id) => byId.get(id) ?? []);
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span id={labelId} className="text-sm font-bold">
            {t("label")}
          </span>
          <p className="text-xs leading-normal text-ui-soft">
            {t("description")}
          </p>
        </div>
        <AddPicker
          label={t("add")}
          placeholder={t("add")}
          options={options}
          onAdd={(id) => onChange([...ids, id])}
          className="w-full max-w-none shrink-0 sm:w-56 [&_input]:h-10"
        />
      </div>
      {people.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {people.map((person) => (
            <li key={person.id} className="max-w-full">
              <PickedPersonChip
                person={person}
                removeLabel={t("remove", { name: person.name })}
                onRemove={() => onChange(ids.filter((id) => id !== person.id))}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SimulationForm({
  data,
  onSave,
}: {
  data: SimulationSettingsResponse;
  onSave: (overrides: SimulationOverrides) => Promise<boolean>;
}) {
  const t = useTranslations("settingsPages.simulation");
  const saved = draftOf(data.effective);
  const [edited, setEdited] = useState<Partial<Draft>>({});
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const draft: Draft = { ...saved, ...edited };
  const edit = (change: Partial<Draft>) => setEdited({ ...edited, ...change });

  const problemOf = (name: NumberName): string | undefined => {
    if (!draft.slow && name !== "minActivityMinutes") return undefined;
    const { min, max, unit } = NUMBERS[name];
    const value = draft[name];
    if (value === null) return t("validation.enterNumber");
    if (!Number.isInteger(value)) return t("validation.wholeNumber");
    if (value < min)
      return t("validation.atLeast", {
        min,
        unit: t(`units.${unit}`, { count: min }),
      });
    if (value > max)
      return t("validation.atMost", {
        max,
        unit: t(`units.${unit}`, { count: max }),
      });
    return undefined;
  };

  const discard = () => {
    setEdited({});
    setTried(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (saving || (Object.keys(NUMBERS) as NumberName[]).some(problemOf))
      return;
    const chosen = SimulationSettingsSchema.parse({
      slowAfterHours: draft.slow ? draft.slowAfterHours : "never",
      // Hidden while nobody slows down, so an edit there was never finished.
      slowTurnMinutes: draft.slow
        ? draft.slowTurnMinutes
        : saved.slowTurnMinutes,
      mainCharacters: draft.mainCharacters,
      minActivityMinutes: draft.minActivityMinutes,
    });
    setSaving(true);
    try {
      const overrides = Object.fromEntries(
        Object.entries(chosen).filter(
          ([name, value]) =>
            JSON.stringify(value) !==
            JSON.stringify(data.inherited[name as keyof Settings]),
        ),
      );
      if (!(await onSave(overrides))) return;
      discard();
      toast.success(t("savedToast"));
    } finally {
      setSaving(false);
    }
  };

  const number = (name: NumberName) => {
    const { unit, ...range } = NUMBERS[name];
    return (
      <NumberField
        horizontal
        label={t(`fields.${name}.label`)}
        description={t(`fields.${name}.description`)}
        unit={t(`units.${unit}`, { count: draft[name] ?? 0 })}
        {...range}
        value={draft[name]}
        error={tried ? problemOf(name) : undefined}
        onValueChange={(value) => {
          if (value !== draft[name]) edit({ [name]: value });
        }}
      />
    );
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-7"
    >
      <SettingsSection
        title={t("sections.minor.title")}
        description={t("sections.minor.description")}
      >
        <div className="flex flex-col gap-4">
          <SwitchRow
            label={t("fields.slow.label")}
            hint={t("fields.slow.hint")}
            checked={draft.slow}
            onCheckedChange={(slow) => edit({ slow })}
          />
          {draft.slow ? (
            <>
              {number("slowAfterHours")}
              {number("slowTurnMinutes")}
              <MainCharacters
                ids={draft.mainCharacters}
                onChange={(mainCharacters) => edit({ mainCharacters })}
              />
            </>
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title={t("sections.activities.title")}>
        {number("minActivityMinutes")}
      </SettingsSection>
      <SaveBar
        dirty={JSON.stringify(draft) !== JSON.stringify(saved)}
        saving={saving}
        discardLabel={t("reset")}
        onDiscard={discard}
      />
    </form>
  );
}

export function SimulationSettings() {
  const t = useTranslations("settingsPages.simulation");
  const { enabled, data, error, save } = useSimulationSettings();
  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {!enabled ? (
        <Unavailable requires={["simulation"]} title={t("unavailableTitle")} />
      ) : error ? (
        <Callout tone="danger" title={t("loadErrorTitle")}>
          {error.message}
        </Callout>
      ) : !data ? (
        <Note>{t("loading")}</Note>
      ) : (
        <SimulationForm data={data} onSave={save} />
      )}
    </SettingsPage>
  );
}
