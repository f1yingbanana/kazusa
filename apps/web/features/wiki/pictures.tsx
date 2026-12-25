"use client";

import {
  splitPictureName,
  WIKI_MAX_PICTURE_BYTES,
  WIKI_PICTURE_TYPES,
} from "@kazusa/client";
import { CHECKER, PictureFrame } from "@kazusa/pages";
import {
  ImagePlusIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { toast } from "@/ui/toast";
import { toPictureName } from "@/lib/wiki/text";
import { Button, buttonClass } from "@/ui/button";
import { cx } from "@/ui/cx";
import {
  AlertDialog,
  AlertPanel,
  Dialog,
  DialogClose,
  DialogFoot,
  DialogPanel,
} from "@/ui/dialog";
import { TextField } from "@/ui/field";
import { FileDrop, FileDropTrigger as FileInputTrigger } from "@/ui/file-drop";
import { failureText } from "./failure";

/** What a picture may be and weigh; the Wiki's own by default. */
export type PictureLimits = {
  readonly types: readonly string[];
  readonly maxBytes: number;
};
const WIKI: PictureLimits = {
  types: WIKI_PICTURE_TYPES,
  maxBytes: WIKI_MAX_PICTURE_BYTES,
};
const TYPE_NAMES: Readonly<Record<string, string>> = {
  "image/webp": "WebP",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/gif": "GIF",
  "image/avif": "AVIF",
};

/**
 * Takes one picture and hands it on; a file too big or of another kind is
 * turned away with why.
 */
function PictureDrop({
  onFile,
  disabled,
  limits = WIKI,
  children,
}: {
  onFile: (file: File) => void;
  disabled?: boolean;
  limits?: PictureLimits;
  children: (state: { dragging: boolean }) => ReactNode;
}) {
  const t = useTranslations("wiki");
  const locale = useLocale();
  const names = limits.types.map((type) => TYPE_NAMES[type] ?? type);
  const formats = new Intl.ListFormat(locale, {
    style: "long",
    type: "disjunction",
  }).format(names);
  return (
    <FileDrop
      accept={limits.types}
      maxSize={limits.maxBytes}
      disabled={disabled}
      onFile={onFile}
      onReject={() =>
        toast.error(t("pictures.rejectTitle"), {
          description: t("pictures.rejectDescription", {
            formats,
            maxMb: Math.round(limits.maxBytes / 1024 / 1024),
          }),
        })
      }
    >
      {children}
    </FileDrop>
  );
}

/** Runs an upload, with the tile busy meanwhile and a failure said aloud. */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<void>) => {
    setBusy(true);
    void work()
      .catch((failure: unknown) => toast.error(failureText(failure)))
      .finally(() => setBusy(false));
  };
  return [busy, run] as const;
}

/** Replace and Remove over a picture, and how replacing it is going. */
function PictureControls({
  what,
  busy,
  dragging,
  onRemove,
}: {
  what: string;
  busy: boolean;
  dragging: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("wiki");
  return (
    <>
      {busy || dragging ? (
        <div className="absolute inset-0 grid place-items-center bg-[color-mix(in_oklch,var(--ui-surface)_70%,transparent)] text-sm font-bold motion-safe:animate-ui-fade-in">
          {busy ? (
            <LoaderCircleIcon
              aria-hidden
              className="size-5 motion-safe:animate-ui-spin"
            />
          ) : (
            t("pictures.dropToReplace")
          )}
        </div>
      ) : null}
      <div className="absolute inset-e-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity duration-150 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100">
        <FileInputTrigger
          aria-label={t("pictures.replaceLabel", { what })}
          className={buttonClass({
            tone: "soft",
            size: "sm",
            className: "w-7.5 bg-ui-surface px-0 shadow-ui",
          })}
        >
          <RefreshCwIcon aria-hidden />
        </FileInputTrigger>
        <button
          type="button"
          disabled={busy}
          data-disabled={busy ? "" : undefined}
          aria-label={t("pictures.removeLabel", { what })}
          onClick={onRemove}
          className={buttonClass({
            tone: "soft",
            size: "sm",
            className: "w-7.5 bg-ui-surface px-0 text-ui-danger shadow-ui",
          })}
        >
          <Trash2Icon aria-hidden />
        </button>
      </div>
    </>
  );
}

function AskToRemove({
  what,
  open,
  onOpenChange,
  onConfirm,
}: {
  what: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("wiki");
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertPanel
        danger
        title={t("pictures.removeTitle", { what })}
        description={t("pictures.removeDescription")}
        onConfirm={onConfirm}
      />
    </AlertDialog>
  );
}

/**
 * Lies over a picture drawn elsewhere, to replace it (a picture dropped on it
 * does too) or remove it, or to add the one that is missing.
 */
export function PictureOverlay({
  what,
  addLabel,
  missing,
  onReplace,
  onRemove,
}: {
  /** How a question names it: "Hina's profile picture". */
  what: string;
  addLabel: string;
  missing: boolean;
  onReplace: (file: File) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const t = useTranslations("wiki");
  const [busy, run] = useBusy();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <PictureDrop
        disabled={busy}
        onFile={(file) => run(() => onReplace(file))}
      >
        {({ dragging }) => (
          <div
            className={cx(
              "absolute inset-0 rounded-[0.875rem] text-ui-ink",
              dragging && "inset-ring-2 inset-ring-ui-primary",
            )}
          >
            {missing ? (
              <FileInputTrigger
                className={buttonClass({
                  tone: "soft",
                  size: "sm",
                  className:
                    "absolute inset-x-0 bottom-3 mx-auto w-fit bg-ui-surface shadow-ui",
                })}
              >
                {busy ? (
                  <LoaderCircleIcon
                    aria-hidden
                    className="motion-safe:animate-ui-spin"
                  />
                ) : (
                  <ImagePlusIcon aria-hidden />
                )}
                {dragging ? t("pictures.dropHere") : addLabel}
              </FileInputTrigger>
            ) : (
              <PictureControls
                what={what}
                busy={busy}
                dragging={dragging}
                onRemove={() => setAsking(true)}
              />
            )}
          </div>
        )}
      </PictureDrop>
      <AskToRemove
        what={what}
        open={asking}
        onOpenChange={setAsking}
        onConfirm={() => run(onRemove)}
      />
    </>
  );
}

/**
 * One picture in a gallery, whole on a checkerboard. For whoever runs the
 * world, Replace and Remove sit on it and a picture dropped on it replaces it.
 */
export function PictureTile({
  url,
  name,
  what,
  aspect = "aspect-square",
  fit = "whole",
  editable,
  confirmRemove = true,
  limits,
  onReplace,
  onRemove,
  children,
}: {
  url: string;
  /** Its name, as the files and the character's tools know it. */
  name: string;
  /** How a question names it: "Hina's happy look". */
  what: string;
  aspect?: string;
  /** `face`: the top of a tall figure, where the mood shows. */
  fit?: "whole" | "face";
  editable: boolean;
  /** Ask before removing; off where Cancel takes it back. */
  confirmRemove?: boolean;
  /** What a picture may be and weigh, when not what the Wiki takes. */
  limits?: PictureLimits;
  onReplace: (file: File) => Promise<void>;
  onRemove: () => Promise<void>;
  children?: ReactNode;
}) {
  const [busy, run] = useBusy();
  const [asking, setAsking] = useState(false);
  const picture = (dragging: boolean) => (
    <PictureFrame
      src={url}
      alt={what}
      aspect={aspect}
      fit={fit}
      className={
        dragging ? "scale-[1.02] inset-ring-2 inset-ring-ui-primary" : undefined
      }
    >
      {editable ? (
        <PictureControls
          what={what}
          busy={busy}
          dragging={dragging}
          onRemove={() => (confirmRemove ? setAsking(true) : run(onRemove))}
        />
      ) : null}
    </PictureFrame>
  );
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      {editable ? (
        <PictureDrop
          disabled={busy}
          limits={limits}
          onFile={(file) => run(() => onReplace(file))}
        >
          {({ dragging }) => picture(dragging)}
        </PictureDrop>
      ) : (
        picture(false)
      )}
      <figcaption className="truncate text-[0.8125rem] font-bold capitalize">
        {name}
      </figcaption>
      {children}
      <AskToRemove
        what={what}
        open={asking}
        onOpenChange={setAsking}
        onConfirm={() => run(onRemove)}
      />
    </figure>
  );
}

/** An empty slot that takes a picture under a name it already has. */
export function DropTile({
  label,
  aspect = "aspect-square",
  limits,
  onFile,
}: {
  label: string;
  aspect?: string;
  /** What a picture may be and weigh, when not what the Wiki takes. */
  limits?: PictureLimits;
  onFile: (file: File) => Promise<void>;
}) {
  const t = useTranslations("wiki");
  const [busy, run] = useBusy();
  return (
    <PictureDrop
      disabled={busy}
      limits={limits}
      onFile={(file) => run(() => onFile(file))}
    >
      {({ dragging }) => (
        <div className="flex flex-col gap-1.5">
          <FileInputTrigger
            className={cx(
              "flex flex-col items-center justify-center gap-1.5 rounded-[1rem] border-2 border-dashed border-ui-line text-[0.8125rem] font-bold text-ui-soft transition-[border-color,color,background-color,scale] duration-200 hover:border-ui-primary hover:text-ui-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary",
              aspect,
              dragging &&
                "scale-[1.02] border-ui-primary bg-ui-tint text-ui-primary",
            )}
          >
            {busy ? (
              <LoaderCircleIcon
                aria-hidden
                className="size-5 motion-safe:animate-ui-spin"
              />
            ) : (
              <ImagePlusIcon aria-hidden className="size-5" />
            )}
            {dragging ? t("pictures.dropHere") : label}
          </FileInputTrigger>
          <span
            aria-hidden
            className="text-[0.8125rem] font-bold text-transparent"
          >
            .
          </span>
        </div>
      )}
    </PictureDrop>
  );
}

/** The tile at a gallery's end that adds one more, after asking its name. */
export function AddTile({
  label,
  aspect = "aspect-square",
  onClick,
}: {
  label: string;
  aspect?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex w-full flex-col items-center justify-center gap-1.5 px-2 rounded-[1rem] border-2 border-dashed border-ui-line text-[0.8125rem] font-bold text-ui-soft transition-[border-color,color] duration-200 hover:border-ui-primary hover:text-ui-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary",
        aspect,
      )}
    >
      <ImagePlusIcon aria-hidden className="size-5" />
      {label}
    </button>
  );
}

/**
 * Adds a picture under a mood's name, in one outfit: the file is named
 * `<outfit>-<mood>`, as the character's tools know it. A name that would read
 * as another of their `outfits` is refused.
 */
export function AddPictureDialog({
  open,
  onOpenChange,
  title,
  kind,
  outfit,
  outfits,
  taken,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  kind: "portrait" | "sticker";
  outfit: string | undefined;
  /** The words of every outfit they have. */
  outfits: readonly string[];
  taken: ReadonlySet<string>;
  onAdd: (name: string, mood: string, file: File) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <AddPictureForm
          title={title}
          kind={kind}
          outfit={outfit}
          outfits={outfits}
          taken={taken}
          onAdd={onAdd}
          onDone={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function AddPictureForm({
  title,
  kind,
  outfit,
  outfits,
  taken,
  onAdd,
  onDone,
}: {
  title: string;
  kind: "portrait" | "sticker";
  outfit: string | undefined;
  /** The words of every outfit they have. */
  outfits: readonly string[];
  taken: ReadonlySet<string>;
  onAdd: (name: string, mood: string, file: File) => Promise<void>;
  onDone: () => void;
}) {
  const t = useTranslations("wiki");
  const [mood, setMood] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const word = toPictureName(mood);
  const name = word ? (outfit ? `${outfit}-${word}` : word) : "";
  const { prefix, rest } = splitPictureName(name, new Set(outfits));
  const error = taken.has(name)
    ? t("pictures.addDialog.nameTaken", { name })
    : prefix && rest !== word
      ? t("pictures.addDialog.otherOutfit", { outfit: prefix })
      : undefined;
  const preview = useMemo(
    () => (file ? URL.createObjectURL(file) : undefined),
    [file],
  );
  useEffect(
    () => () => (preview ? URL.revokeObjectURL(preview) : undefined),
    [preview],
  );
  return (
    <DialogPanel
      title={title}
      description={
        kind === "sticker"
          ? outfit
            ? t("pictures.addDialog.outfitStickerDescription", { outfit })
            : t("pictures.addDialog.anyOutfitDescription")
          : outfit
            ? t("pictures.addDialog.outfitDescription", { outfit })
            : t("pictures.addDialog.usualDescription")
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!file || !name || error) return;
          setBusy(true);
          void onAdd(name, word, file)
            .then(onDone)
            .catch((failure: unknown) => toast.error(failureText(failure)))
            .finally(() => setBusy(false));
        }}
      >
        <TextField
          label={t("pictures.addDialog.moodLabel")}
          value={mood}
          autoFocus
          autoComplete="off"
          placeholder={t("pictures.addDialog.moodPlaceholder")}
          error={error}
          description={
            name ? t("pictures.addDialog.savedAs", { name }) : undefined
          }
          onChange={(event) => setMood(event.target.value)}
        />
        <PictureDrop onFile={setFile}>
          {({ dragging }) => (
            <FileInputTrigger
              className={cx(
                "grid aspect-[4/3] place-items-center overflow-hidden rounded-[1rem] border-2 border-dashed border-ui-line text-sm font-bold text-ui-soft transition-colors hover:border-ui-primary hover:text-ui-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary",
                CHECKER,
                dragging && "border-ui-primary text-ui-primary",
              )}
            >
              {preview ? (
                <img
                  src={preview}
                  alt=""
                  className="size-full object-contain"
                />
              ) : (
                <span className="flex flex-col items-center gap-1.5">
                  <ImagePlusIcon aria-hidden className="size-6" />
                  {t("pictures.addDialog.chooseOrDrop")}
                </span>
              )}
            </FileInputTrigger>
          )}
        </PictureDrop>
        <DialogFoot>
          <DialogClose render={<Button tone="ghost" disabled={busy} />}>
            {t("actions.cancel")}
          </DialogClose>
          <Button
            type="submit"
            tone="primary"
            pending={busy}
            disabled={!file || !name || Boolean(error)}
          >
            {t("actions.confirm")}
          </Button>
        </DialogFoot>
      </form>
    </DialogPanel>
  );
}
