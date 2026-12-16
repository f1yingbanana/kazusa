"use client";

import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { withTransition } from "@/features/wiki/motion";
import { useSetupDownload } from "@/hooks/use-setup-download";
import type { SetupStatus, WorldOption } from "@/lib/setup/setup";
import { chatsKey } from "@/lib/source/chats/cache";
import { fetchChats } from "@/lib/source/chats/http";
import { Button } from "@/ui/button";
import { cx } from "@/ui/cx";
import { AlertDialog, AlertPanel } from "@/ui/dialog";
import { PasswordField } from "@/ui/field";
import { GlyphField } from "@/ui/glyph-field";
import { ProviderLogo } from "@/ui/provider-logo";
import { RadioList, RadioOption } from "@/ui/radio-list";
import { Callout } from "@/ui/settings";
import { CastPicker } from "./cast-picker";
import { CastReveal } from "./cast-reveal";
import { DownloadProgress } from "./download-progress";
import { Intro } from "./intro";
import { OBSERVER, PlayAsPicker } from "./play-as-picker";
import { SetupFrame } from "./setup-frame";
import { COVER_TRANSITION, REPO, WorldPicker } from "./world-picker";

const SLOW_START_MS = 180_000;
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
 * Lands in the system agent's chat. The welcome opens that chat as the Gateway
 * starts, so wait for it: a chat opened first would be an empty draft beside
 * it. Without a key nobody could answer there, so it lands where keys go.
 */
function Starting({
  paused,
  systemAgent,
  keyless,
}: {
  paused: boolean;
  systemAgent: string;
  keyless: boolean;
}) {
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
          Starting your world
          <span aria-hidden className="relative size-2.5">
            <span className="absolute inset-0 rounded-full border-2 border-ui-primary motion-safe:animate-ui-ping" />
            <span className="absolute inset-0 rounded-full border-2 border-ui-primary [animation-delay:1.2s] motion-safe:animate-ui-ping" />
          </span>
        </h1>
        <p className="max-w-sm text-xs leading-relaxed text-pretty text-ui-soft">
          {slow
            ? "This is taking longer than it should. Check Kazusa's terminal window."
            : paused
              ? "Time starts paused, so nothing is spent until you press play."
              : "This takes a few seconds."}
        </p>
      </div>
    </main>
  );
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
  const [introDone, setIntroDone] = useState(!intro);
  const [revealed, setRevealed] = useState<string | null>(null);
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

  // A world is downloaded when picked, which fills in its cast.
  const [worlds, setWorlds] = useState(status.worlds);
  const [downloading, setDownloading] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [worldError, setWorldError] = useState<string | null>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const downloadProgress = useSetupDownload(downloading);
  const world = worlds.find(({ id }) => id === worldId);
  const switchingTo = worlds.find(({ id }) => id === pendingSwitch);
  const pickingCast = Boolean(world?.characters.length);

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

  useEffect(() => () => downloadAbort.current?.abort(), []);

  const [activeStep, setActiveStep] = useState<StepId>("world");
  const stepIndex = Math.max(
    0,
    steps.findIndex((s) => s.id === activeStep),
  );
  const stepsRef = useRef<HTMLElement>(null);
  const prevStepIndex = useRef(stepIndex);
  const direction =
    stepIndex > prevStepIndex.current
      ? "forward"
      : stepIndex < prevStepIndex.current
        ? "back"
        : "none";
  useEffect(() => {
    if (direction !== "none") {
      const reduce = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      stepsRef.current
        ?.querySelector<HTMLElement>('[aria-current="step"]')
        ?.scrollIntoView({
          block: "nearest",
          inline: "center",
          behavior: reduce ? "auto" : "smooth",
        });
    }
    prevStepIndex.current = stepIndex;
  }, [direction, stepIndex]);

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const canAdvance = Boolean(world?.downloaded) && !downloading;

  const startWorld = async (option: WorldOption) => {
    setWorldId(option.id);
    setCast(new Set(option.defaultCast));
    setPlayAs(option.defaultUserCharacter ?? OBSERVER);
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
            ? { ...entry, ...downloaded }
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
      // A pasted URL may be a listed world's: it goes by that world's id.
      setWorldId(downloaded.id);
      setCast(new Set(downloaded.defaultCast));
      setPlayAs(downloaded.defaultUserCharacter ?? OBSERVER);
    } else
      setWorldError(
        body?.error ?? `Couldn't download ${option.title}. Check the terminal.`,
      );
  };

  const chooseWorld = (id: string) => {
    if (id === REPO) {
      if (!downloading) setWorldId(REPO);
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

  /** A world nobody listed: a card for it while it downloads, kept if it does. */
  const fromRepo = async (url: string) => {
    const option: WorldOption = {
      id: url,
      downloaded: false,
      title: url,
      description: "",
      systemAgent: "",
      characters: [],
      groups: [],
      defaultCast: [],
    };
    setWorlds((current) => [...current.filter(({ id }) => id !== url), option]);
    await startWorld(option);
    setWorlds((current) =>
      current.filter(({ id, downloaded }) => id !== url || downloaded),
    );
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
    const prev = steps[stepIndex - 1];
    if (prev) goTo(prev.id);
  };

  const goNext = () => {
    if (!canAdvance) return;
    const next = steps[stepIndex + 1];
    if (!next) return;
    // The picked world's cover flies from its card into the next step.
    if (activeStep === "world" && world?.cover)
      withTransition(() => goTo(next.id));
    else goTo(next.id);
  };

  const submit = async () => {
    if (!world || submitting) return;
    const typed = provider && !skipKey ? key.trim() : "";
    if (!status.savedKey && !skipKey && !typed) {
      setError("Paste a key, or skip this for now.");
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
        ...(pickingCast && playAs !== OBSERVER ? { play: playAs } : {}),
        ...(provider && typed
          ? { key: { provider: provider.id, value: typed } }
          : {}),
      }),
    }).catch(() => null);
    setSubmitting(false);
    if (response?.ok) setStarting(true);
    else
      setError(
        (
          (await response?.json().catch(() => null)) as {
            error?: string;
          } | null
        )?.error ?? "Setup failed. Check the terminal.",
      );
  };

  const stepMotion =
    direction === "forward"
      ? "motion-safe:animate-ui-step-forward"
      : direction === "back"
        ? "motion-safe:animate-ui-step-back"
        : "";

  if (!introDone)
    return <Intro onDone={() => withTransition(() => setIntroDone(true))} />;

  return (
    <SetupFrame
      uniform={!starting}
      headerEnd={
        !starting ? (
          <nav
            ref={stepsRef}
            aria-label="Setup steps"
            className="-m-1 flex min-w-0 scrollbar-none items-center gap-1.5 overflow-x-auto p-1 text-xs font-bold [&::-webkit-scrollbar]:hidden"
          >
            {steps.map((step, index) => {
              const current = index === stepIndex;
              const done = index < stepIndex;
              const reachable = done && !downloading && !submitting;
              return (
                <Button
                  key={step.id}
                  size="sm"
                  tone={current ? "primary" : done ? "soft" : "ghost"}
                  disabled={!reachable && !current}
                  aria-current={current ? "step" : undefined}
                  onClick={() => {
                    if (reachable) goTo(step.id);
                  }}
                  className={cx(
                    "h-7 px-2.5 text-xs",
                    !current && !done && "opacity-50",
                  )}
                >
                  {done ? (
                    <CheckIcon aria-hidden className="size-3" strokeWidth={3} />
                  ) : null}
                  {step.short}
                </Button>
              );
            })}
          </nav>
        ) : undefined
      }
    >
      {starting && world ? (
        <Starting
          paused={pickingCast}
          systemAgent={world.systemAgent}
          keyless={!status.savedKey && skipKey}
        />
      ) : (
        <>
          <div
            key={activeStep}
            className={cx(
              "flex min-h-0 flex-1 flex-col gap-3 sm:gap-4",
              stepMotion,
            )}
          >
            {activeStep === "world" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto sm:gap-4">
                <WorldPicker
                  worlds={worlds}
                  value={worldId}
                  onValueChange={chooseWorld}
                  onRepo={(url) => void fromRepo(url)}
                  disabled={submitting}
                />
                {downloading && world ? (
                  <DownloadProgress
                    title={world.title}
                    download={downloadProgress}
                  />
                ) : null}
                {worldError ? (
                  <Callout tone="danger" title="Download failed">
                    {worldError}
                  </Callout>
                ) : null}
                <AlertDialog
                  open={Boolean(switchingTo)}
                  onOpenChange={(open) => {
                    if (!open) setPendingSwitch(null);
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
              <div className="relative isolate flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">
                {revealed !== world.id ? (
                  <CastReveal
                    cast={world.characters.filter(({ id }) => cast.has(id))}
                    onDone={() => setRevealed(world.id)}
                  />
                ) : null}
                <div
                  className={cx(
                    "relative isolate flex shrink-0 flex-col gap-1 overflow-hidden rounded-2xl",
                    world.cover && "p-4",
                  )}
                >
                  {world.cover ? (
                    <img
                      src={world.cover}
                      alt=""
                      style={COVER_TRANSITION}
                      className="absolute inset-0 -z-10 size-full mask-r-from-30% object-cover opacity-20"
                    />
                  ) : null}
                  <h1 className="text-xl font-extrabold tracking-[-0.015em] text-ui-ink">
                    Who starts active?
                  </h1>
                  <p className="text-sm leading-relaxed text-pretty text-ui-soft">
                    Active characters live and talk on their own. Pick a group
                    or a few favorites to begin. You can add or pause anyone
                    later.
                  </p>
                </div>
                <CastPicker
                  characters={world.characters}
                  groupNames={world.groupNames ?? {}}
                  recommended={world.defaultCast}
                  cast={cast}
                  onChange={setCast}
                />
              </div>
            ) : null}

            {activeStep === "play" && world && pickingCast ? (
              <>
                <div className="flex shrink-0 flex-col gap-1">
                  <h1 className="text-xl font-extrabold tracking-[-0.015em] text-ui-ink">
                    Who do you play?
                  </h1>
                  <p className="text-sm leading-relaxed text-pretty text-ui-soft">
                    You talk and act as them. You can switch to anyone at any
                    time.
                  </p>
                </div>
                <PlayAsPicker
                  world={world}
                  value={playAs}
                  onChange={setPlayAs}
                />
              </>
            ) : null}

            {activeStep === "keys" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto sm:gap-4">
                <div className="flex shrink-0 flex-col gap-1">
                  <h1 className="text-xl font-extrabold tracking-[-0.015em] text-ui-ink">
                    {status.savedKey
                      ? `Your ${status.savedKey.label} key is saved`
                      : "Connect a model provider"}
                  </h1>
                  <p className="text-sm leading-relaxed text-pretty text-ui-soft">
                    {status.savedKey
                      ? "You are ready to start."
                      : "Characters need a model to think. Your key is kept with OpenClaw's saved sign-ins on this computer."}
                  </p>
                </div>
                {status.savedKey ? (
                  <Callout tone="info" title="Key ready">
                    {`Using your saved ${status.savedKey.label} key.`}
                  </Callout>
                ) : (
                  <div className="flex flex-col gap-3">
                    {skipKey || !provider ? null : (
                      <>
                        <RadioList
                          label="Model provider"
                          value={providerId}
                          onValueChange={(next) => {
                            setProviderId(next);
                            setError(null);
                          }}
                        >
                          {status.providers.map((option) => (
                            <RadioOption
                              key={option.id}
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
                      </>
                    )}
                    {skipKey ? <NoKeyWarning /> : null}
                    {skipKey && error ? (
                      <Callout tone="danger">{error}</Callout>
                    ) : null}
                    <div className={skipKey ? undefined : "pt-1"}>
                      <Button
                        tone="link"
                        onClick={() => {
                          setSkipKey(!skipKey);
                          setError(null);
                        }}
                      >
                        {skipKey
                          ? "Add a key instead"
                          : "Skip for now, or use another provider"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-ui-line py-3 sm:pt-4 sm:pb-0">
            <div>
              {!isFirst ? (
                <Button tone="ghost" disabled={submitting} onClick={goBack}>
                  Previous
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              {activeStep === "cast" && pickingCast ? (
                <span className="text-xs font-semibold text-ui-soft tabular-nums">
                  {`${cast.size} active`}
                </span>
              ) : null}
              {!isLast ? (
                <Button
                  tone="primary"
                  disabled={!canAdvance}
                  pending={downloading}
                  onClick={goNext}
                >
                  Next
                </Button>
              ) : (
                <Button
                  tone="primary"
                  disabled={!canAdvance}
                  pending={submitting}
                  onClick={() => void submit()}
                >
                  Start
                </Button>
              )}
            </div>
          </footer>
        </>
      )}
    </SetupFrame>
  );
}
