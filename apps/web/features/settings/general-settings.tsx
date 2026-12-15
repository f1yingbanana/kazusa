"use client";

import type {
  CharacterSummary,
  GeneralSettings as General,
  GeneralSettingsSavePayload,
} from "@kazusa/client";
import { EyeIcon, TerminalIcon, UsersIcon, XIcon } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAccess } from "@/hooks/use-access";
import { useCast } from "@/hooks/use-characters";
import { useGeneral } from "@/hooks/use-general";
import { usePageName } from "@/hooks/use-wiki";
import { firstName } from "@/lib/format";
import { useSources } from "@/lib/source/provider";
import { Button, IconButton } from "@/ui/button";
import { AddPicker, type PickOption } from "@/ui/combobox";
import { Dialog, DialogClose, DialogPanel } from "@/ui/dialog";
import { TextareaField, TextField } from "@/ui/field";
import { Note } from "@/ui/note";
import {
  Callout,
  SaveBar,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/ui/settings";
import { toast } from "@/ui/toast";
import { CharacterAvatar } from "../characters/character-avatar";
import {
  CharacterChooser,
  NOBODY,
  NobodyMark,
  type Nobody,
} from "../characters/character-chooser";
import { Unavailable } from "./unavailable";

const LABEL = "text-sm font-bold text-ui-ink";
/** A group in the Starts active picker; no character id has a colon. */
const GROUP = "group:";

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
    "defaultGroups",
    "defaultCharacters",
  ] as const)
    if (JSON.stringify(saved[key]) !== JSON.stringify(draft[key]))
      change[key] = draft[key];
  return change;
}

/** The groups a new game can start with: two or more of the cast in each. */
export function castGroups(
  cast: readonly Pick<CharacterSummary, "id" | "groups">[],
): Map<string, string[]> {
  const members = new Map<string, string[]>();
  for (const one of cast)
    for (const ref of one.groups ?? [])
      members.set(ref, [...(members.get(ref) ?? []), one.id]);
  return new Map([...members].filter(([, ids]) => ids.length > 1));
}

/**
 * A manifest's starting group as a group's page id: templates may name it
 * (`"Prefect Team"`) as setup accepts. Unknown ones stay as written.
 */
export function groupRef(
  entry: string,
  groups: ReadonlyMap<string, readonly string[]>,
  nameOf: (ref: string) => string,
): string {
  if (groups.has(entry)) return entry;
  const wanted = entry.trim().toLowerCase();
  return (
    [...groups.keys()].find((ref) => nameOf(ref).toLowerCase() === wanted) ??
    entry
  );
}

/** Everyone a new game starts active: its groups' members and the others. */
export function startingCast(
  draft: Pick<General, "defaultGroups" | "defaultCharacters">,
  groups: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  return new Set([
    ...draft.defaultGroups.flatMap((ref) => groups.get(ref) ?? []),
    ...draft.defaultCharacters,
  ]);
}

const CONSOLE: Nobody = {
  group: "Console",
  label: "Nobody",
  sub: "A plain console",
  summary: "A console with no character's face or memories.",
  icon: <TerminalIcon />,
};

const OBSERVER: Nobody = {
  group: "Watch",
  label: "Observer",
  sub: "Watch without playing anyone",
  summary: "See everything, everywhere, and talk to nobody but the console.",
  icon: <EyeIcon />,
};

/**
 * A choice of one of the cast, or nobody, shown as who it is now; Change opens
 * the chooser Play as uses.
 */
function ChoiceRow({
  title,
  description,
  nobody,
  value,
  detail,
  you,
  blocked,
  outcome,
  disabled,
  onChoose,
}: {
  title: string;
  description: string;
  nobody: Nobody;
  value: string | null;
  detail: (chosen: CharacterSummary | undefined) => string;
  /** Who the person plays now, marked You. */
  you: string | undefined;
  /** Whether they can't be chosen here; `outcome` says why. */
  blocked: (chosen: CharacterSummary | undefined) => boolean;
  outcome: (chosen: CharacterSummary | undefined) => string;
  disabled: boolean;
  onChoose: (id: string | null) => void;
}) {
  const cast = useCast();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(NOBODY);
  const chosen = cast.find((one) => one.id === value);
  const next = cast.find((one) => one.id === picked);
  const refused = blocked(next);

  return (
    <>
      <SettingsGroup>
        <SettingsRow
          icon={
            chosen ? (
              <CharacterAvatar
                id={chosen.id}
                name={chosen.name}
                avatarUrl={chosen.avatarUrl}
                kind={chosen.kind}
                size="sm"
                decorative
              />
            ) : (
              <NobodyMark icon={nobody.icon} />
            )
          }
          title={chosen ? chosen.name : nobody.label}
          detail={detail(chosen)}
          action={
            <Button
              size="sm"
              disabled={disabled}
              aria-label={`Change ${title.toLowerCase()}`}
              onClick={() => {
                setPicked(chosen?.id ?? NOBODY);
                setOpen(true);
              }}
            >
              Change
            </Button>
          }
        />
      </SettingsGroup>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? (
          <DialogPanel
            title={title}
            description={description}
            size="lg"
            full
            className="sm:h-[min(34rem,90dvh)]"
            footer={
              <>
                <DialogClose render={<Button tone="ghost" />}>
                  Cancel
                </DialogClose>
                <Button
                  tone="primary"
                  disabled={refused}
                  onClick={() => {
                    onChoose(picked === NOBODY ? null : picked);
                    setOpen(false);
                  }}
                >
                  Choose
                </Button>
              </>
            }
          >
            <CharacterChooser
              label={title}
              group="Characters"
              nobody={nobody}
              cast={cast}
              value={picked}
              onValueChange={setPicked}
              you={you}
              outcome={outcome}
            />
          </DialogPanel>
        ) : null}
      </Dialog>
    </>
  );
}

function Starting({
  draft,
  disabled,
  set,
}: {
  draft: General;
  disabled: boolean;
  set: (next: Partial<General>) => void;
}) {
  const cast = useCast();
  const nameOf = usePageName();
  const groups = castGroups(cast);
  const byId = new Map(cast.map((one) => [one.id, one]));
  const active = startingCast(draft, groups);
  const options: PickOption[] = [
    ...[...groups]
      .filter(([ref]) => !draft.defaultGroups.includes(ref))
      .map(([ref, ids]) => ({
        value: `${GROUP}${ref}`,
        label: nameOf(ref),
        hint: `Group of ${ids.length}`,
        media: <NobodyMark icon={<UsersIcon />} />,
      })),
    ...cast
      .filter((one) => !draft.defaultCharacters.includes(one.id))
      .map((one) => ({
        value: one.id,
        label: one.name,
        keywords: one.aliases,
        media: (
          <CharacterAvatar
            id={one.id}
            name={one.name}
            avatarUrl={one.avatarUrl}
            kind={one.kind}
            size="xs"
            decorative
          />
        ),
      })),
  ].toSorted((a, b) => a.label.localeCompare(b.label));
  const item = (
    key: string,
    media: ReactNode,
    label: string,
    hint: string | undefined,
    remove: () => void,
  ) => (
    <li
      key={key}
      className="flex items-center gap-2.5 rounded-[0.875rem] bg-ui-ground py-1 ps-3 pe-1"
    >
      {media}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-bold">{label}</span>
        {hint ? (
          <span className="truncate text-xs text-ui-soft">{hint}</span>
        ) : null}
      </span>
      <IconButton
        label={`Take out ${label}`}
        size="sm"
        disabled={disabled}
        onClick={remove}
      >
        <XIcon aria-hidden />
      </IconButton>
    </li>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <span className={LABEL}>Starts active</span>
      <p className="text-sm text-ui-soft">
        {active.size === 1 ? "1 character" : `${active.size} characters`} start
        active. The rest stay inactive until you make them active.
      </p>
      {draft.defaultGroups.length || draft.defaultCharacters.length ? (
        <ul className="flex flex-col gap-1.5">
          {draft.defaultGroups.map((ref) =>
            item(
              `${GROUP}${ref}`,
              <NobodyMark icon={<UsersIcon />} />,
              nameOf(ref),
              groups.has(ref)
                ? `Group of ${groups.get(ref)!.length}`
                : "Nobody in the cast is in it",
              () =>
                set({
                  defaultGroups: draft.defaultGroups.filter(
                    (one) => one !== ref,
                  ),
                }),
            ),
          )}
          {draft.defaultCharacters.map((id) => {
            const one = byId.get(id);
            return item(
              id,
              <CharacterAvatar
                id={id}
                name={one?.name ?? id}
                avatarUrl={one?.avatarUrl}
                kind={one?.kind}
                size="sm"
                decorative
              />,
              one?.name ?? id,
              undefined,
              () =>
                set({
                  defaultCharacters: draft.defaultCharacters.filter(
                    (other) => other !== id,
                  ),
                }),
            );
          })}
        </ul>
      ) : null}
      <AddPicker
        label="Add a group or someone who starts active"
        placeholder="Add a group or someone"
        options={options}
        onAdd={(value) =>
          value.startsWith(GROUP)
            ? set({
                defaultGroups: [
                  ...draft.defaultGroups,
                  value.slice(GROUP.length),
                ],
              })
            : set({ defaultCharacters: [...draft.defaultCharacters, value] })
        }
      />
    </div>
  );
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
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const change = generalChanges(saved, draft);
  const dirty = Object.keys(change).length > 0;
  const playing = watching ? undefined : player.id;
  const set = (next: Partial<General>) => setDraft({ ...draft, ...next });
  const cast = useCast();
  const nameOf = (one: CharacterSummary) => firstName(one.name);
  const face = cast.find((one) => one.id === saved.systemAgent);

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

      <SettingsSection
        title="System agent"
        description="You talk with the system agent in the console, outside the world. It makes the changes you ask for, even while time is paused."
      >
        <ChoiceRow
          title="System agent"
          description="Who answers you in the console."
          nobody={CONSOLE}
          value={draft.systemAgent}
          disabled={!canManage}
          detail={(chosen) =>
            chosen
              ? `Answers as ${nameOf(chosen)}, who also lives in the world and remembers your talks.`
              : "Remembers only your talks with it."
          }
          you={playing}
          blocked={(chosen) =>
            chosen !== undefined &&
            (chosen.id === playing || chosen.id === draft.defaultUserCharacter)
          }
          outcome={(chosen) => {
            if (chosen && chosen.id === playing)
              return `You play ${nameOf(chosen)}. Play someone else first.`;
            if (chosen && chosen.id === draft.defaultUserCharacter)
              return `New games play ${nameOf(chosen)}. Change that below first.`;
            const unknown = "Nobody in the world knows of your talks with it.";
            if ((chosen?.id ?? null) === saved.systemAgent)
              return chosen
                ? `${nameOf(chosen)} answers you with their own memories and remembers your talks in the world.`
                : unknown;
            const from = face ? ` from ${nameOf(face)}` : "";
            return [
              chosen
                ? `${nameOf(chosen)} takes over the console${from}. They answer you with their own memories and remember your talks in the world.`
                : `A plain console takes over${from}. ${unknown}`,
              face
                ? `Your console chat with ${nameOf(face)} stays with ${nameOf(face)}, read-only.`
                : "Your chat with the plain console stays with it, read-only.",
            ].join(" ");
          }}
          onChoose={(systemAgent) => set({ systemAgent })}
        />
      </SettingsSection>

      <SettingsSection
        title="New games"
        description="How the world starts in a new game. The game you're in stays as it is."
      >
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>Play as</span>
          <ChoiceRow
            title="Play as"
            description="Who you are when a new game starts."
            nobody={OBSERVER}
            value={draft.defaultUserCharacter}
            disabled={!canManage}
            detail={(chosen) =>
              chosen ? `You start as ${nameOf(chosen)}.` : "You start watching."
            }
            you={playing}
            blocked={(chosen) =>
              chosen !== undefined && chosen.id === draft.systemAgent
            }
            outcome={(chosen) =>
              chosen && chosen.id === draft.systemAgent
                ? `${nameOf(chosen)} is the system agent. Pick someone else for that above first.`
                : chosen
                  ? `New games start with you as ${nameOf(chosen)}.`
                  : "New games start with you watching."
            }
            onChoose={(defaultUserCharacter) => set({ defaultUserCharacter })}
          />
        </div>
        <Starting draft={draft} disabled={!canManage} set={set} />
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
  const cast = useCast();
  const nameOf = usePageName();
  const groups = castGroups(cast);
  // Templates may name a group; the form works in page ids.
  const saved = data && {
    ...data,
    defaultGroups: [
      ...new Set(
        data.defaultGroups.map((one) => groupRef(one, groups, nameOf)),
      ),
    ],
  };
  return (
    <SettingsPage
      title="General"
      description="What this world is called, who answers in its console, and how a new game starts."
    >
      {!enabled ? (
        <Unavailable
          requires={["general"]}
          title="General settings need a live Gateway"
        />
      ) : saved ? (
        <GeneralForm key={JSON.stringify(saved)} saved={saved} onSave={save} />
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
