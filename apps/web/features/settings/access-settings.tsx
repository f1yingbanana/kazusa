"use client";

import { CopyIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { useTranslations } from "use-intl";
import { useAccess } from "@/hooks/use-access";
import {
  changeWorldAccess,
  fetchWorldAccess,
  type WorldAccess,
} from "@/lib/source/access/http";
import { Button, buttonClass } from "@/ui/button";
import { AlertDialog, AlertDialogTrigger, AlertPanel } from "@/ui/dialog";
import { TextField } from "@/ui/field";
import {
  Callout,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/ui/settings";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/ui/select";
import { SwitchRow } from "@/ui/switch";
import { toast } from "@/ui/toast";

type Member = WorldAccess["members"][number];
type Role = Member["role"];
type Change = (
  ...change: Parameters<typeof changeWorldAccess>
) => Promise<void>;

const ROLES: readonly Role[] = ["play", "view"];

/** How long someone just added stays marked. */
const FRESH_MS = 1600;

/** An address only the computer running Kazusa can open. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function failed(what: string, error: unknown) {
  toast.error(what, {
    description: error instanceof Error ? error.message : String(error),
  });
}

function MemberRow({
  member,
  fresh,
  onChange,
}: {
  member: Member;
  fresh: boolean;
  onChange: Change;
}) {
  const t = useTranslations("settingsPages.access");
  const { id, name, role, code } = member;
  const [marked, setMarked] = useState(fresh);
  const [copied, setCopied] = useState(!fresh);
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(false), FRESH_MS);
    return () => clearTimeout(timer);
  }, [marked]);

  const change: Change = (sent) =>
    onChange(sent).catch((error: unknown) => failed(t("failedToast"), error));

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/#code=${code}`,
      );
      setCopied(true);
      toast.success(t("people.copiedToast", { name }));
    } catch (error) {
      failed(t("people.copyFailedToast"), error);
    }
  }

  return (
    <SettingsRow
      fresh={marked}
      title={name}
      action={
        <>
          <Select<Role>
            items={ROLES.map((value) => ({
              value,
              label: t(`people.roles.${value}`),
            }))}
            value={role}
            onValueChange={(next) => {
              if (next && next !== role)
                void change({ member: id, role: next });
            }}
          >
            <SelectTrigger
              aria-label={t("people.roleAria", { name })}
              className="h-8 min-w-28 px-3"
            />
            <SelectContent>
              {ROLES.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`people.roles.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            tone={copied ? "soft" : "primary"}
            size="sm"
            autoFocus={fresh}
            icon={<CopyIcon aria-hidden />}
            aria-label={t("people.copyLinkAria", { name })}
            onClick={() => void copy()}
          >
            {t("people.copyLink")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger
              aria-label={t("people.removeAria", { name })}
              className={buttonClass({
                tone: "ghost",
                size: "sm",
                className: "w-8 px-0 hover:text-ui-danger",
              })}
            >
              <Trash2Icon aria-hidden />
            </AlertDialogTrigger>
            <AlertPanel
              danger
              agentConfirm={t("people.removeAgentConfirm", { name })}
              title={t("people.removeTitle", { name })}
              description={
                role === "play"
                  ? t("people.removePlayer")
                  : t("people.removeViewer")
              }
              onConfirm={() => void change({ remove: id })}
            />
          </AlertDialog>
        </>
      }
    />
  );
}

function AddForm({ onChange }: { onChange: Change }) {
  const t = useTranslations("settingsPages.access.people");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onChange({ add: name.trim() });
      setName("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <TextField
        className="min-w-0 flex-1"
        label={t("nameLabel")}
        maxLength={100}
        autoComplete="off"
        value={name}
        disabled={busy}
        error={error}
        onValueChange={(next) => {
          setName(next);
          setError(undefined);
        }}
      />
      <Button
        type="submit"
        tone="primary"
        size="lg"
        pending={busy}
        disabled={!name.trim()}
      >
        {t("add")}
      </Button>
    </form>
  );
}

/** Who may enter this world: anyone, or the people its owner adds. */
export function AccessSettings() {
  const t = useTranslations("settingsPages.access");
  const { access } = useAccess();
  const { data, error, mutate } = useSWR<WorldAccess, Error>(
    access.signIn ? "kazusa/world-access" : null,
    fetchWorldAccess,
  );
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());

  if (!access.signIn)
    return (
      <SettingsPage title={t("title")}>
        <Callout title={t("local.title")}>
          {t.rich("local.description", {
            command: "npm run public",
            code: (chunks) => (
              <code className="font-[ui-monospace,monospace] text-ui-ink">
                {chunks}
              </code>
            ),
          })}
        </Callout>
      </SettingsPage>
    );

  const change: Change = async (sent) => {
    const known = new Set(data?.members.map(({ id }) => id));
    const next = await changeWorldAccess(sent);
    setAdded(
      new Set(next.members.map(({ id }) => id).filter((id) => !known.has(id))),
    );
    await mutate(next, { revalidate: false });
  };

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {error && !data ? (
        <Callout
          tone="danger"
          title={t("loadErrorTitle")}
          action={
            <Button size="sm" onClick={() => void mutate()}>
              {t("tryAgain")}
            </Button>
          }
        >
          {error.message}
        </Callout>
      ) : null}
      {data ? (
        <>
          <SwitchRow
            label={t("public.label")}
            hint={data.public ? t("public.on") : t("public.off")}
            checked={data.public}
            onCheckedChange={(next) => {
              change({ public: next }).catch((failure: unknown) =>
                failed(t("failedToast"), failure),
              );
            }}
          />
          <SettingsSection
            title={t("people.title")}
            description={t("people.description")}
          >
            {LOOPBACK.has(window.location.hostname) ? (
              <Callout title={t("loopback.title")}>
                {t("loopback.description")}
              </Callout>
            ) : null}
            <AddForm onChange={change} />
            {data.members.length ? (
              <SettingsGroup>
                {data.members.map((member) => (
                  <MemberRow
                    key={member.id}
                    member={member}
                    fresh={added.has(member.id)}
                    onChange={change}
                  />
                ))}
              </SettingsGroup>
            ) : null}
          </SettingsSection>
        </>
      ) : null}
    </SettingsPage>
  );
}
