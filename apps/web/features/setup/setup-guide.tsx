"use client";

import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { useTranslations } from "use-intl";
import { useAppearance } from "@/features/shell/use-palette";
import { withTransition } from "@/features/wiki/motion";
import { useSetupDownload } from "@/hooks/use-setup-download";
import { useFormatters } from "@/lib/i18n/format";
import { formatBytes } from "@/lib/format";
import { sendFile, type FileFailure } from "@/lib/setup/send-file";
import type { SetupStatus, WorldOption } from "@/lib/setup/setup";
import { chatsKey } from "@/lib/source/chats/cache";
import { fetchChats } from "@/lib/source/chats/http";
import { Button } from "@/ui/button";
import { releaseOf } from "@/hooks/use-saves";
import { CheckBox } from "@/ui/checkbox";
import { cx } from "@/ui/cx";
import { AlertDialog, AlertPanel } from "@/ui/dialog";
import { PasswordField } from "@/ui/field";
import { GlyphField } from "@/ui/glyph-field";
import { ProviderLogo } from "@/ui/provider-logo";
import { RadioList, RadioOption } from "@/ui/radio-list";
import { Callout } from "@/ui/settings";
import { CastPicker } from "./cast-picker";
import { CastReveal } from "./cast-reveal";
import { Intro } from "./intro";
import { OBSERVER, PlayAsPicker } from "./play-as-picker";
import {
  COVER_TRANSITION,
  FILE_ID,
  FROM_FILE,
  REPO,
  showForm,
  STORY_TITLE,
  WorldPicker,
} from "./world-picker";

/** How long the picked cover fills the screen before the next step. */
const REVEAL_MS = 2200;
/** A first start usually takes about two minutes; past this, say so. */
const SLOW_START_MS = 300_000;
/**
 * How long to wait for a welcome once the Gateway answers: a world may have
 * none.
 */
const WELCOME_WAIT_MS = 5_000;
const START_POLL_MS = 1_000;

type StepId = "world" | "cast" | "play" | "keys";

/**
 * Starting with no key is allowed: the world is there to look at, and any
 * provider can be connected from Settings later. What doesn't work until then
 * is said plainly.
 */
function NoKeyWarning() {
  const t = useTranslations("setup.guide.noKey");
  return (
    <Callout tone="info" icon={<TriangleAlertIcon />} title={t("title")}>
      <div className="flex flex-col gap-2">
        <p>{t("body")}</p>
        <p>{t("decisionsNote")}</p>
      </div>
    </Callout>
  );
}

/**
 * Lands in the system agent's chat. The welcome opens that chat as the Gateway
 * starts, so wait for it: a chat opened first would be an empty draft beside
 * it. Without a key nobody could answer there, so it lands where keys go. A
 * world another page set up just opens.
 */
function Starting({
  paused,
  systemAgent,
  keyless,
}: {
  paused: boolean;
  /** Null for a world that another page set up. */
  systemAgent: string | null;
  keyless: boolean;
}) {
  const t = useTranslations("setup.guide.starting");
  const [slow, setSlow] = useState(false);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const { data } = useSWR(chatsKey(), fetchChats, {
    refreshInterval: START_POLL_MS,
    errorRetryInterval: START_POLL_MS,
    dedupingInterval: START_POLL_MS,
    revalidateOnFocus: false,
  });
  const answered = Boolean(data);
  const chatId = data?.chats.find(
    ({ type, members }) =>
      type === "direct" && systemAgent && members.includes(systemAgent),
  )?.id;

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!answered) return;
    if (systemAgent === null) {
      window.location.assign("/");
      return;
    }
    if (keyless) {
      window.location.assign("/?view=settings&settings.tab=models");
      return;
    }
    if (chatId) {
      window.location.assign(
        `/?view=chats&chats.id=${encodeURIComponent(chatId)}`,
      );
      return;
    }
    const timer = window.setTimeout(() => {
      window.location.assign(
        `/?view=chats&chats.dm=${encodeURIComponent(systemAgent)}`,
      );
    }, WELCOME_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [answered, chatId, keyless, systemAgent]);

  return (
    <main
      role="status"
      aria-busy="true"
      onPointerMove={(event) => {
        if (event.pointerType !== "touch")
          setSpot({ x: event.clientX, y: event.clientY });
      }}
      onPointerLeave={() => setSpot(null)}
      className="fixed inset-0 z-10 grid place-items-center overflow-hidden bg-ui-ground text-center motion-safe:animate-ui-iris-in"
    >
      <GlyphField glitch className="absolute inset-0 text-ui-soft" />
      {spot ? (
        // Her face in brighter letters, wherever the pointer goes.
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-ui-ground mask-no-repeat"
          style={{
            maskImage: "url(/logo.png)",
            maskSize: "9rem",
            maskPosition: `${spot.x - 72}px ${spot.y - 72}px`,
          }}
        >
          <GlyphField glitch bright className="text-ui-ink" />
        </div>
      ) : null}
      <div className="relative flex flex-col items-center gap-2 bg-ui-ground px-8 py-5">
        <h1 className="flex items-center gap-4 font-mono text-sm font-bold tracking-[0.5em] text-ui-ink lowercase">
          {t("title")}
          <span aria-hidden className="relative size-2.5">
            <span className="absolute inset-0 rounded-full border-2 border-ui-primary motion-safe:animate-ui-ping" />
            <span className="absolute inset-0 rounded-full border-2 border-ui-primary [animation-delay:1.2s] motion-safe:animate-ui-ping" />
          </span>
        </h1>
        <p className="max-w-sm text-xs leading-relaxed text-pretty text-ui-soft">
          {slow ? t("slow") : paused ? t("normalPaused") : t("normal")}
        </p>
      </div>
    </main>
  );
}

/**
 * What there is to know before going on with a world somebody saved to a file.
 * An agent that can run commands reads it, whatever is ticked. It says the same
 * either way, with nothing in it that the file could have written.
 */
function OpenedFile({
  file,
  trusted,
  onTrustedChange,
  disabled,
}: {
  file: NonNullable<WorldOption["file"]>;
  trusted: boolean;
  onTrustedChange: (trusted: boolean) => void;
  disabled: boolean;
}) {
  const t = useTranslations("setup.guide.world");
  const fmt = useFormatters();
  return (
    <div
      ref={showForm}
      className="mx-auto flex w-full max-w-md flex-col gap-4 text-sm"
    >
      {file.savedAt ? (
        <p className="text-center text-ui-soft">
          {t("fileSavedAt", { time: fmt.realTime(Date.parse(file.savedAt)) })}
        </p>
      ) : null}
      <Callout
        tone="info"
        icon={<TriangleAlertIcon />}
        title={t("fileWarningTitle")}
      >
        {t("fileWarning")}
      </Callout>
      <label className="flex cursor-pointer items-start gap-3">
        <CheckBox
          checked={trusted}
          onCheckedChange={(next) => onTrustedChange(next === true)}
          disabled={disabled}
          className="mt-0.5"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-bold">{t("trust")}</span>
          <span className="leading-relaxed text-pretty text-ui-soft">
            {t("trustHint")}
          </span>
        </span>
      </label>
    </div>
  );
}

/** What a proxy in front answers when it gives up on a request itself. */
const CUT_OFF = new Set([502, 503, 504, 520, 522, 524]);

/** `option` as it is once another world is in `world/`. */
const notHere = (option: WorldOption): WorldOption =>
  option.bundled || option.id === "starter"
    ? option
    : {
        ...option,
        downloaded: false,
        characters: [],
        groups: [],
        defaultCast: [],
      };

/**
 * Asks for a world's download and waits for it. A tunnel or router in front
 * cuts a request off after a minute or two while the download goes on, so a
 * request cut off is asked again, which waits on the same download.
 */
async function downloadWorld(
  id: string,
  sent: string | undefined,
  signal: AbortSignal,
): Promise<Response | null> {
  for (let tries = 0; ; tries++) {
    const response = await fetch("/setup/world", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, sent }),
      signal,
    }).catch(() => null);
    const cut =
      !response ||
      (CUT_OFF.has(response.status) &&
        !response.headers.get("content-type")?.includes("json"));
    if (!cut || signal.aborted || tries >= 30) return response;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

/**
 * The first thing a new player sees. It only ever asks what's still missing, so
 * reloading or restarting partway is harmless (`lib/setup/setup.ts`).
 */
export function SetupGuide({
  status,
  intro = true,
}: {
  status: SetupStatus;
  /** The cat and her three lines first; tests go straight to the guide. */
  intro?: boolean;
}) {
  useAppearance();
  const t = useTranslations("setup.guide");
  const [introDone, setIntroDone] = useState(!intro);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const revealTimer = useRef(0);
  const [worldId, setWorldId] = useState<string | null>(null);
  const [cast, setCast] = useState<ReadonlySet<string>>(new Set());
  const [playAs, setPlayAs] = useState(OBSERVER);
  // Offered in `models.providers` order (`apps/kazusa/base.json`).
  const [providerId, setProviderId] = useState(status.providers[0]?.id ?? "");
  const provider = status.providers.find(({ id }) => id === providerId);
  const [key, setKey] = useState("");
  const [skipKey, setSkipKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [starting, setStarting] = useState(false);
  /** Another page set a world up, and this one may be on its way to it. */
  const [elsewhere, setElsewhere] = useState<"set-up" | "opening" | null>(null);

  // A world is downloaded when picked, which fills in its cast.
  const [worlds, setWorlds] = useState(status.worlds);
  const [downloading, setDownloading] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [worldError, setWorldError] = useState<{
    title?: string;
    text: string;
  } | null>(null);
  const [trusted, setTrusted] = useState(false);
  const downloadAbort = useRef<AbortController | null>(null);
  const downloadProgress = useSetupDownload(downloading);
  const world = worlds.find(({ id }) => id === worldId);
  const switchingTo = worlds.find(({ id }) => id === pendingSwitch);
  const pickingCast = Boolean(world?.characters.length);

  const steps = useMemo<readonly StepId[]>(
    () => [
      "world",
      ...(pickingCast ? (["cast", "play"] as const) : []),
      // A key saved already, by an earlier run or given with a container
      // (`scripts/provider-key.mjs`), leaves nothing to ask.
      ...(status.savedKey ? [] : (["keys"] as const)),
    ],
    [pickingCast, status.savedKey],
  );

  useEffect(
    () => () => {
      downloadAbort.current?.abort();
      window.clearTimeout(revealTimer.current);
    },
    [],
  );

  const [activeStep, setActiveStep] = useState<StepId>("world");
  const stepIndex = Math.max(0, steps.indexOf(activeStep));
  const prevStepIndex = useRef(stepIndex);
  const direction =
    stepIndex > prevStepIndex.current
      ? "forward"
      : stepIndex < prevStepIndex.current
        ? "back"
        : "none";
  useEffect(() => {
    prevStepIndex.current = stepIndex;
  }, [stepIndex]);

  // Where the owner is, for whoever hosts the world (`/setup/step`). One at a
  // time, so the server keeps the step they moved to last; one that hangs is
  // given up after ten seconds, so the next still goes.
  const reported = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!introDone || starting) return;
    reported.current = reported.current.then(() =>
      fetch("/setup/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: activeStep }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null),
    );
  }, [introDone, starting, activeStep]);

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const canAdvance = Boolean(world?.downloaded) && !downloading && !revealing;

  /** Why a file couldn't be opened, in the reader's own words if we have any. */
  const fileError = ({ error, about }: FileFailure): string => {
    switch (about?.problem) {
      case "other":
        return t("errors.fileOther");
      case "newer":
        return t("errors.fileNewer", {
          version: releaseOf(about.version),
          here: releaseOf(about.here),
        });
      case "damaged":
        return t("errors.fileDamaged");
      case "replaced":
        return t("errors.replaced");
      case "no-room":
        return t("errors.noRoom", {
          needed: formatBytes(about.needed),
          free: formatBytes(about.free),
        });
      default:
        return error || t("errors.sendFailed");
    }
  };

  const startWorld = async (option: WorldOption, file?: File) => {
    setWorldId(option.id);
    setCast(new Set(option.defaultCast));
    setPlayAs(option.defaultUserCharacter ?? OBSERVER);
    setWorldError(null);
    setTrusted(false);
    if (option.downloaded) return;
    downloadAbort.current?.abort();
    const controller = new AbortController();
    downloadAbort.current = controller;
    setDownloading(true);
    // `randomUUID` isn't there on a page opened over plain HTTP.
    const sent = file && crypto.getRandomValues(new Uint32Array(3)).join("-");
    const unsent: FileFailure | null =
      file && sent
        ? await sendFile(sent, file, controller.signal).catch(() => ({
            error: "",
          }))
        : null;
    const response =
      unsent === null
        ? await downloadWorld(option.id, sent, controller.signal)
        : null;
    if (downloadAbort.current === controller) {
      downloadAbort.current = null;
      setDownloading(false);
    }
    if (controller.signal.aborted) return;
    const body = (await response?.json().catch(() => null)) as
      (WorldOption & { error?: undefined }) | FileFailure | null;
    if (response?.ok && body && !body.error) {
      const downloaded = body as WorldOption;
      setWorlds((current) => {
        const next = current
          // A file is sent again to be opened again.
          .filter(({ id }) => id !== FILE_ID || id === downloaded.id)
          .map((entry) =>
            entry.id === downloaded.id
              ? { ...entry, ...downloaded }
              : notHere(entry),
          );
        // One the list left out (it couldn't be reached then) joins it now.
        return current.some(({ id }) => id === downloaded.id)
          ? next
          : [...next, downloaded];
      });
      // A pasted URL may be a listed world's: it goes by that world's id.
      setWorldId(downloaded.id);
      setCast(new Set(downloaded.defaultCast));
      setPlayAs(downloaded.defaultUserCharacter ?? OBSERVER);
    } else {
      // Back to choosing one, the same one too.
      setWorldId(file ? FROM_FILE : null);
      const failure = unsent ?? (body?.error === undefined ? null : body);
      if (failure?.about?.problem === "set-up") {
        setElsewhere("set-up");
        return;
      }
      setWorldError(
        failure?.about?.problem === "replaced"
          ? { text: fileError(failure) }
          : {
              title: t(
                file ? "world.openFailedTitle" : "world.downloadFailedTitle",
              ),
              text: failure
                ? fileError(failure)
                : t("errors.downloadFailed", { title: option.title }),
            },
      );
    }
  };

  const chooseWorld = (id: string) => {
    if (id === REPO || id === FROM_FILE) {
      if (downloading) return;
      setWorldId(id);
      setWorldError(null);
      return;
    }
    const option = worlds.find((entry) => entry.id === id);
    if (!option || id === worldId) return;
    if (downloading) {
      setPendingSwitch(id);
      return;
    }
    void startWorld(option);
  };

  /**
   * A world nobody listed, at an address or in a file: a card for it while it
   * comes in, kept if it does.
   */
  const fromElsewhere = async (id: string, title: string, file?: File) => {
    const option: WorldOption = {
      id,
      downloaded: false,
      title,
      description: "",
      systemAgent: "",
      characters: [],
      groups: [],
      defaultCast: [],
    };
    setWorlds((current) => [
      ...current.filter((entry) => entry.id !== id),
      option,
    ]);
    await startWorld(option, file);
    setWorlds((current) =>
      current.filter((entry) => entry.id !== id || entry.downloaded),
    );
  };
  const fromRepo = (url: string) => fromElsewhere(url, url);

  // A world picked before the guide opens on its own, downloading while the
  // intro plays.
  useEffect(() => {
    const id = status.preset;
    if (!id) return;
    const listed = status.worlds.find((entry) => entry.id === id);
    if (listed) void startWorld(listed);
    else if (/^https:\/\/\S+$/.test(id)) void fromRepo(id);
    // Once a mount, on the status the page was served with. A development
    // build mounts twice, and the second start replaces the first.
  }, []);

  const confirmSwitch = async () => {
    const nextId = pendingSwitch;
    setPendingSwitch(null);
    const option = nextId ? worlds.find((entry) => entry.id === nextId) : null;
    if (!option) return;
    downloadAbort.current?.abort();
    downloadAbort.current = null;
    setDownloading(false);
    await fetch("/setup/world", { method: "DELETE" }).catch(() => null);
    await startWorld(option);
  };

  const goTo = (id: StepId) => {
    setError(null);
    setActiveStep(id);
  };

  const goBack = () => {
    const prev = steps[stepIndex - 1];
    if (prev) goTo(prev);
  };

  const goNext = () => {
    if (!canAdvance) return;
    const next = steps[stepIndex + 1];
    if (!next) return;
    // The picked world's cover flies from its card to fill the screen, holds,
    // then dissolves into the next step.
    if (
      activeStep !== "world" ||
      !world?.cover ||
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      goTo(next);
      return;
    }
    withTransition(() => setRevealing(true));
    revealTimer.current = window.setTimeout(
      () =>
        withTransition(() => {
          setRevealing(false);
          goTo(next);
        }),
      REVEAL_MS,
    );
  };

  const submit = async () => {
    if (!world || submitting) return;
    const typed = provider && !skipKey ? key.trim() : "";
    if (!status.savedKey && !skipKey && !typed) {
      setError(t("errors.keyRequired"));
      return;
    }
    setError(null);
    setSubmitting(true);
    const response = await fetch("/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        world: world.id,
        cast: [...cast],
        ...(world.file ? { file: world.file.commit, trusted } : {}),
        ...(pickingCast && playAs !== OBSERVER ? { play: playAs } : {}),
        ...(provider && typed
          ? { key: { provider: provider.id, value: typed } }
          : {}),
      }),
    }).catch(() => null);
    setSubmitting(false);
    if (response?.ok) {
      setStarting(true);
      return;
    }
    const failure = (await response
      ?.json()
      .catch(() => null)) as FileFailure | null;
    if (failure?.about?.problem === "replaced") {
      // What this page showed is gone, so back to choosing one.
      setWorlds((current) =>
        current.filter(({ id }) => id !== FILE_ID).map(notHere),
      );
      setWorldId(world.file ? FROM_FILE : null);
      setWorldError({ text: fileError(failure) });
      goTo("world");
    } else if (failure?.about?.problem === "set-up") setElsewhere("set-up");
    else
      setError(failure?.error ? fileError(failure) : t("errors.setupFailed"));
  };

  const stepMotion =
    direction === "forward"
      ? "motion-safe:animate-ui-step-forward"
      : direction === "back"
        ? "motion-safe:animate-ui-step-back"
        : "";

  if (!introDone)
    return <Intro onDone={() => withTransition(() => setIntroDone(true))} />;

  // It may still be starting, which a reload would show as a server gone.
  if (elsewhere === "opening")
    return <Starting paused={false} systemAgent={null} keyless={false} />;

  if (starting && world)
    return (
      <Starting
        paused={pickingCast || Boolean(world.file)}
        // A file's console is somebody only if its maker is trusted.
        systemAgent={world.file && !trusted ? "console" : world.systemAgent}
        keyless={!status.savedKey && skipKey}
      />
    );

  return (
    <main className="relative flex min-h-dvh flex-col bg-ui-ground text-ui-ink">
      {revealing && world?.cover ? (
        // The picked cover, flown from its card to fill the screen.
        <img
          src={world.cover}
          alt=""
          style={COVER_TRANSITION}
          className="fixed inset-0 z-5 size-full object-cover"
        />
      ) : null}
      <nav
        aria-label={t("stepsNavLabel")}
        className="sticky top-0 z-10 grid auto-cols-fr grid-flow-col gap-3 bg-ui-ground px-4 pt-4 pb-2 sm:gap-6 sm:px-8 sm:pt-5"
      >
        {steps.map((step, index) => {
          const current = index === stepIndex;
          const done = index < stepIndex;
          const reachable = done && !downloading && !submitting;
          return (
            <Button
              key={step}
              tone="ghost"
              disabled={!reachable && !current}
              aria-current={current ? "step" : undefined}
              data-on={current || done || undefined}
              onClick={() => {
                if (reachable) goTo(step);
              }}
              className={cx(
                "h-auto min-w-0 flex-col gap-2 rounded-none bg-transparent px-0 font-mono text-xs font-medium text-ui-soft/60 before:h-0.5 before:w-full before:rounded-full before:bg-ui-line before:transition-colors hover:bg-transparent active:scale-100 data-[disabled]:opacity-100 data-[on]:text-ui-ink data-[on]:before:bg-ui-primary sm:text-sm",
                current && "text-ui-primary data-[on]:text-ui-primary",
              )}
            >
              <span className="flex items-center gap-1">
                {done ? (
                  <CheckIcon aria-hidden className="size-3" strokeWidth={3} />
                ) : null}
                {t(`steps.${step}`)}
              </span>
            </Button>
          );
        })}
      </nav>
      <div
        key={activeStep}
        className={cx(
          "flex min-h-0 flex-1 flex-col gap-5 px-4 py-6 sm:px-12 sm:py-10",
          stepMotion,
        )}
      >
        {activeStep === "world" && !revealing ? (
          <>
            <WorldPicker
              worlds={worlds}
              value={worldId}
              onValueChange={chooseWorld}
              onRepo={(url) => void fromRepo(url)}
              onFile={(file) =>
                void fromElsewhere(
                  FILE_ID,
                  file.name.replace(/\.kazusa$/i, ""),
                  file,
                )
              }
              disabled={submitting}
              download={
                downloading && world
                  ? {
                      title: world.title,
                      opening: world.id === FILE_ID,
                      progress: downloadProgress,
                    }
                  : undefined
              }
            />
            {world?.file ? (
              <OpenedFile
                file={world.file}
                trusted={trusted}
                onTrustedChange={setTrusted}
                disabled={submitting}
              />
            ) : null}
            {worldError ? (
              <div className="mx-auto w-full max-w-md">
                <Callout tone="danger" title={worldError.title}>
                  {worldError.text}
                </Callout>
              </div>
            ) : null}
            <AlertDialog
              open={Boolean(switchingTo)}
              onOpenChange={(open) => {
                if (!open) setPendingSwitch(null);
              }}
            >
              <AlertPanel
                title={t("world.switchTitle")}
                description={
                  world && switchingTo
                    ? t(
                        world.id === FILE_ID
                          ? "world.switchFileDescription"
                          : "world.switchDescription",
                        {
                          current: world.title,
                          next: switchingTo.title,
                        },
                      )
                    : t("world.switchFallbackDescription")
                }
                onConfirm={() => void confirmSwitch()}
              />
            </AlertDialog>
          </>
        ) : null}

        {activeStep === "cast" && world && pickingCast ? (
          <div className="relative isolate mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-4">
            {revealed !== world.id ? (
              <CastReveal
                cast={world.characters.filter(({ id }) => cast.has(id))}
                onDone={() => setRevealed(world.id)}
              />
            ) : null}
            <header className="flex shrink-0 flex-col gap-2">
              <h1 className={STORY_TITLE}>{t("cast.title")}</h1>
              <p className="text-center text-sm text-ui-soft">
                {t("cast.subtitle")}
              </p>
            </header>
            <div className="flex h-[min(58dvh,38rem)] min-h-80 flex-col">
              <CastPicker
                characters={world.characters}
                groupNames={world.groupNames ?? {}}
                recommended={world.defaultCast}
                locked={
                  world.characters.some(({ id }) => id === world.systemAgent)
                    ? [world.systemAgent]
                    : []
                }
                cast={cast}
                onChange={setCast}
              />
            </div>
          </div>
        ) : null}

        {activeStep === "play" && world && pickingCast ? (
          <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-4">
            <h1 className={STORY_TITLE}>{t("play.title")}</h1>
            <div className="flex h-[min(58dvh,38rem)] min-h-80 flex-col">
              <PlayAsPicker world={world} value={playAs} onChange={setPlayAs} />
            </div>
          </div>
        ) : null}

        {activeStep === "keys" ? (
          <div className="m-auto flex w-full max-w-xl flex-col gap-5">
            <h1 className={STORY_TITLE}>{t("keys.title")}</h1>
            <div className="flex flex-col gap-3">
              {skipKey || !provider ? null : (
                <>
                  <RadioList
                    label={t("keys.providerLabel")}
                    className="sm:grid sm:grid-cols-2"
                    value={providerId}
                    onValueChange={(next) => {
                      setProviderId(next);
                      setError(null);
                    }}
                  >
                    {status.providers.map((option) => (
                      <RadioOption
                        key={option.id}
                        className="inset-ring inset-ring-ui-line"
                        value={option.id}
                        label={option.label}
                        leading={
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ui-surface text-ui-ink inset-ring inset-ring-ui-line">
                            <ProviderLogo
                              provider={option.id}
                              className="size-4"
                            />
                          </span>
                        }
                      />
                    ))}
                  </RadioList>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submit();
                    }}
                  >
                    <PasswordField
                      label={t("keys.apiKeyLabel", {
                        provider: provider.label,
                      })}
                      placeholder={t("keys.apiKeyPlaceholder")}
                      value={key}
                      error={error ?? undefined}
                      onValueChange={(next) => {
                        setKey(next);
                        setError(null);
                      }}
                      description={
                        provider.keysUrl ? (
                          <a
                            className="font-semibold text-ui-primary underline underline-offset-2"
                            href={provider.keysUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {t("keys.getKey", { provider: provider.label })}
                          </a>
                        ) : undefined
                      }
                    />
                  </form>
                </>
              )}
              {skipKey ? <NoKeyWarning /> : null}
              {skipKey && error ? (
                <Callout tone="danger">{error}</Callout>
              ) : null}
              <div className="flex justify-center pt-1">
                <Button
                  tone="link"
                  onClick={() => {
                    setSkipKey(!skipKey);
                    setError(null);
                  }}
                >
                  {skipKey ? t("keys.addKeyInstead") : t("keys.skipForNow")}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <footer className="sticky bottom-0 flex flex-col items-center gap-2 bg-ui-ground px-4 pt-3 pb-6 sm:pb-8">
        {activeStep === "cast" && pickingCast ? (
          <span className="text-sm text-ui-soft tabular-nums">
            {t("cast.selectedCount", { count: cast.size })}
          </span>
        ) : null}
        {/* With a key saved already, Start is on a step that shows no error of
            its own. */}
        {isLast && activeStep !== "keys" && error ? (
          <Callout tone="danger">{error}</Callout>
        ) : null}
        {elsewhere ? (
          <div className="w-full max-w-md">
            <Callout
              title={t("errors.alreadySetUp")}
              action={
                <Button
                  size="sm"
                  tone="primary"
                  onClick={() => setElsewhere("opening")}
                >
                  {t("actions.openIt")}
                </Button>
              }
            />
          </div>
        ) : (
          <div className="flex items-center gap-3">
            {!isFirst ? (
              <Button tone="ghost" disabled={submitting} onClick={goBack}>
                <span aria-hidden>←</span> {t("actions.back")}
              </Button>
            ) : null}
            {!isLast ? (
              <Button
                tone="primary"
                disabled={!canAdvance}
                pending={downloading}
                onClick={goNext}
                className="min-w-40"
              >
                {t("actions.continue")} <span aria-hidden>→</span>
              </Button>
            ) : (
              <Button
                tone="primary"
                disabled={!canAdvance}
                pending={submitting}
                onClick={() => void submit()}
                className="min-w-40"
              >
                {t("actions.start")}
              </Button>
            )}
          </div>
        )}
      </footer>
    </main>
  );
}
