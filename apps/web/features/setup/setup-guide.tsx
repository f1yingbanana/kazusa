"use client";

import { flushSync } from "react-dom";
import { ExpandWorldCard } from "@/components/ui/skiper-ui/skiper52";
import ShapeWaves, { WAVE_GLYPHS } from "@/components/ShapeWaves";
import TextType from "@/components/TextType";
import { TriangleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { useSetupDownload } from "@/hooks/use-setup-download";
import type { SetupStatus, WorldOption } from "@/lib/setup/setup";
import { chatsKey } from "@/lib/source/chats/cache";
import { fetchChats } from "@/lib/source/chats/http";
import { Button } from "@/ui/button";
import { SetupAction } from "./setup-action";
import { AlertDialog, AlertPanel } from "@/ui/dialog";
import { PasswordField } from "@/ui/field";
import { ProviderLogo } from "@/ui/provider-logo";
import { RadioList, RadioOption } from "@/ui/radio-list";
import { Callout } from "@/ui/settings";
import { StartingGroups, StoryRoles } from "./story-choices";
import {
  OBSERVER,
  startingGroups,
  worldCover,
  type StartingGroup,
} from "./presets";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/m-plus-rounded-1c/latin-400.css";
import "@fontsource/m-plus-rounded-1c/latin-500.css";
import "@fontsource/m-plus-rounded-1c/latin-700.css";
import "./story.css";
import { DownloadProgress } from "./download-progress";
import { SetupFrame } from "./setup-frame";
import { WorldLoadingGlitch } from "./world-loading-glitch";

const entrance = [
  { text: "Welcome to Kazusa..", duration: 1670 },
  {
    text: "create living worlds where AI characters make their own moves.",
    duration: 3070,
  },
  { text: "Start exploring from a world", duration: 1880 },
];

/**
 * How long to wait for a welcome once the Gateway answers: a world may have
 * none.
 */
const WELCOME_WAIT_MS = 5_000;
const START_POLL_MS = 1_000;

type StepId = "world" | "cast" | "play" | "keys";

interface StepMeta {
  readonly id: StepId;
  readonly short: string;
}

/**
 * Starting with no key is allowed: the world is there to look at, and any
 * provider can be connected from Settings later. What doesn't work until then
 * is said plainly.
 */
function NoKeyWarning() {
  return (
    <Callout
      tone="info"
      icon={<TriangleAlertIcon />}
      title="Characters can't think yet"
    >
      <div className="flex flex-col gap-2">
        <p>
          Until a provider has a key, nobody can reply or act, the admin
          included. You&apos;ll land in Settings, under Models: paste a key for
          any provider there, and its models are ready at once.
        </p>
        <p>
          Decisions and memory search use whichever of your providers offers
          them, such as OpenRP or OpenRouter. Without one, characters react to
          everything (slower, and it costs more) and remember by keywords only.
        </p>
      </div>
    </Callout>
  );
}

/**
 * Populated worlds open on the paused world. For the starter, wait for the
 * system agent's chat. The welcome opens that chat as the Gateway starts, so
 * wait for it: a chat opened first would be an empty draft beside it. Without a
 * key nobody could answer there, so it lands where keys go.
 */
function Starting({
  configured,
  paused,
  systemAgent,
  keyless,
}: {
  configured: boolean;
  paused: boolean;
  systemAgent: string;
  keyless: boolean;
}) {
  const { data } = useSWR(configured ? chatsKey() : null, fetchChats, {
    refreshInterval: START_POLL_MS,
    errorRetryInterval: START_POLL_MS,
    dedupingInterval: START_POLL_MS,
    revalidateOnFocus: false,
  });
  const answered = Boolean(data);
  const chatId = data?.chats.find(
    ({ type, members }) => type === "direct" && members.includes(systemAgent),
  )?.id;

  useEffect(() => {
    if (!answered) return;
    if (keyless) {
      window.location.assign("/?view=settings&settings.tab=models");
      return;
    }
    if (paused) {
      window.location.assign("/?view=world");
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
  }, [answered, chatId, keyless, paused, systemAgent]);

  return (
    <div role="status" aria-busy="true" className="world-wait">
      <WorldLoadingGlitch />
    </div>
  );
}

/**
 * The first thing a new player sees. It only ever asks what's still missing, so
 * reloading or restarting partway is harmless (`lib/setup/setup.ts`).
 */
function PickerTitle({ target }: { target: string }) {
  const [shown, setShown] = useState("a world");
  const previous = useRef("a world");
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    const run = () => {
      window.clearTimeout(timer);
      let deleting = previous.current !== target;
      const tick = () => {
        if (media?.matches) {
          previous.current = target;
          setShown(target);
          return;
        }
        if (previous.current === target) return;
        if (!previous.current.length) deleting = false;
        timer = window.setTimeout(
          () => {
            previous.current = deleting
              ? previous.current.slice(0, -1)
              : target.slice(0, previous.current.length + 1);
            setShown(previous.current);
            tick();
          },
          deleting ? 35 : 40 + Math.random() * 130,
        );
      };
      tick();
    };
    run();
    media?.addEventListener?.("change", run);
    return () => {
      window.clearTimeout(timer);
      media?.removeEventListener?.("change", run);
    };
  }, [target]);
  return (
    <h1
      className="story-title text-center"
      aria-label={`Start exploring from ${target}`}
    >
      <span aria-hidden="true">
        Start exploring from{" "}
        {Array.from(shown).map((letter, index) => (
          <span className="picker-letter" key={index + letter}>
            {letter}
          </span>
        ))}
        <span className="picker-caret">_</span>
      </span>
    </h1>
  );
}

function SetupProgress({ percent }: { percent: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Setup progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      className="story-progress"
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

export function SetupGuide({ status }: { status: SetupStatus }) {
  const [beat, setBeat] = useState(0);
  const [waitingForHeading, setWaitingForHeading] = useState(false);
  const advanceIntro = useCallback(() => {
    const next = () => setBeat(beat + 1);
    if (
      beat === entrance.length - 1 &&
      document.startViewTransition &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const transition = document.startViewTransition(() => {
        flushSync(() => {
          setWaitingForHeading(true);
          next();
        });
      });
      const showCards = () => setWaitingForHeading(false);
      void transition.finished.then(showCards, showCards);
    } else {
      next();
    }
  }, [beat]);
  const line = entrance[beat];
  const [starterRipple, setStarterRipple] = useState<{
    x: number;
    y: number;
  }>();
  const rippleStarter = (
    card: HTMLElement,
    point?: { clientX: number; clientY: number },
  ) => {
    const bounds = card.getBoundingClientRect();
    setStarterRipple(
      point && bounds.width && bounds.height
        ? {
            x: Math.max(
              0,
              Math.min(1, (point.clientX - bounds.left) / bounds.width),
            ),
            y: Math.max(
              0,
              Math.min(1, (point.clientY - bounds.top) / bounds.height),
            ),
          }
        : { x: 0.5, y: 0.5 },
    );
  };
  const [previewWorld, setPreviewWorld] = useState<string | null>(null);
  const worldGrid = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState<DOMRect>();
  const [worldId, setWorldId] = useState<string | null>(null);
  const [groupName, setGroupName] = useState<string>();
  const [playAs, setPlayAs] = useState<string>();
  const [animateCast, setAnimateCast] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const revealTimer = useRef<number | undefined>(undefined);
  const providers = status.providers.filter(
    ({ id }) => id === "openrouter" || id === "openrp",
  );
  const [providerId, setProviderId] = useState<string | null>(null);
  const provider = providers.find(({ id }) => id === providerId);
  const [key, setKey] = useState("");
  const [skipKey, setSkipKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [starting, setStarting] = useState(false);
  const building = submitting || starting;

  // A world is downloaded when picked, which fills in its cast.
  const [worlds, setWorlds] = useState(status.worlds);
  const [downloading, setDownloading] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [worldError, setWorldError] = useState<string | null>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const downloadProgress = useSetupDownload(downloading);
  const world = worlds.find(({ id }) => id === worldId);
  const switchingTo = worlds.find(({ id }) => id === pendingSwitch);
  const pickingCast = Boolean(
    world && !world.bundled && world.id !== "starter",
  );
  const groups = useMemo(() => (world ? startingGroups(world) : []), [world]);
  const group = groups.find(({ name }) => name === groupName);
  const cover =
    world?.id === "elden-ring"
      ? "/onboarding/elden-background.jpeg"
      : world
        ? worldCover(world.id)
        : undefined;

  const steps = useMemo<readonly StepMeta[]>(
    () => [
      { id: "world", short: "World" },
      ...(pickingCast
        ? ([
            { id: "cast", short: "Characters" },
            { id: "play", short: "Play as" },
          ] as const)
        : []),
      { id: "keys", short: "Model" },
    ],
    [pickingCast],
  );

  useEffect(
    () => () => {
      downloadAbort.current?.abort();
      window.clearTimeout(revealTimer.current);
    },
    [],
  );

  const [activeStep, setActiveStep] = useState<StepId>("world");
  const stepIndex = Math.max(
    0,
    steps.findIndex((s) => s.id === activeStep),
  );
  const headingRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, [activeStep, line]);

  const isFirst = stepIndex === 0;
  const canAdvance =
    Boolean(world?.downloaded) &&
    !downloading &&
    !revealing &&
    (activeStep === "world" || !pickingCast || Boolean(group));
  const canStart =
    canAdvance &&
    Boolean(status.savedKey || skipKey || (provider && key.trim()));

  const toggleSkipKey = () => {
    setProviderId(null);
    setKey("");
    setError(null);
    setSkipKey(!skipKey);
  };

  const selectGroup = (next: StartingGroup) => {
    setGroupName(next.name);
    setPlayAs((previous) =>
      previous === OBSERVER || next.roles.some(({ id }) => id === previous)
        ? previous
        : (next.roles[0]?.id ?? OBSERVER),
    );
  };

  const startWorld = async (option: WorldOption) => {
    setWorldId(option.id);
    if (option.id !== worldId) {
      setGroupName(undefined);
      setPlayAs(undefined);
    }
    setWorldError(null);
    if (option.downloaded) return;
    downloadAbort.current?.abort();
    const controller = new AbortController();
    downloadAbort.current = controller;
    setDownloading(true);
    const response = await fetch("/setup/world", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: option.id }),
      signal: controller.signal,
    }).catch(() => null);
    if (downloadAbort.current === controller) {
      downloadAbort.current = null;
      setDownloading(false);
    }
    if (controller.signal.aborted) return;
    const body = (await response?.json().catch(() => null)) as
      (WorldOption & { error?: undefined }) | { error: string } | null;
    if (response?.ok && body && !body.error) {
      const downloaded = body as WorldOption;
      setWorlds((current) =>
        current.map((entry) =>
          entry.id === downloaded.id
            ? downloaded
            : entry.bundled || entry.id === "starter"
              ? entry
              : {
                  ...entry,
                  downloaded: false,
                  characters: [],
                  groups: [],
                  defaultCast: [],
                },
        ),
      );
    } else
      setWorldError(
        body?.error ?? `Couldn't download ${option.title}. Check the terminal.`,
      );
  };

  const chooseWorld = (id: string) => {
    const option = worlds.find((entry) => entry.id === id);
    if (!option || id === worldId || revealing) return;
    if (downloading) {
      setPendingSwitch(id);
      return;
    }
    void startWorld(option);
  };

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
    setAnimateCast(false);
    const prev = steps[stepIndex - 1];
    if (prev) goTo(prev.id);
  };

  const goNext = () => {
    if (!canAdvance) return;
    const next = steps[stepIndex + 1];
    if (!next) return;
    if (
      activeStep === "cast" &&
      next.id === "play" &&
      document.startViewTransition &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      document.startViewTransition(() => flushSync(() => goTo(next.id)));
      return;
    }
    if (
      activeStep !== "world" ||
      !cover ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      goTo(next.id);
      return;
    }
    setAnimateCast(true);
    setOrigin(
      worldGrid.current
        ?.querySelector('[aria-pressed="true"]')
        ?.getBoundingClientRect(),
    );
    setRevealing(true);
    revealTimer.current = window.setTimeout(() => {
      setRevealing(false);
      goTo(next.id);
    }, 2667);
  };

  const submit = async () => {
    if (!world || !canStart || submitting) return;
    const typed = provider && !skipKey ? key.trim() : "";
    setError(null);
    let dissolveFinished: Promise<void> | undefined;
    if (
      document.startViewTransition &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      const dissolve = document.startViewTransition({
        update: () => flushSync(() => setSubmitting(true)),
        types: ["world-loading"],
      });
      dissolveFinished = dissolve.finished.catch(() => {});
      await dissolve.updateCallbackDone;
    } else {
      setSubmitting(true);
    }
    const response = await fetch("/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        world: world.id,
        cast: group?.members.map(({ id }) => id) ?? [],
        ...(group?.roles.some(({ id }) => id === playAs)
          ? { play: playAs }
          : {}),
        ...(provider && typed
          ? { key: { provider: provider.id, value: typed } }
          : {}),
      }),
    }).catch(() => null);
    await dissolveFinished;
    if (response?.ok) setStarting(true);
    else
      setError(
        (
          (await response?.json().catch(() => null)) as {
            error?: string;
          } | null
        )?.error ?? "Setup failed. Check the terminal.",
      );
    setSubmitting(false);
  };

  if (line)
    return (
      <SetupFrame story dark headerEnd={<SetupProgress percent={6.25} />}>
        <div className="kazusa-splash">
          <iframe
            title="Interactive Kazusa logo"
            src="/onboarding/ascii-cat.html"
          />
          <div className="splash-logo-slot" aria-hidden="true" />
          <button
            type="button"
            className="story-intro story-title"
            aria-label="Advance introduction"
            onClick={advanceIntro}
          >
            <span key={beat} aria-live="polite">
              <span className="sr-only">{line.text}</span>
              <span
                className="intro-type"
                data-text={line.text}
                data-world-heading={beat === entrance.length - 1 || undefined}
                aria-hidden="true"
              >
                <TextType
                  text={line.text}
                  as="span"
                  typingSpeed={75}
                  pauseDuration={2500}
                  deletingSpeed={35}
                  deleteMode="backspace"
                  typeEffect="fade"
                  mistakes={0}
                  cursorCharacter="_"
                  cursorStyle="character"
                  cursorGlide
                  showCursor
                  cursorBlinkDuration={0.55}
                  loop={beat < entrance.length - 1}
                  variableSpeed={{ min: 40, max: 170 }}
                  onSentenceComplete={advanceIntro}
                />
              </span>
            </span>
          </button>
        </div>
      </SetupFrame>
    );

  return (
    <SetupFrame
      story
      dark
      back={
        !isFirst &&
        !building && (
          <Button tone="ghost" disabled={submitting} onClick={goBack}>
            ← Back
          </Button>
        )
      }
      headerEnd={
        <SetupProgress
          percent={
            building ? 100 : ((stepIndex + 1) / (steps.length + 1)) * 100
          }
        />
      }
    >
      {revealing && cover ? (
        <div className="story-reveal" aria-hidden="true">
          <img
            src={cover}
            alt=""
            style={
              origin
                ? ({
                    "--origin-top": origin.top + "px",
                    "--origin-left": origin.left + "px",
                    "--origin-width": origin.width + "px",
                    "--origin-height": origin.height + "px",
                  } as React.CSSProperties)
                : undefined
            }
          />
        </div>
      ) : null}
      {building && world ? (
        <Starting
          configured={starting}
          paused={pickingCast}
          systemAgent={world.systemAgent}
          keyless={!status.savedKey && skipKey}
        />
      ) : (
        <>
          <div
            key={activeStep}
            ref={headingRef}
            tabIndex={-1}
            inert={revealing}
            className="story-step flex min-h-0 flex-1 flex-col gap-5 outline-none"
          >
            {activeStep === "world" ? (
              <div
                className="story-picker flex flex-1 flex-col items-center justify-center gap-4"
                data-waiting-for-heading={waitingForHeading || undefined}
              >
                <PickerTitle
                  target={
                    (
                      {
                        "blue-archive": "Kivotos",
                        "genshin-impact": "Genshin Impact",
                        "elden-ring": "Elden Ring",
                        starter: "a new world",
                      } as Record<string, string>
                    )[previewWorld ?? worldId ?? ""] ??
                    worlds.find(
                      (option) => option.id === (previewWorld ?? worldId),
                    )?.title ??
                    "a world"
                  }
                />
                <div
                  ref={worldGrid}
                  role="group"
                  aria-label="World"
                  className="story-worlds"
                >
                  {worlds.map((option) => {
                    const starter = option.id === "starter";
                    const expanded = (previewWorld ?? worldId) === option.id;
                    const artwork =
                      option.id === "elden-ring"
                        ? "/onboarding/elden-rest.png"
                        : worldCover(option.id);
                    const label =
                      option.id === "blue-archive"
                        ? "Kivotos"
                        : option.id === "genshin-impact"
                          ? "Genshin Impact"
                          : option.title;
                    return (
                      <ExpandWorldCard
                        expanded={expanded}
                        data-world-glow={expanded || undefined}
                        onPointerEnter={(event) => {
                          if (event.pointerType === "touch") return;
                          setPreviewWorld(option.id);
                          if (starter)
                            rippleStarter(event.currentTarget, event);
                        }}
                        onPointerLeave={() => setPreviewWorld(null)}
                        onFocus={(event) => {
                          if (event.currentTarget.matches(":focus-visible")) {
                            setPreviewWorld(option.id);
                            if (starter) rippleStarter(event.currentTarget);
                          }
                        }}
                        onBlur={() => setPreviewWorld(null)}
                        key={option.id}
                        type="button"
                        className="story-world"
                        data-world={option.id}
                        aria-label={label}
                        aria-pressed={option.id === worldId}
                        onClick={(event) => {
                          if (starter)
                            rippleStarter(
                              event.currentTarget,
                              event.detail ? event : undefined,
                            );
                          chooseWorld(option.id);
                        }}
                      >
                        <div className="world-cover">
                          {starter ? (
                            <>
                              <div
                                className="starter-wave-fallback"
                                aria-hidden="true"
                              >
                                <span className="starter-wave-glyphs">
                                  {WAVE_GLYPHS.repeat(16)
                                    .concat("\n")
                                    .repeat(54)}
                                </span>
                                <span>[new]</span>
                              </div>
                              <ShapeWaves
                                text=" [new]"
                                fontFamily={
                                  'Geist, "Geist Sans", system-ui, sans-serif'
                                }
                                fontWeight={500}
                                textSize={0.6}
                                textWidth={0.7}
                                shapes="glyphs"
                                cellSize={7}
                                dotSize={0.68}
                                color="#afafaf"
                                hoverColor="#63f0f5"
                                backgroundColor="#081521"
                                speed={0.5}
                                scale={2.05}
                                contrast={1}
                                brightness={0.4}
                                flow={0}
                                direction={0}
                                fade={0}
                                interactive
                                splashRadius={40}
                                splashStrength={0.45}
                                glow={0.35}
                                intro={false}
                                introDuration={1.4}
                                paused={previewWorld !== option.id}
                                ripple={starterRipple}
                                onError={undefined}
                              />
                            </>
                          ) : artwork ? (
                            <img src={artwork} alt="" />
                          ) : null}
                        </div>
                        {downloading && option.id === worldId ? (
                          <div className="card-progress">
                            <DownloadProgress
                              title={label}
                              download={downloadProgress}
                            />
                          </div>
                        ) : null}
                        <span className="world-name">{label}</span>
                      </ExpandWorldCard>
                    );
                  })}
                </div>
                {worldError && world ? (
                  <Callout tone="danger" title="Download failed">
                    {worldError}
                    <Button tone="ghost" onClick={() => void startWorld(world)}>
                      Retry
                    </Button>
                  </Callout>
                ) : null}
                <AlertDialog
                  open={Boolean(switchingTo)}
                  onOpenChange={(open) => {
                    if (!open) {
                      setPendingSwitch(null);
                      setPreviewWorld(null);
                    }
                  }}
                >
                  <AlertPanel
                    title="Switch world?"
                    description={
                      world && switchingTo
                        ? `Downloading ${world.title} will stop, and we'll switch to ${switchingTo.title}.`
                        : "Current download will stop."
                    }
                    onConfirm={() => void confirmSwitch()}
                  />
                </AlertDialog>
              </div>
            ) : null}

            {activeStep === "cast" && world && pickingCast ? (
              <div
                className="story-cast grid content-center gap-5 text-center"
                data-enter={animateCast || undefined}
              >
                <header className="cast-heading">
                  <h1 className="story-title">Choose your starting cast</h1>
                  <p>You can customize the cast later in Settings.</p>
                </header>
                {groups.length ? (
                  <>
                    <StartingGroups
                      roster={world.characters}
                      groups={groups}
                      selected={group}
                      onSelect={selectGroup}
                    />
                    <div className="cast-continue relative z-10">
                      <SetupAction disabled={!canAdvance} onClick={goNext}>
                        Continue →
                      </SetupAction>
                    </div>
                  </>
                ) : (
                  <Callout tone="danger" title="Starting groups unavailable">
                    This world is missing characters required for setup. Go back
                    to choose another world.
                  </Callout>
                )}
              </div>
            ) : null}

            {activeStep === "play" && group ? (
              <StoryRoles
                group={group}
                value={playAs ?? OBSERVER}
                onChange={setPlayAs}
                onContinue={goNext}
                canAdvance={canAdvance}
              />
            ) : null}

            {activeStep === "keys" ? (
              <div className="provider-step m-auto flex w-full max-w-xl flex-col gap-5 py-6">
                <div className="flex shrink-0 flex-col gap-3 text-center">
                  <h1 className="story-title">
                    {status.savedKey
                      ? `Your ${status.savedKey.label} key is saved`
                      : "Connect a model provider"}
                  </h1>
                  {status.savedKey && (
                    <p className="text-sm leading-relaxed text-pretty text-ui-soft">
                      You are ready to start.
                    </p>
                  )}
                </div>
                {status.savedKey ? (
                  <Callout tone="info" title="Key ready">
                    {`Using your saved ${status.savedKey.label} key.`}
                  </Callout>
                ) : (
                  <div className="flex flex-col gap-3">
                    {skipKey ? null : (
                      <>
                        <RadioList
                          label="Model provider"
                          className="provider-options sm:grid sm:grid-cols-2"
                          value={providerId}
                          onValueChange={(next) => {
                            setProviderId(next);
                            setKey("");
                            setError(null);
                          }}
                        >
                          {providers.map((option) => (
                            <RadioOption
                              key={option.id}
                              value={option.id}
                              label={option.label}
                              className="story-option"
                              disabled={submitting}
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
                        {provider && (
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              void submit();
                            }}
                          >
                            <PasswordField
                              label={`${provider.label} API key`}
                              placeholder="Paste your key"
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
                                    Get your {provider.label} key
                                  </a>
                                ) : undefined
                              }
                            />
                          </form>
                        )}
                      </>
                    )}
                    {skipKey ? <NoKeyWarning /> : null}
                    {skipKey && error ? (
                      <Callout tone="danger">{error}</Callout>
                    ) : null}
                  </div>
                )}
                <div className="flex flex-col items-center gap-3">
                  {!status.savedKey && (
                    <Button
                      tone="link"
                      disabled={submitting}
                      onClick={toggleSkipKey}
                    >
                      {skipKey ? "Add a key instead" : "Skip for now"}
                    </Button>
                  )}
                  <SetupAction
                    disabled={!canStart}
                    pending={submitting}
                    onClick={() => void submit()}
                  >
                    Start
                  </SetupAction>
                </div>
              </div>
            ) : null}
          </div>

          {(activeStep === "world" || activeStep === "cast") && (
            <footer className="story-footer relative flex shrink-0 items-center justify-center gap-3 py-3">
              {activeStep === "world" && (
                <SetupAction
                  disabled={!canAdvance}
                  pending={downloading}
                  onClick={goNext}
                >
                  Continue →
                </SetupAction>
              )}
            </footer>
          )}
        </>
      )}
    </SetupFrame>
  );
}
