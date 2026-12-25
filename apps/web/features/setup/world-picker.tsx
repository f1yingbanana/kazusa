"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useTranslations } from "use-intl";
import type { WorldDownload } from "@/lib/run-script";
import type { WorldOption } from "@/lib/setup/setup";
import { Button } from "@/ui/button";
import { cx } from "@/ui/cx";
import { TextField } from "@/ui/field";
import { FileDrop, FileDropTrigger } from "@/ui/file-drop";
import { GlyphField } from "@/ui/glyph-field";
import { RadioCard, RadioList } from "@/ui/radio-list";
import { useTypewriter } from "@/hooks/use-typewriter";
import { DownloadProgress } from "./download-progress";

/** The picker's own choices: a world nobody listed, by its address or a file. */
export const REPO = "repo";
export const FROM_FILE = "from-file";
/** What the server calls the world in a file (`FILE_ID`). */
export const FILE_ID = "file";
/** The intro's last line, which glides into the picker's heading. */
export const TITLE_TRANSITION = { viewTransitionName: "setup-title" } as const;
/** The picked world's cover, which flies from its card to fill the screen. */
export const COVER_TRANSITION = { viewTransitionName: "world-cover" } as const;
/** Every setup step's heading: monospace, centred. */
export const STORY_TITLE =
  "text-center font-mono text-2xl/8 font-normal tracking-tight text-balance text-ui-ink sm:text-[2rem]/10";

/** A card with no art: glyph waves, with what it does on a band across them. */
function Glyphs({ action, still }: { action?: string; still: boolean }) {
  return (
    <>
      <GlyphField paused={still} className="text-ui-primary" />
      {action ? (
        <span className="absolute inset-0 grid place-items-center">
          <span className="max-w-[80%] truncate bg-ui-tint px-2 font-mono text-lg text-ui-ink sm:text-2xl">
            {action}
          </span>
        </span>
      ) : null}
    </>
  );
}

/** On a phone what a card asks for opens below the fold, under the last one. */
export const showForm = (form: HTMLElement | null) =>
  form?.scrollIntoView({ block: "center" });

/** Whether what `below` holds has scrolled under `heading`, which stays. */
function useScrolledUnder() {
  const heading = useRef<HTMLHeadingElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const look = () => {
      if (heading.current && below.current)
        setUnder(
          below.current.getBoundingClientRect().top <
            heading.current.getBoundingClientRect().bottom,
        );
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, []);
  return { heading, below, under };
}

/**
 * Worlds as portrait cards in a row (two to a row on a phone). The one hovered
 * or picked grows wide over a glow; once one is picked the rest dim, and its
 * download runs inside its card. The heading types out the name of the one in
 * view, and its description fades in a word at a time.
 */
export function WorldPicker({
  worlds,
  value,
  onValueChange,
  onRepo,
  onFile,
  disabled,
  download,
}: {
  worlds: readonly WorldOption[];
  value: string | null;
  onValueChange: (id: string) => void;
  onRepo: (url: string) => void;
  onFile: (file: File) => void;
  disabled: boolean;
  /** The picked world's download, or its file's opening, while it runs. */
  download?: {
    title: string;
    opening: boolean;
    progress: WorldDownload | undefined;
  };
}) {
  const t = useTranslations("setup.worldPicker");
  const [hovered, setHovered] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  /** Covers that wouldn't load: a registry's come from wherever it keeps them. */
  const [missing, setMissing] = useState<readonly string[]>([]);
  const { heading: headingRef, below, under } = useScrolledUnder();
  const inView = hovered ?? value;
  const world = worlds.find(({ id }) => id === inView);
  const defaultHeading = t("headingDefault");
  // What is in a file has no name until it's open.
  const fromFile =
    inView === FROM_FILE || (inView === value && Boolean(download?.opening));
  const heading = fromFile
    ? t("headingFile")
    : world
      ? t("headingWorld", { title: world.title })
      : inView === REPO
        ? t("headingRepo")
        : defaultHeading;
  // Arriving from the intro, its last line is already typed.
  const { shown } = useTypewriter(heading, defaultHeading);
  const description =
    world?.description ??
    (inView === REPO
      ? t("repoDescription")
      : inView === FROM_FILE
        ? t("fileDescription")
        : "");

  const card = (
    id: string,
    label: string,
    art: ReactNode,
    badge?: ReactNode,
  ) => {
    const open = inView === id;
    return (
      <RadioCard
        key={id}
        value={id}
        label={label}
        badge={badge}
        disabled={disabled}
        onPointerEnter={() => setHovered(id)}
        onPointerLeave={() => setHovered(null)}
        data-open={open || undefined}
        className="motion-reduce:transition-none max-sm:aspect-3/4 sm:h-full sm:grow sm:basis-0 sm:transition-[flex-grow] sm:duration-500 sm:ease-[cubic-bezier(0.2,0.9,0.3,1)] sm:data-open:grow-3 sm:motion-reduce:transition-none"
        frameClassName="shadow-[0_0_90px_-12px_transparent] transition-shadow duration-500 motion-reduce:transition-none group-data-[open]/card:shadow-[0_0_90px_-12px_var(--ui-primary)]"
      >
        <span
          className={cx(
            "absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none",
            value && value !== id && !open && "opacity-20",
          )}
        >
          {art}
        </span>
        {download && value === id ? (
          <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-4 pt-14 pb-4">
            <DownloadProgress
              title={download.title}
              opening={download.opening}
              download={download.progress}
            />
          </span>
        ) : null}
      </RadioCard>
    );
  };

  const worldCard = (option: WorldOption) =>
    card(
      option.id,
      option.title,
      option.cover && !missing.includes(option.cover) ? (
        <img
          src={option.cover}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setMissing([...missing, option.cover!])}
          style={option.id === value ? COVER_TRANSITION : undefined}
          className="size-full object-cover"
        />
      ) : (
        <Glyphs
          action={option.bundled ? t("newGlyph") : undefined}
          still={inView !== option.id}
        />
      ),
      option.downloaded && !option.bundled && option.id !== FILE_ID ? (
        <span className="rounded-full bg-ui-accent-tint px-2.5 py-0.5 font-mono text-xs font-semibold text-ui-accent-ink">
          {t("ready")}
        </span>
      ) : undefined,
    );

  return (
    <div className="my-auto flex flex-col items-center gap-6 sm:gap-8">
      <h1
        ref={headingRef}
        data-under={under || undefined}
        aria-label={heading}
        style={TITLE_TRANSITION}
        // Under the steps, so it stays while what a card asks for scrolls in.
        className={cx(
          STORY_TITLE,
          "sticky top-12 z-5 break-keep min-h-[2lh] w-full py-1 before:absolute before:-inset-x-4 before:top-0 before:-bottom-5 before:-z-1 before:bg-linear-to-b before:from-ui-ground before:from-75% before:to-transparent before:opacity-0 before:transition-opacity data-under:before:opacity-100 sm:top-14 sm:before:-inset-x-12 sm:min-h-0",
        )}
      >
        <span aria-hidden>
          {shown}
          <span className="text-ui-primary motion-safe:animate-ui-blink">
            _
          </span>
        </span>
      </h1>
      <div
        ref={below}
        style={{ "--n": worlds.length + 2 } as CSSProperties}
        className="w-full sm:h-80 sm:w-[min(100%,calc(var(--n)*15rem+(var(--n)-1)*1.5rem))]"
      >
        <RadioList
          label={t("listLabel")}
          value={value}
          onValueChange={onValueChange}
          className="grid h-full grid-cols-2 gap-4 sm:flex sm:flex-row sm:gap-6"
        >
          {worlds.filter(({ id }) => id !== FILE_ID).map(worldCard)}
          {card(
            REPO,
            t("repoLabel"),
            <Glyphs action={t("repoGlyph")} still={inView !== REPO} />,
          )}
          {card(
            FROM_FILE,
            t("fileLabel"),
            <Glyphs action={t("fileGlyph")} still={inView !== FROM_FILE} />,
          )}
          {/* Beside where it came from, and over what is said of it. */}
          {worlds.filter(({ id }) => id === FILE_ID).map(worldCard)}
        </RadioList>
      </div>
      <p
        key={description}
        className="min-h-[3lh] max-w-md text-center text-[0.9375rem] leading-relaxed text-pretty text-ui-ink"
      >
        {description.split(" ").map((word, index) => (
          <span
            // Words can repeat; their place can't.
            key={index}
            style={{ animationDelay: `${index * 35}ms` }}
            className="motion-safe:animate-ui-fade-in"
          >
            {word}{" "}
          </span>
        ))}
      </p>
      {value === REPO ? (
        <form
          ref={showForm}
          className="flex w-full max-w-md items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) onRepo(url.trim());
          }}
        >
          <TextField
            label={t("repoUrlLabel")}
            placeholder={t("repoUrlPlaceholder")}
            value={url}
            onValueChange={setUrl}
            className="flex-1"
            mono
          />
          <Button
            type="submit"
            disabled={disabled || !/^https:\/\/\S+$/.test(url.trim())}
          >
            {t("download")}
          </Button>
        </form>
      ) : null}
      {value === FROM_FILE ? (
        // Any file: what it is shows in it, not in its name.
        <FileDrop accept={[]} disabled={disabled} onFile={onFile}>
          {({ dragging }) => (
            <div
              ref={showForm}
              className={cx(
                "rounded-full",
                dragging &&
                  "outline-2 outline-offset-4 outline-ui-primary outline-dashed",
              )}
            >
              <FileDropTrigger render={<Button tone="primary" />}>
                {t("chooseFile")}
              </FileDropTrigger>
            </div>
          )}
        </FileDrop>
      ) : null}
    </div>
  );
}
