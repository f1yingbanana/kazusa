"use client";

import { ArrowUpRightIcon, ImagePlusIcon } from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useFormatter, useTranslations } from "use-intl";
import { useGeneral } from "@/hooks/use-general";
import { useWorldUpdate } from "@/hooks/use-world-update";
import {
  cancelPublish,
  fetchPublish,
  fetchPublishCheck,
  fetchPublishRegistry,
  PUBLISH_CHECK_KEY,
  PUBLISH_KEY,
  PUBLISH_REGISTRY_KEY,
  sendCode,
  startPublish,
  type PublishCheck,
  type PublishFailure,
  type PublishState,
  type PublishTrouble,
} from "@/lib/publish/publish";
import { worldPictureUrl } from "@/lib/source/general/http";
import { useSources } from "@/lib/source/provider";
import { Button } from "@/ui/button";
import { ClampText } from "@/ui/clamp-text";
import { cx } from "@/ui/cx";
import { TextField } from "@/ui/field";
import { Note } from "@/ui/note";
import { ProgressBar } from "@/ui/progress";
import {
  Callout,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/ui/settings";
import { DropTile } from "../wiki/pictures";
import { WORLD_PICTURES } from "./general-settings";
import { useOpenSettings } from "./search-params";

const POLL_MS = 1000;
const ONCE = { revalidateOnFocus: false, shouldRetryOnError: false } as const;

const FACE =
  "grid size-20 place-items-center overflow-hidden rounded-2xl bg-ui-surface sm:size-24";

/**
 * The top of the world's page: its cover, with its picture over it. Changing it
 * leads elsewhere, so it's `fixed` while the world is being published.
 */
function Cover({ name, fixed }: { name: string; fixed: boolean }) {
  const t = useTranslations("settingsPages.publishing");
  const { data, setPicture } = useGeneral();
  const openSettings = useOpenSettings();
  const cover = data?.pictures.cover;
  const avatar = data?.pictures.avatar;
  const face = avatar ? (
    <img
      src={worldPictureUrl("avatar", avatar)}
      alt=""
      className="size-full object-cover"
    />
  ) : (
    <span
      aria-hidden
      className="text-3xl font-extrabold text-ui-primary uppercase"
    >
      {[...name][0]}
    </span>
  );
  if (!cover)
    return (
      <div className="flex items-start gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className={cx(FACE, "shrink-0")}>{face}</div>
        {data && !fixed ? (
          <div className="h-20 min-w-0 flex-1 sm:h-24">
            <DropTile
              label={t("addCover")}
              aspect="h-20 sm:h-24"
              limits={WORLD_PICTURES}
              onFile={(file) => setPicture("cover", file)}
            />
          </div>
        ) : null}
      </div>
    );
  return (
    <div className="relative mb-6">
      <div className="aspect-3/1 overflow-hidden border-b border-ui-line bg-ui-tint">
        <img
          src={worldPictureUrl("cover", cover)}
          alt=""
          className="size-full object-cover"
        />
      </div>
      {fixed ? null : (
        <Button
          size="sm"
          className="absolute end-3 top-3"
          onClick={() => openSettings("general")}
        >
          <ImagePlusIcon aria-hidden />
          {t("changeCover")}
        </Button>
      )}
      <div
        className={cx(
          FACE,
          "absolute start-4 -bottom-6 ring-4 ring-ui-ground sm:start-5",
        )}
      >
        {face}
      </div>
    </div>
  );
}

function Counts({ check }: { check: PublishCheck }) {
  const t = useTranslations("settingsPages.publishing.counts");
  const format = useFormatter();
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-3">
      {(["characters", "pages", "pictures", "voices"] as const)
        .filter((what) => check[what] > 0)
        .map((what) => (
          <div key={what} className="flex flex-col-reverse">
            <dt className="text-xs text-ui-soft">
              {t(what, { count: check[what] })}
            </dt>
            <dd className="text-lg font-extrabold text-ui-ink tabular-nums">
              {format.number(check[what])}
            </dd>
          </div>
        ))}
    </dl>
  );
}

/** Where its creator confirms it, and the code they bring back. */
function EnterCode({
  registry,
  copy,
  url,
  wrong,
  onSent,
  onCancel,
}: {
  registry: string;
  copy: boolean;
  url: string | undefined;
  wrong: boolean;
  onSent: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslations("settingsPages.publishing");
  const ui = useTranslations("ui");
  const [code, setCode] = useState("");
  const [failed, setFailed] = useState<string>();
  const [sending, setSending] = useState(false);

  async function send() {
    setFailed(undefined);
    setSending(true);
    try {
      await sendCode(code.trim());
      setCode("");
      await onSent();
    } catch (caught) {
      setFailed(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-pretty text-ui-ink">
          {t(copy ? "confirmCopy" : "confirm", { registry })}
        </p>
        <Button
          tone={code ? "soft" : "primary"}
          render={<a href={url} target="_blank" rel="noreferrer" />}
        >
          {t("open", { registry })}
          <ArrowUpRightIcon aria-hidden />
        </Button>
      </div>
      <TextField
        label={t("code")}
        mono
        className="max-w-48"
        autoComplete="off"
        autoCapitalize="characters"
        maxLength={8}
        value={code}
        error={
          failed ?? (wrong && !code ? t("codeWrong", { registry }) : undefined)
        }
        onChange={(event) => setCode(event.target.value)}
      />
      <div className="flex gap-2">
        <Button
          tone={code ? "primary" : "soft"}
          type="submit"
          pending={sending}
          disabled={!code.trim()}
        >
          {ui("confirm")}
        </Button>
        <Button tone="ghost" onClick={onCancel}>
          {ui("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Why publishing failed, in the reader's own words if we have any. */
function useWhy() {
  const t = useTranslations("settingsPages.publishing");
  const { operator } = useSources();
  const { admin } = useWorldUpdate();
  return ({ error, about }: PublishFailure): string =>
    !about
      ? error
      : about.problem === "behind"
        ? t("behind", { version: about.version ?? "" })
        : about.problem === "no-user"
          ? // Theirs, while the world runs: another would make them someone else.
            t("problems.no-user", { id: operator.id || "user:alex", admin })
          : t(`problems.${about.problem}`);
}

/** The world as others will find it, over what to do next about it. */
function PublishWorld({
  registry,
  check,
}: {
  registry: string;
  check: PublishCheck;
}) {
  const t = useTranslations("settingsPages.publishing");
  const ui = useTranslations("ui");
  const format = useFormatter();
  const openSettings = useOpenSettings();
  const [, setView] = useQueryState("view", parseAsString);
  const { mutate: refresh } = useSWRConfig();
  const why = useWhy();
  const { problem } = check;
  const [failed, setFailed] = useState<string>();
  const { data: state, mutate } = useSWR<PublishState, Error>(
    PUBLISH_KEY,
    fetchPublish,
    {
      refreshInterval: (latest) => (latest?.publishing ? POLL_MS : 0),
      onSuccess: ({ last }) => {
        if (last?.ok ? last.version !== check.version : last?.about && !problem)
          void refresh(PUBLISH_CHECK_KEY);
      },
    },
  );
  const publishing = state?.publishing;
  const last = state?.last;
  // Out until a newer version is, from here or from elsewhere.
  const done =
    last?.ok && problem !== "behind" && last.version >= (check.version ?? 0)
      ? last
      : undefined;
  const version = done?.version ?? check.version;
  const newest = check.newest ?? "";
  const step =
    problem === "behind"
      ? t(check.copy ? "behindCopy" : "behind", { version: newest })
      : problem
        ? t(`problems.${problem}`)
        : check.copy
          ? t("copy")
          : null;
  // What's said under it, with what to do, isn't said over it too.
  const error =
    failed ??
    (last && !last.ok && !(problem && last.about?.problem === problem)
      ? why(last)
      : undefined);

  async function run(change: () => Promise<unknown>) {
    setFailed(undefined);
    try {
      await change();
      await mutate();
    } catch (caught) {
      setFailed(caught instanceof Error ? caught.message : String(caught));
    }
  }

  return (
    <>
      {done ? (
        <Callout
          title={t(done.listed ? "done" : "waiting")}
          action={
            <Button
              size="sm"
              tone="primary"
              render={<a href={done.page} target="_blank" rel="noreferrer" />}
            >
              {t("seePage")}
              <ArrowUpRightIcon aria-hidden />
            </Button>
          }
        >
          {done.listed ? null : t("reviewing", { registry })}
        </Callout>
      ) : null}
      <section
        aria-label={check.name}
        className="overflow-hidden rounded-2xl bg-ui-ground inset-ring inset-ring-ui-line"
      >
        <Cover name={check.name} fixed={Boolean(publishing)} />
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-extrabold text-balance text-ui-ink">
              {check.name}
            </h2>
            {check.description ? (
              <ClampText lines={2} className="text-sm text-ui-soft">
                {check.description}
              </ClampText>
            ) : null}
          </div>
          <Counts check={check} />
          <div className="flex flex-col gap-4 border-t border-ui-line pt-4">
            {error ? (
              <Callout tone="danger" title={t("failed")}>
                {error}
              </Callout>
            ) : null}
            {publishing?.stage === "confirming" ? (
              <EnterCode
                registry={registry}
                copy={check.copy}
                url={publishing.url}
                wrong={publishing.wrong ?? false}
                onSent={() => mutate()}
                onCancel={() => void run(cancelPublish)}
              />
            ) : publishing ? (
              <div className="flex items-end gap-4">
                <div className="flex flex-1 flex-col gap-2">
                  <ProgressBar
                    label={t(`stages.${publishing.stage}`)}
                    value={
                      publishing.stage === "sending" ? publishing.percent : null
                    }
                    statusText={publishing.stage === "sending" ? undefined : ""}
                  />
                  {publishing.stage === "checking" ? (
                    <p className="text-xs text-ui-soft">{t("checkingNote")}</p>
                  ) : null}
                </div>
                {publishing.stage === "checking" ? null : (
                  <Button
                    tone="ghost"
                    size="sm"
                    className="-mb-2.5"
                    onClick={() => run(cancelPublish)}
                  >
                    {ui("cancel")}
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {step ? (
                  <p
                    role={problem ? "alert" : undefined}
                    className="text-sm font-bold text-pretty text-ui-ink"
                  >
                    {step}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-3 empty:hidden">
                  {problem === "unnamed" ? (
                    <Button onClick={() => openSettings("general")}>
                      {t("nameIt")}
                    </Button>
                  ) : problem === "behind" || problem === "updating" ? (
                    <Button onClick={() => openSettings("updates")}>
                      {t("openUpdates")}
                    </Button>
                  ) : problem ? null : (
                    <Button
                      tone={done || check.copy ? "soft" : "primary"}
                      disabled={!state}
                      onClick={() => run(startPublish)}
                    >
                      {version ? t("update") : t("publish", { registry })}
                    </Button>
                  )}
                  {check.page && !done ? (
                    <Button
                      render={
                        <a href={check.page} target="_blank" rel="noreferrer" />
                      }
                    >
                      {t("seePage")}
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  ) : null}
                  {version || !problem ? (
                    <span className="text-sm text-ui-soft tabular-nums">
                      {version
                        ? t("version", { version })
                        : t("size", {
                            size: format.number(
                              Math.max(check.bytes / 1e6, 0.1),
                              {
                                style: "unit",
                                unit: "megabyte",
                                maximumFractionDigits:
                                  check.bytes < 1e7 ? 1 : 0,
                              },
                            ),
                          })}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <SettingsGroup>
        <SettingsRow
          title={t("public")}
          detail={t("publicDetail")}
          action={
            <Button size="sm" onClick={() => void setView("wiki")}>
              {t("openWiki")}
            </Button>
          }
        />
        <SettingsRow title={t("private")} detail={t("privateDetail")} />
        {check.skipped.length ? (
          <SettingsRow
            title={t("skipped", { count: check.skipped.length })}
            detail={
              <ClampText>
                {t("skippedWhy", { files: format.list(check.skipped) })}
              </ClampText>
            }
          />
        ) : null}
      </SettingsGroup>
    </>
  );
}

/** Puts the world on a registry, for others to start their own copy of. */
export function PublishingSettings() {
  const t = useTranslations("settingsPages.publishing");
  const registry = useSWR(PUBLISH_REGISTRY_KEY, fetchPublishRegistry, ONCE);
  const check = useSWR<PublishCheck, Error>(
    PUBLISH_CHECK_KEY,
    fetchPublishCheck,
    ONCE,
  );
  const why = useWhy();
  // The card is another height with a cover, so it waits to know of one.
  const { enabled, data, error } = useGeneral();
  const isReady = !enabled || data || error;
  const name = registry.data?.name;
  const trouble = check.error?.cause as PublishTrouble | undefined;
  return (
    <SettingsPage title={t("title")}>
      {registry.error || name === null ? (
        <Callout>{t("unavailable")}</Callout>
      ) : check.error ? (
        <Callout tone="danger" title={trouble && t("notYet")}>
          {why({ error: check.error.message, about: trouble })}
        </Callout>
      ) : name && check.data && isReady ? (
        <PublishWorld registry={name} check={check.data} />
      ) : (
        <Note>{t("loading")}</Note>
      )}
    </SettingsPage>
  );
}
