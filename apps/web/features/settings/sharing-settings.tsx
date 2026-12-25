"use client";

import { CopyIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { useTranslations } from "use-intl";
import { useAccess } from "@/hooks/use-access";
import {
  fetchSharing,
  inviteFriend,
  removeFriend,
  setWatching,
  type Sharing,
} from "@/lib/source/sharing/http";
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
import { SwitchRow } from "@/ui/switch";
import { toast } from "@/ui/toast";

type Invite = Sharing["invites"][number];
type Change = (change: Promise<Sharing>) => Promise<Sharing>;

/** How long a friend just added stays marked. */
const FRESH_MS = 1600;

/** An address only the computer running Kazusa can open. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function failed(what: string, error: unknown) {
  toast.error(what, {
    description: error instanceof Error ? error.message : String(error),
  });
}

function FriendRow({
  friend,
  fresh,
  onChange,
}: {
  friend: Invite;
  fresh: boolean;
  onChange: Change;
}) {
  const t = useTranslations("settingsPages.sharing.friends");
  const [marked, setMarked] = useState(fresh);
  const [copied, setCopied] = useState(!fresh);
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(false), FRESH_MS);
    return () => clearTimeout(timer);
  }, [marked]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/#invite=${friend.token}`,
      );
      setCopied(true);
      toast.success(t("copiedToast", { name: friend.name }));
    } catch (error) {
      failed(t("copyFailedToast"), error);
    }
  }

  return (
    <SettingsRow
      fresh={marked}
      title={friend.name}
      action={
        <>
          <Button
            tone={copied ? "soft" : "primary"}
            size="sm"
            autoFocus={fresh}
            icon={<CopyIcon aria-hidden />}
            aria-label={t("copyLinkAria", { name: friend.name })}
            onClick={() => void copy()}
          >
            {t("copyLink")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger
              aria-label={t("removeAria", { name: friend.name })}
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
              agentConfirm={t("removeAgentConfirm", { name: friend.name })}
              title={t("removeTitle", { name: friend.name })}
              description={t("removeDescription")}
              onConfirm={() => {
                onChange(removeFriend(friend.id)).catch((error: unknown) =>
                  failed(t("removeFailedToast"), error),
                );
              }}
            />
          </AlertDialog>
        </>
      }
    />
  );
}

function InviteForm({ onChange }: { onChange: Change }) {
  const t = useTranslations("settingsPages.sharing.friends");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onChange(inviteFriend(name.trim()));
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
        {t("createLink")}
      </Button>
    </form>
  );
}

/** Who may enter this world: its friends, by a link each, and watchers. */
export function SharingSettings() {
  const t = useTranslations("settingsPages.sharing");
  const { access } = useAccess();
  const { data, error, mutate } = useSWR<Sharing, Error>(
    access.signIn ? "kazusa/sharing" : null,
    fetchSharing,
  );
  const [invited, setInvited] = useState<ReadonlySet<string>>(new Set());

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
    const known = new Set(data?.invites.map(({ id }) => id));
    const next = await sent;
    setInvited(
      new Set(next.invites.map(({ id }) => id).filter((id) => !known.has(id))),
    );
    await mutate(next, { revalidate: false });
    return next;
  };

  return (
    <SettingsPage
      title={t("title")}
      description={
        data && (data.watch ? t("openDescription") : t("privateDescription"))
      }
    >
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
          <SettingsSection
            title={t("friends.title")}
            description={t("friends.description")}
          >
            {LOOPBACK.has(window.location.hostname) ? (
              <Callout title={t("loopback.title")}>
                {t("loopback.description")}
              </Callout>
            ) : null}
            <InviteForm onChange={change} />
            {data.invites.length ? (
              <SettingsGroup>
                {data.invites.map((friend) => (
                  <FriendRow
                    key={friend.id}
                    friend={friend}
                    fresh={invited.has(friend.id)}
                    onChange={change}
                  />
                ))}
              </SettingsGroup>
            ) : null}
          </SettingsSection>
          <SettingsSection title={t("watching.title")}>
            <SwitchRow
              label={t("watching.label")}
              hint={t("watching.hint")}
              checked={data.watch}
              onCheckedChange={(watch) => {
                change(setWatching(watch)).catch((failure: unknown) =>
                  failed(t("watching.failedToast"), failure),
                );
              }}
            />
          </SettingsSection>
        </>
      ) : null}
    </SettingsPage>
  );
}
