"use client";

import { flushSync } from "react-dom";
import { ExpandWorldCard } from "@/components/ui/skiper-ui/skiper52";
import ShapeWaves, { WAVE_GLYPHS } from "@/components/ShapeWaves";
import SplitText from "@/components/SplitText";
import TextType from "@/components/TextType";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { CastPicker } from "./cast-picker";
import { OBSERVER, PlayAsPicker } from "./play-as-picker";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "@fontsource/m-plus-rounded-1c/latin-400.css";
import "@fontsource/m-plus-rounded-1c/latin-500.css";
import "@fontsource/m-plus-rounded-1c/latin-700.css";
import "./story.css";
import { DownloadProgress } from "./download-progress";
import { SetupFrame } from "./setup-frame";
import { WorldDepthCover } from "./world-depth-cover";
import {
  WORLD_LOADING_TITLE,
  WorldLoadingGlitch,
} from "./world-loading-glitch";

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
const SLOW_START_MS = 180_000;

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
 * Wait for the Gateway to open the welcome chat before navigating to it.
 * Players without a model key land in Model settings.
 */
function Starting({
  configured,
  systemAgent,
  keyless,
  revealOnMount,
}: {
  configured: boolean;
  systemAgent: string;
  keyless: boolean;
  revealOnMount: boolean;
}) {
  const { data } = useSWR(configured ? chatsKey() : null, fetchChats, {
    refreshInterval: START_POLL_MS,
    errorRetryInterval: START_POLL_MS,
    dedupingInterval: START_POLL_MS,
    revalidateOnFocus: false,
  });
  const answered = Boolean(data);
  const [slow, setSlow] = useState(false);
  const chatId = data?.chats.find(
    ({ type, members }) => type === "direct" && members.includes(systemAgent),
  )?.id;

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!answered) return;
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
    <div
      className="world-wait"
      data-reveal-on-mount={revealOnMount || undefined}
    >
      <WorldLoadingGlitch />
      <div className="world-wait-help" role="status">
        {slow && (
          <p>
            This is taking longer than expected. Check Kazusa&apos;s terminal
            window.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The first thing a new player sees. It only ever asks what's still missing, so
 * reloading or restarting partway is harmless (`lib/setup/setup.ts`).
 */
const pickerTitlePrefix = "Start exploring from ";
function pickerWorldName(world: WorldOption): string {
  return (
    world.coverAppearance?.heading ??
    world.coverAppearance?.label ??
    world.title
  );
}

function PickerTitle({
  target,
  candidates,
}: {
  target: string;
  candidates: readonly string[];
}) {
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
      aria-label={pickerTitlePrefix + target}
    >
      {candidates.map((name) => (
        <span
          key={name}
          className="picker-size-reference"
          aria-hidden="true"
          data-text={pickerTitlePrefix + name + "_"}
        />
      ))}
      <span aria-hidden="true">
        {pickerTitlePrefix}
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

const setupSteps: readonly StepMeta[] = [
  { id: "world", short: "World" },
  { id: "cast", short: "Characters" },
  { id: "play", short: "Your role" },
  { id: "keys", short: "Model" },
];

function SetupSteps({
  showCastSteps,
  current,
  locked,
  onNavigate,
}: {
  showCastSteps: boolean;
  current: StepId;
  locked: boolean;
  onNavigate: (step: StepId) => void;
}) {
  const currentIndex = setupSteps.findIndex(({ id }) => id === current);
  return (
    <nav
      className="story-steps"
      aria-label="Setup steps"
      data-cast={showCastSteps || undefined}
    >
      {setupSteps.map(({ id, short }, index) => {
        const middle = id === "cast" || id === "play";
        const hidden = middle && !showCastSteps;
        const done = !hidden && index < currentIndex;
        return (
          <button
            key={id}
            type="button"
            aria-current={id === current ? "step" : undefined}
            aria-hidden={hidden || undefined}
            data-middle={middle || undefined}
            data-complete={done || undefined}
            disabled={!done || locked}
            onClick={() => onNavigate(id)}
          >
            <span>
              {done && (
                <CheckIcon aria-hidden="true" size={14} strokeWidth={3} />
              )}
              {short}
            </span>
          </button>
        );
      })}
    </nav>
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
  const [coverRipple, setCoverRipple] = useState<{
    worldId: string;
    x: number;
    y: number;
  }>();
  const rippleCover = (
    worldId: string,
    card: HTMLElement,
    point?: { clientX: number; clientY: number },
  ) => {
    const bounds = card.getBoundingClientRect();
    setCoverRipple({
      worldId,
      ...(point && bounds.width && bounds.height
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
        : { x: 0.5, y: 0.5 }),
    });
  };
  const [hoveredWorld, setHoveredWorld] = useState<string | null>(null);
  const [focusedWorld, setFocusedWorld] = useState<string | null>(null);
  const previewWorld = hoveredWorld ?? focusedWorld;
  const worldGrid = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState<DOMRect>();
  const [worldId, setWorldId] = useState<string | null>(null);
  const [castDraft, setCastDraft] = useState<ReadonlySet<string>>();
  const seenCastWorlds = useRef(new Set<string>());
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
  const submitInFlight = useRef(false);
  const [starting, setStarting] = useState(false);
  const building = submitting || starting;
  const revealOnMount = useRef(true);

  // A world is downloaded when picked, which fills in its cast.
  const [worlds, setWorlds] = useState(status.worlds);
  const [downloading, setDownloading] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [worldError, setWorldError] = useState<string | null>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const downloadProgress = useSetupDownload(downloading);
  const world = worlds.find(({ id }) => id === worldId);
  const previewedWorld = worlds.find(({ id }) => id === previewWorld);
  const displayedWorld = previewedWorld ?? world;
  const description = displayedWorld?.description;
  const switchingTo = worlds.find(({ id }) => id === pendingSwitch);
  const pickingCast = Boolean(world?.characters.length);
  const showCastSteps =
    pickingCast ||
    Boolean(
      world && !world.downloaded && !world.bundled && world.id !== "starter",
    );
  const cast = castDraft ?? new Set(world?.defaultCast);
  const role = playAs ?? world?.defaultUserCharacter ?? OBSERVER;
  const cover = world?.coverTransitionUrl ?? world?.coverUrl;

  const steps = pickingCast
    ? setupSteps
    : setupSteps.filter(({ id }) => id === "world" || id === "keys");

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

  const canAdvance = Boolean(world?.downloaded) && !downloading && !revealing;
  const canStart =
    canAdvance &&
    Boolean(status.savedKey || skipKey || (provider && key.trim()));

  const toggleSkipKey = () => {
    setProviderId(null);
    setKey("");
    setError(null);
    setSkipKey(!skipKey);
  };

  const startWorld = async (option: WorldOption) => {
    setWorldId(option.id);
    if (option.id !== worldId) {
      setCastDraft(undefined);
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
            ? {
                ...downloaded,
                description: downloaded.description || entry.description,
                coverAppearance: downloaded.coverAppearance
                  ? { ...entry.coverAppearance, ...downloaded.coverAppearance }
                  : entry.coverAppearance,
                coverUrl: downloaded.coverUrl ?? entry.coverUrl,
                coverHoverUrl: downloaded.coverHoverUrl ?? entry.coverHoverUrl,
                coverTransitionUrl:
                  downloaded.coverTransitionUrl ?? entry.coverTransitionUrl,
              }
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

  const goBack = (id: StepId) => {
    setAnimateCast(false);
    goTo(id);
  };
  const previousStep = steps[stepIndex - 1];
  const backButton = previousStep && (
    <Button tone="ghost" onClick={() => goBack(previousStep.id)}>
      ← Back
    </Button>
  );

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
    if (!world || !canStart || submitInFlight.current) return;
    submitInFlight.current = true;
    const typed = provider && !skipKey ? key.trim() : "";
    setError(null);
    try {
      let dissolveFinished: Promise<void> | undefined;
      const useViewTransition =
        Boolean(document.startViewTransition) &&
        CSS.supports("selector(:active-view-transition-type(world-loading))") &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      revealOnMount.current = !useViewTransition;
      if (useViewTransition) {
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
          cast: pickingCast ? [...cast] : [],
          ...(pickingCast && role !== OBSERVER ? { play: role } : {}),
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
    } catch {
      setError("Setup failed. Check the terminal.");
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  if (line)
    return (
      <SetupFrame story dark>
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
                  pauseDuration={2500}
                  deletingSpeed={15}
                  deleteMode="backspace"
                  typeEffect="fade"
                  mistakes={0}
                  cursorCharacter="_"
                  cursorStyle="character"
                  cursorGlide
                  showCursor
                  cursorBlinkDuration={0.55}
                  loop={beat < entrance.length - 1}
                  variableSpeed={{ min: 15, max: 60 }}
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
      headerEnd={
        building ? null : (
          <SetupSteps
            showCastSteps={showCastSteps}
            current={activeStep}
            locked={downloading || revealing}
            onNavigate={goBack}
          />
        )
      }
    >
      <div className="sr-only" role="status">
        {building && world ? WORLD_LOADING_TITLE + "..." : ""}
      </div>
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
          revealOnMount={revealOnMount.current}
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
                    displayedWorld ? pickerWorldName(displayedWorld) : "a world"
                  }
                  candidates={[
                    ...new Set(["a world", ...worlds.map(pickerWorldName)]),
                  ]}
                />
                <div
                  ref={worldGrid}
                  role="group"
                  aria-label="World"
                  className="story-worlds"
                >
                  {worlds.map((option) => {
                    const appearance = option.coverAppearance;
                    const artwork = option.coverUrl;
                    const effect =
                      appearance?.effect ??
                      (option.coverHoverUrl ? "hover-image" : "still");
                    const ripple = effect === "ripple";
                    const hoverArtwork =
                      effect === "hover-image"
                        ? option.coverHoverUrl
                        : undefined;
                    const expanded = (previewWorld ?? worldId) === option.id;
                    const label = appearance?.label ?? option.title;
                    const showingProgress =
                      downloading && option.id === worldId;
                    return (
                      <ExpandWorldCard
                        expanded={expanded}
                        overlay={
                          showingProgress && (
                            <div
                              className="card-progress"
                              style={
                                {
                                  "--shade-start": appearance?.shadeStart,
                                  "--shade-end": appearance?.shadeEnd,
                                } as React.CSSProperties
                              }
                            >
                              <DownloadProgress
                                title={label}
                                download={downloadProgress}
                              />
                            </div>
                          )
                        }
                        data-world-glow={expanded || undefined}
                        onPointerEnter={(event) => {
                          if (event.pointerType === "touch") return;
                          setHoveredWorld(option.id);
                          if (ripple)
                            rippleCover(option.id, event.currentTarget, event);
                        }}
                        onPointerLeave={() => setHoveredWorld(null)}
                        onFocus={(event) => {
                          if (event.currentTarget.matches(":focus-visible")) {
                            setFocusedWorld(option.id);
                            if (ripple)
                              rippleCover(option.id, event.currentTarget);
                          }
                        }}
                        onBlur={() => setFocusedWorld(null)}
                        key={option.id}
                        type="button"
                        className="story-world"
                        data-world={option.id}
                        style={
                          {
                            "--world-glow": appearance?.glow,
                            "--world-hover-glow": appearance?.hoverGlow,
                            "--wave-background": appearance?.background,
                          } as React.CSSProperties
                        }
                        aria-label={label}
                        aria-pressed={option.id === worldId}
                        onClick={(event) => {
                          if (ripple)
                            rippleCover(
                              option.id,
                              event.currentTarget,
                              event.detail ? event : undefined,
                            );
                          chooseWorld(option.id);
                        }}
                      >
                        <div className="world-cover">
                          {ripple ? (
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
                                <span>{appearance?.text}</span>
                              </div>
                              <ShapeWaves
                                text={appearance?.text ?? ""}
                                fontFamily={
                                  'Geist, "Geist Sans", system-ui, sans-serif'
                                }
                                fontWeight={500}
                                textSize={0.6}
                                textWidth={0.7}
                                shapes="glyphs"
                                cellSize={7}
                                dotSize={0.68}
                                color="#ffffff"
                                hoverColor={appearance?.accent ?? "#63f0f5"}
                                backgroundColor={
                                  appearance?.background ?? "#081521"
                                }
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
                                ripple={
                                  coverRipple?.worldId === option.id
                                    ? coverRipple
                                    : undefined
                                }
                                onError={undefined}
                              />
                            </>
                          ) : artwork ? (
                            <>
                              {effect === "parallax" ? (
                                <WorldDepthCover
                                  src={artwork}
                                  worldId={option.id}
                                  strength={appearance?.strength}
                                  previewing={previewWorld === option.id}
                                  hovered={hoveredWorld === option.id}
                                />
                              ) : (
                                <img src={artwork} alt="" />
                              )}
                              {hoverArtwork && (
                                <img
                                  className="world-hover-cover"
                                  src={hoverArtwork}
                                  alt=""
                                />
                              )}
                            </>
                          ) : null}
                        </div>
                        {!showingProgress &&
                        !option.bundled &&
                        option.downloaded ? (
                          <span className="world-ready">Ready</span>
                        ) : null}
                        <span className="world-name">{label}</span>
                      </ExpandWorldCard>
                    );
                  })}
                </div>
                <div className="world-description">
                  {worlds.map((option) => (
                    <span
                      key={option.id}
                      className="picker-size-reference"
                      aria-hidden="true"
                      data-text={option.description}
                    />
                  ))}
                  {description && (
                    <SplitText
                      key={description}
                      text={description}
                      tag="div"
                      splitType="words"
                      trigger="load"
                      effect="fade"
                      duration={0.22}
                      delay={55}
                    />
                  )}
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
                      setHoveredWorld(null);
                      setFocusedWorld(null);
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

            {(activeStep === "cast" || activeStep === "play") &&
            world &&
            pickingCast ? (
              <div
                className="story-cast grid content-center gap-5 text-center"
                data-enter={(activeStep === "cast" && animateCast) || undefined}
              >
                <header className="cast-heading">
                  <h1 className="story-title">
                    {activeStep === "cast"
                      ? "Who starts active"
                      : "Choose your role"}
                  </h1>
                  <p
                    aria-hidden={activeStep === "play"}
                    className={activeStep === "play" ? "invisible" : undefined}
                  >
                    You can customize the cast later in Settings.
                  </p>
                </header>
                <div className="relative z-10 mx-auto flex h-[min(58dvh,38rem)] w-full max-w-4xl flex-col text-left">
                  {activeStep === "cast" ? (
                    <CastPicker
                      world={world}
                      cast={cast}
                      onChange={setCastDraft}
                      seenWorlds={seenCastWorlds.current}
                    />
                  ) : (
                    <PlayAsPicker
                      world={world}
                      value={role}
                      onChange={setPlayAs}
                    />
                  )}
                </div>
              </div>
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
                  </div>
                )}
                {error && (status.savedKey || skipKey) ? (
                  <Callout tone="danger">{error}</Callout>
                ) : null}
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
                </div>
              </div>
            ) : null}
          </div>

          <footer className="story-footer">
            <div className="story-actions">
              {backButton}
              {activeStep === "keys" ? (
                <SetupAction
                  disabled={!canStart}
                  pending={submitting}
                  onClick={() => void submit()}
                >
                  Start
                </SetupAction>
              ) : (
                <SetupAction
                  disabled={!canAdvance}
                  pending={downloading}
                  onClick={goNext}
                >
                  Continue →
                </SetupAction>
              )}
            </div>
          </footer>
        </>
      )}
    </SetupFrame>
  );
}
