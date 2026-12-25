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

function RoleSelect({
  label,
  value,
  onValueChange,
}: {
  label: string;
  value: Role;
  onValueChange: (role: Role) => void;
}) {
  const t = useTranslations("settingsPages.access.people.roles");
  return (
    <Select<Role>
      items={ROLES.map((role) => ({ value: role, label: t(role) }))}
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next);
      }}
    >
      <SelectTrigger aria-label={label} className="h-8 min-w-33 px-3" />
      <SelectContent>
        {ROLES.map((role) => (
          <SelectItem key={role} value={role}>
            {t(role)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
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
          <RoleSelect
            label={t("people.roleAria", { name })}
            value={role}
            onValueChange={(next) => {
              if (next !== role) void change({ member: id, role: next });
            }}
          />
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

/** The list's first row, laid out like the people under it. */
function AddRow({ onChange }: { onChange: Change }) {
  const t = useTranslations("settingsPages.access.people");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("play");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onChange({ add: name.trim(), role });
      setName("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-4 py-3">
      <form
        className="flex items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          className="max-w-56 min-w-0 flex-1"
          label={t("addNameAria")}
          labelHidden
          placeholder={t("nameLabel")}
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
        <div className="flex h-10 shrink-0 items-center gap-2">
          <RoleSelect
            label={t("addRoleAria")}
            value={role}
            onValueChange={setRole}
          />
          <Button
            type="submit"
            tone="primary"
            size="sm"
            pending={busy}
            disabled={!name.trim()}
            aria-label={t("addAria")}
          >
            {t("add")}
          </Button>
        </div>
      </form>
    </li>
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
            <SettingsGroup>
              <AddRow onChange={change} />
              {data.members.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  fresh={added.has(member.id)}
                  onChange={change}
                />
              ))}
            </SettingsGroup>
          </SettingsSection>
        </>
      ) : null}
    </SettingsPage>
  );
}
