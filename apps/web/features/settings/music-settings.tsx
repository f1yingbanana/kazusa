"use client";

import {
  MUSIC_MAX_BYTES,
  MUSIC_WHEN_MAX,
  type MusicKind,
  type MusicSet,
} from "@kazusa/client";
import { ArrowRightIcon, PlusIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useState } from "react";
import { useDecisionModels } from "@/hooks/use-model-roles";
import { useMusicLibrary } from "@/hooks/use-music-library";
import { usePreview } from "@/hooks/use-preview";
import { useProviderLabel } from "@/hooks/use-providers";
import { formatBytes } from "@/lib/format";
import { loadTrack } from "@/lib/music/player";
import { MISREAD_CHANCE } from "@/lib/music/score";
import { toPictureName } from "@/lib/wiki/text";
import { Button, buttonClass, IconButton } from "@/ui/button";
import { cx } from "@/ui/cx";
import {
  AlertDialog,
  AlertPanel,
  Dialog,
  DialogClose,
  DialogPanel,
} from "@/ui/dialog";
import { TextareaField, TextField } from "@/ui/field";
import { FileDrop, FileDropTrigger } from "@/ui/file-drop";
import { Fold, Folds } from "@/ui/fold";
import { Note } from "@/ui/note";
import { RecordButton } from "@/ui/record";
import {
  Callout,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/ui/settings";
import { SwitchRow } from "@/ui/switch";
import { toast } from "@/ui/toast";
import { useOpenSettings } from "./search-params";
import { Unavailable } from "./unavailable";

type Library = ReturnType<typeof useMusicLibrary>;

const ACCEPT = [".mp3", ".m4a", "audio/mpeg", "audio/mp4", "audio/x-m4a"];

/** `spy-thriller` → `Spy thriller`; a track called `2` → `Track 2`. */
export function musicLabel(name: string): string {
  if (/^\d+$/.test(name)) return `Track ${name}`;
  const words = name.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function trackCount(count: number): string {
  if (count === 0) return "No tracks, never plays";
  return count === 1 ? "1 track" : `${count} tracks`;
}

/** Whether scenes have music at all. */
function MusicSwitch({ data, set }: Pick<Library, "data" | "set">) {
  return (
    <SwitchRow
      label="Scene music"
      hint="Plays under scenes. The decision model picks the mood."
      checked={data?.on ?? false}
      disabled={!data}
      onCheckedChange={(on) => void set({ on })}
    />
  );
}

/** The Models tab's music: on or off. What plays is the Music tab's. */
export function MusicModelSettings() {
  const { data, set } = useMusicLibrary();
  return (
    <SettingsSection title="Music" description="More settings under Music.">
      <MusicSwitch data={data} set={set} />
    </SettingsSection>
  );
}

/** One mood opened: when it fits, saved when the field is left, and its tracks. */
function SetEditor({
  kind,
  set,
  library,
  preview,
}: {
  kind: MusicKind;
  set: MusicSet;
  library: Library;
  preview: ReturnType<typeof usePreview>;
}) {
  const [when, setWhen] = useState(set.when);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<{ readonly track?: string }>();
  const label = musicLabel(set.name);
  const trackToRemove = removing?.track;

  const describe = async () => {
    const next = when.trim();
    if (next === set.when) return setWhen(set.when);
    const saved =
      next !== "" &&
      (await library.edit({
        action: "describe",
        kind,
        name: set.name,
        when: next,
      }));
    if (!saved) setWhen(set.when);
  };
  const add = async (file: File) => {
    const track = toPictureName(file.name.replace(/\.[^.]+$/, "")) || "track";
    setUploading(true);
    await library.upload(set.name, track, file);
    setUploading(false);
  };

  return (
    <div className="flex flex-col gap-4 pt-1">
      <TextareaField
        label="Description"
        description="The decision model picks by this. Say how the music sounds, then when it fits."
        value={when}
        rows={3}
        maxLength={MUSIC_WHEN_MAX}
        onValueChange={setWhen}
        onBlur={() => void describe()}
      />

      <FileDrop
        accept={ACCEPT}
        maxSize={MUSIC_MAX_BYTES}
        disabled={uploading}
        onFile={(file) => void add(file)}
        onReject={() =>
          toast.error("That track can't be used", {
            description: `Use an MP3 or M4A file of at most ${formatBytes(MUSIC_MAX_BYTES)}.`,
          })
        }
      >
        {({ dragging }) => (
          <div
            className={cx(
              "flex flex-col gap-3 rounded-2xl",
              dragging && "outline-2 outline-offset-4 outline-ui-primary",
            )}
          >
            <h4 className="text-sm font-bold">Tracks</h4>
            {set.tracks.length ? (
              <SettingsGroup>
                {set.tracks.map((track) => {
                  const heard =
                    preview.preview?.key === track.url
                      ? preview.preview
                      : undefined;
                  const name = musicLabel(track.name);
                  return (
                    <SettingsRow
                      key={track.name}
                      title={name}
                      detail={formatBytes(track.bytes)}
                      icon={
                        <RecordButton
                          name={`${label}, ${name}`}
                          seconds={heard?.seconds}
                          pending={heard && heard.seconds === undefined}
                          onClick={() =>
                            void preview.toggle(track.url, (signal) =>
                              loadTrack(track.url, signal),
                            )
                          }
                        />
                      }
                      action={
                        <IconButton
                          label={`Remove ${label}, ${name}`}
                          size="md"
                          onClick={() => setRemoving({ track: track.name })}
                        >
                          <Trash2Icon aria-hidden />
                        </IconButton>
                      }
                    />
                  );
                })}
              </SettingsGroup>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <FileDropTrigger
                disabled={uploading}
                aria-label={`Upload a track to ${label}`}
                className={buttonClass({ tone: "soft", size: "sm" })}
              >
                <UploadIcon aria-hidden />
                {uploading ? "Uploading…" : "Upload track"}
              </FileDropTrigger>
              <span className="text-xs text-ui-soft max-sm:hidden">
                or drop an MP3 or M4A here
              </span>
              <Button
                tone="danger"
                size="sm"
                className="ms-auto"
                aria-label={`Remove ${label}`}
                onClick={() => setRemoving({})}
              >
                {kind === "moods" ? "Remove mood" : "Remove theme"}
              </Button>
            </div>
          </div>
        )}
      </FileDrop>

      <AlertDialog
        open={removing !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
      >
        <AlertPanel
          danger
          title={
            trackToRemove
              ? `Remove ${musicLabel(trackToRemove)}?`
              : `Remove ${label}?`
          }
          description={
            trackToRemove || set.tracks.length === 0
              ? "This can't be undone."
              : `Its ${trackCount(set.tracks.length)} will be deleted too. This can't be undone.`
          }
          agentConfirm={
            trackToRemove
              ? `Deletes a track of ${label}`
              : `Deletes ${label} and its tracks`
          }
          onConfirm={() => {
            preview.stop();
            setRemoving(undefined);
            void library.edit(
              trackToRemove
                ? {
                    action: "remove-track",
                    name: set.name,
                    track: trackToRemove,
                  }
                : { action: "remove", name: set.name },
            );
          }}
        />
      </AlertDialog>
    </div>
  );
}

const NEW_FORM = "new-music-form";

function NewSetDialog({
  kind,
  library,
  onClose,
}: {
  kind: MusicKind;
  library: Library;
  onClose: () => void;
}) {
  const [words, setWords] = useState("");
  const [when, setWhen] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const name = toPictureName(words);
  const { moods = [], misreads = [] } = library.data ?? {};
  const taken = [...moods, ...misreads].some((set) => set.name === name);
  const nameError = !name
    ? "Give it a name, in letters or numbers."
    : taken
      ? "There is already one by that name."
      : undefined;
  const whenError = when.trim() ? undefined : "Say how it sounds and when.";

  const submit = async () => {
    setTried(true);
    if (nameError || whenError) return;
    setSaving(true);
    const added = await library.edit({
      action: "describe",
      kind,
      name,
      when: when.trim(),
    });
    setSaving(false);
    if (!added) return;
    toast.success(`Added ${musicLabel(name)}`, {
      description: "Open it to upload a track.",
    });
    onClose();
  };

  return (
    <Dialog
      open
      dismissible={!saving}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPanel
        title={kind === "moods" ? "New mood" : "New theme"}
        footer={
          <>
            <DialogClose
              render={<Button type="button" tone="soft" disabled={saving} />}
            >
              Cancel
            </DialogClose>
            <Button
              type="submit"
              form={NEW_FORM}
              tone="primary"
              pending={saving}
            >
              Confirm
            </Button>
          </>
        }
      >
        <form
          id={NEW_FORM}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <TextField
            label="Name"
            value={words}
            maxLength={64}
            disabled={saving}
            placeholder={kind === "moods" ? "Festival" : "Soap opera"}
            error={tried ? nameError : undefined}
            onValueChange={setWords}
          />
          <TextareaField
            label="Description"
            value={when}
            rows={3}
            maxLength={MUSIC_WHEN_MAX}
            disabled={saving}
            placeholder={
              kind === "moods"
                ? "Drums and flutes. A summer festival, stalls, fireworks."
                : "Swelling strings. A shocking secret is revealed."
            }
            description="The decision model picks by this. Say how the music sounds, then when it fits."
            error={tried ? whenError : undefined}
            onValueChange={setWhen}
          />
        </form>
      </DialogPanel>
    </Dialog>
  );
}

const PERCENT = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});

const KINDS: readonly {
  readonly kind: MusicKind;
  readonly title: string;
  readonly description: string;
  readonly add: string;
}[] = [
  {
    kind: "moods",
    title: "Moods",
    description:
      "The decision model picks a mood by its description, then one of that mood's tracks plays at random.",
    add: "New mood",
  },
  {
    kind: "misreads",
    title: "Wrong themes",
    description: `${PERCENT.format(MISREAD_CHANCE)} of lines are read on their own, out of context. If one sounds dramatic, a theme to match cuts in for 9 seconds.`,
    add: "New theme",
  },
];

/**
 * Settings → Music: whether scenes have it, what picks it, and the world's
 * tracks with the descriptions it is picked by.
 */
export function MusicSettings() {
  const library = useMusicLibrary();
  const decision = useDecisionModels();
  const providerLabel = useProviderLabel();
  const openSettings = useOpenSettings();
  const preview = usePreview(() => toast.error("Couldn't play that track"));
  const [adding, setAdding] = useState<MusicKind>();
  const { enabled, data, error } = library;

  if (!enabled)
    return (
      <SettingsPage title="Music">
        <Unavailable
          requires={["models"]}
          title="Music settings need a live Gateway"
        />
      </SettingsPage>
    );

  const model = decision.data?.options.find(
    (option) => option.ref === decision.data?.current,
  );

  return (
    <SettingsPage
      title="Music"
      description="Each person sets the volume under Appearance."
    >
      {error && !data ? (
        <Callout tone="danger" title="Couldn't load the music">
          {error.message}
        </Callout>
      ) : null}

      <SettingsSection
        title="Model"
        action={
          <Button
            tone="soft"
            size="sm"
            icon={<ArrowRightIcon aria-hidden />}
            onClick={() => openSettings("models")}
          >
            Change
          </Button>
        }
      >
        <SettingsGroup className="max-w-md">
          <SettingsRow
            title="Decision"
            detail={
              model
                ? `${model.name} · ${providerLabel(model.provider)}`
                : decision.data
                  ? "None"
                  : "Loading…"
            }
          />
        </SettingsGroup>
        {data?.on && decision.data && !model?.available ? (
          <Callout tone="danger" title="Scenes are silent right now">
            {model
              ? `Add a ${providerLabel(model.provider)} key under Models to use ${model.name}.`
              : "Pick a decision model under Models."}
          </Callout>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Playing">
        <div className="flex flex-col gap-2">
          <MusicSwitch data={data} set={library.set} />
          <SwitchRow
            label="Pick for visitors too"
            hint="Uses the decision model when only visitors watch. Off, they hear just what was picked for a player."
            checked={data?.visitors ?? false}
            disabled={!data?.on}
            onCheckedChange={(visitors) => void library.set({ visitors })}
          />
        </div>
      </SettingsSection>

      {KINDS.map(({ kind, title, description, add }) => (
        <SettingsSection
          key={kind}
          title={title}
          description={description}
          action={
            <Button
              tone="soft"
              size="sm"
              icon={<PlusIcon aria-hidden />}
              disabled={!data}
              onClick={() => setAdding(kind)}
            >
              {add}
            </Button>
          }
        >
          {!data ? (
            error ? null : (
              <Note>Loading music…</Note>
            )
          ) : data[kind].length ? (
            <Folds>
              {data[kind].map((set) => (
                <Fold
                  key={set.name}
                  value={set.name}
                  title={musicLabel(set.name)}
                  hint={set.when}
                  summary={trackCount(set.tracks.length)}
                >
                  <SetEditor
                    kind={kind}
                    set={set}
                    library={library}
                    preview={preview}
                  />
                </Fold>
              ))}
            </Folds>
          ) : (
            <Note>None yet.</Note>
          )}
        </SettingsSection>
      ))}

      {adding ? (
        <NewSetDialog
          kind={adding}
          library={library}
          onClose={() => setAdding(undefined)}
        />
      ) : null}
    </SettingsPage>
  );
}
