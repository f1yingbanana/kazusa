"use client";

import { ArrowUpRightIcon } from "lucide-react";
import { useId, useState, type ComponentProps } from "react";
import useSWR, { useSWRConfig, type SWRResponse } from "swr";
import { useFormatter, useTranslations } from "use-intl";
import { useAccess } from "@/hooks/use-access";
import { useCharacters } from "@/hooks/use-characters";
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
  type PublishState,
} from "@/lib/publish/publish";
import { Button } from "@/ui/button";
import { ClampText } from "@/ui/clamp-text";
import { Dialog, DialogClose, DialogPanel } from "@/ui/dialog";
import { TextField } from "@/ui/field";
import { Note } from "@/ui/note";
import { ProgressBar } from "@/ui/progress";
import {
  Callout,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/ui/settings";

const POLL_MS = 1000;

/** What goes and what stays, for its creator to look over. */
function Contents({ check }: { check: PublishCheck }) {
  const t = useTranslations("general.publish");
  const format = useFormatter();
  const { byId } = useCharacters();
  if (check.problem)
    return (
      <Callout tone="danger" title={t(`problems.${check.problem}.title`)}>
        {t(`problems.${check.problem}.body`)}
      </Callout>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <SettingsGroup>
        <SettingsRow title={check.name} detail={check.description} />
        <SettingsRow
          title={t("goes")}
          detail={
            <div className="flex flex-col gap-1">
              <ClampText lines={2}>
                {format.list(
                  check.characters.map((id) => byId.get(id)?.name ?? id),
                )}
              </ClampText>
              <span>
                {t("counts", {
                  characters: check.characters.length,
                  pages: check.pages,
                  pictures: check.pictures,
                  voices: check.voices,
                  size: format.number(Math.max(check.bytes / 1e6, 0.1), {
                    style: "unit",
                    unit: "megabyte",
                    maximumFractionDigits: 1,
                  }),
                })}
              </span>
            </div>
          }
        />
        <SettingsRow title={t("stays")} detail={t("staysDetail")} />
        {check.skipped.length ? (
          <SettingsRow
            title={t("skipped", { count: check.skipped.length })}
            detail={<ClampText>{format.list(check.skipped)}</ClampText>}
          />
        ) : null}
        {check.lived ? (
          <SettingsRow
            title={t("lived.title")}
            detail={t(check.published ? "lived.update" : "lived.first", {
              count: check.lived,
            })}
          />
        ) : null}
      </SettingsGroup>
      <Note>{t("lookOver")}</Note>
    </div>
  );
}

/** The page to confirm on, and the code its creator brings back from there. */
function EnterCode({
  url,
  code,
  onCodeChange,
  error,
  registry,
  ...form
}: {
  registry: string;
  url: string | undefined;
  code: string;
  onCodeChange: (code: string) => void;
  error: string | undefined;
} & Pick<ComponentProps<"form">, "id" | "onSubmit">) {
  const t = useTranslations("general.publish");
  return (
    <form {...form} className="flex flex-col items-start gap-4">
      <Button render={<a href={url} target="_blank" rel="noreferrer" />}>
        {t("open", { registry })}
        <ArrowUpRightIcon aria-hidden />
      </Button>
      <TextField
        className="w-full"
        label={t("code")}
        mono
        autoComplete="off"
        autoCapitalize="characters"
        maxLength={8}
        value={code}
        error={error}
        onChange={(event) => onCodeChange(event.target.value)}
      />
    </form>
  );
}

function PublishDialog({
  registry,
  state,
  onCancel,
}: {
  registry: string;
  state: SWRResponse<PublishState, Error>;
  onCancel: () => void;
}) {
  const t = useTranslations("general.publish");
  const [failed, setFailed] = useState<string>();
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const form = useId();
  const check = useSWR<PublishCheck, Error>(
    PUBLISH_CHECK_KEY,
    fetchPublishCheck,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const publishing = state.data?.publishing;
  // One that ended while this was closed is news too.
  const ended = publishing ? null : state.data?.last;
  const error =
    failed ??
    (ended && !ended.ok ? ended.error : undefined) ??
    check.error?.message;

  async function start() {
    setFailed(undefined);
    try {
      await startPublish();
      await state.mutate();
    } catch (caught) {
      setFailed(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function send() {
    setFailed(undefined);
    setSending(true);
    try {
      await sendCode(code.trim());
      setCode("");
      await state.mutate();
    } catch (caught) {
      setFailed(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSending(false);
    }
  }

  if (publishing?.stage === "confirming")
    return (
      <DialogPanel
        title={t("confirm", { registry })}
        description={t("confirmDetail")}
        footer={
          <>
            <Button tone="ghost" onClick={onCancel}>
              {t("cancel")}
            </Button>
            <Button
              tone="primary"
              type="submit"
              form={form}
              pending={sending}
              disabled={!code.trim()}
            >
              {t("continue")}
            </Button>
          </>
        }
      >
        <EnterCode
          id={form}
          registry={registry}
          url={publishing.url}
          code={code}
          onCodeChange={setCode}
          error={
            failed ??
            (publishing.wrong && !code
              ? t("codeWrong", { registry })
              : undefined)
          }
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        />
      </DialogPanel>
    );
  if (publishing)
    return (
      <DialogPanel
        title={t(check.data?.published ? "updateTitle" : "title", { registry })}
        description={t("progressDetail")}
        footer={
          <>
            <Button tone="ghost" onClick={onCancel}>
              {t("cancel")}
            </Button>
            <DialogClose render={<Button />}>{t("close")}</DialogClose>
          </>
        }
      >
        <ProgressBar
          label={t(`stages.${publishing.stage}`)}
          value={publishing.stage === "sending" ? publishing.percent : null}
          statusText={publishing.stage === "sending" ? undefined : ""}
        />
      </DialogPanel>
    );
  if (ended?.ok)
    return (
      <DialogPanel
        title={t("done")}
        description={t(ended.listed ? "doneUpdated" : "doneReviewing", {
          registry,
        })}
        footer={
          <>
            <DialogClose render={<Button tone="ghost" />}>
              {t("close")}
            </DialogClose>
            <Button
              tone="primary"
              render={<a href={ended.page} target="_blank" rel="noreferrer" />}
            >
              {t("seePage")}
              <ArrowUpRightIcon aria-hidden />
            </Button>
          </>
        }
      />
    );
  const update = check.data?.published;
  return (
    <DialogPanel
      title={t(update ? "updateTitle" : "title", { registry })}
      description={t(update ? "updateDescription" : "description")}
      footer={
        check.data?.problem ? (
          <DialogClose render={<Button />}>{t("close")}</DialogClose>
        ) : (
          <>
            <DialogClose render={<Button tone="ghost" />}>
              {t("cancel")}
            </DialogClose>
            <Button tone="primary" disabled={!check.data} onClick={start}>
              {t("continue")}
            </Button>
          </>
        )
      }
    >
      {error ? (
        <Callout tone="danger" title={t("failed")}>
          {error}
        </Callout>
      ) : null}
      {check.data ? (
        <Contents check={check.data} />
      ) : check.error ? null : (
        <Note>{t("reading")}</Note>
      )}
    </DialogPanel>
  );
}

/**
 * Puts the world on a registry, for others to start their own copy of. Shown
 * where one takes worlds.
 */
export function PublishWorld() {
  const t = useTranslations("general.publish");
  const { canMaintain } = useAccess();
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);
  const { data } = useSWR(
    canMaintain ? PUBLISH_REGISTRY_KEY : null,
    fetchPublishRegistry,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const state = useSWR<PublishState, Error>(
    open ? PUBLISH_KEY : null,
    fetchPublish,
    { refreshInterval: (latest) => (latest?.publishing ? POLL_MS : 0) },
  );
  const registry = data?.name;
  if (!registry) return null;

  /** Stops the one under way, or forgets how the last one ended. */
  async function clear() {
    setOpen(false);
    await cancelPublish();
    await mutate(PUBLISH_KEY, undefined, { revalidate: false });
  }

  return (
    <SettingsSection
      title={t("title", { registry })}
      description={t("description")}
      action={<Button onClick={() => setOpen(true)}>{t("start")}</Button>}
      // After the form's sections, with their line above it.
      className="first-of-type:border-t first-of-type:pt-7"
    >
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && state.data?.last) void clear();
          else setOpen(next);
        }}
      >
        {open ? (
          <PublishDialog registry={registry} state={state} onCancel={clear} />
        ) : null}
      </Dialog>
    </SettingsSection>
  );
}
