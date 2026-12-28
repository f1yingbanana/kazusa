"use client";

import { useEffect } from "react";
import { useTranslations } from "use-intl";
import {
  offered,
  reasonOf,
  useWorldCheck,
  useWorldUpdate,
  versionLabel,
} from "@/hooks/use-world-update";
import { formatBytes, shortVersion } from "@/lib/format";
import { useSources } from "@/lib/source/provider";
import { useUpdateNotices } from "@/lib/state/preferences-store";
import { openUpdateSaveDialog } from "@/lib/state/ui-store";
import { toast } from "@/ui/toast";
import { useOpenSettings } from "../settings/search-params";

/** What was last announced, so each is announced once per browser. */
const SEEN_KEY = "kazusa.world-update.seen";
/** The notice that a new version is out, to take down with notices off. */
const OUT_TOAST = "world-update:out";

function seen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function markSeen(what: string) {
  try {
    window.localStorage.setItem(SEEN_KEY, what);
  } catch {
    // Announced again next time; harmless.
  }
}

/**
 * Says once that a new version of the world is out, for whoever may download
 * it, with a button to Settings → Updates. Once downloaded, says once that the
 * system agent can bring it in, with a button that asks them. Turning update
 * notices off silences the first; the second answers a download they asked
 * for.
 */
export function WorldUpdateNotice() {
  const t = useTranslations("shell.worldUpdate");
  const { world } = useSources();
  const { update, admin, known, canAsk } = useWorldUpdate();
  const { enabled, result } = useWorldCheck();
  const notices = useUpdateNotices();
  const openSettings = useOpenSettings();
  const name = world?.package?.name ?? t("yourWorld");
  const out =
    notices && enabled && offered(result) ? result?.latest?.commit : undefined;
  const ready = canAsk && known ? update?.commit : undefined;

  useEffect(() => {
    if (!out || seen() === `out:${out}` || seen() === `ready:${out}`) return;
    markSeen(`out:${out}`);
    const size = result?.size;
    const latest = result?.latest;
    const reason = latest ? reasonOf(latest) : null;
    toast.info(
      latest?.version
        ? t("versionOut", { name, version: shortVersion(latest.version) })
        : t("newVersionOut", { name }),
      {
        id: OUT_TOAST,
        description: [
          reason,
          size ? t("downloadSize", { size: formatBytes(size) }) : null,
          t("canBringInAfterDownload", { admin }),
        ]
          .filter(Boolean)
          .join(" "),
        duration: 20_000,
        action: {
          label: t("viewUpdate"),
          onAction: () => openSettings("updates"),
        },
      },
    );
    // Once per version: the names and setters change identity, not meaning.
  }, [out]);

  useEffect(() => {
    if (!notices) toast.dismiss(OUT_TOAST);
  }, [notices]);

  useEffect(() => {
    if (!ready || seen() === `ready:${ready}`) return;
    markSeen(`ready:${ready}`);
    const version = update ? versionLabel(update, t("unknownVersion")) : "";
    toast.info(
      version
        ? t("versionDownloaded", { name, version })
        : t("downloaded", { name }),
      {
        description: [
          update ? reasonOf(update) : null,
          t("canBringIn", { admin }),
        ]
          .filter(Boolean)
          .join(" "),
        duration: 20_000,
        action: {
          label: t("askAdmin", { admin }),
          onAction: openUpdateSaveDialog,
        },
      },
    );
  }, [ready]);

  return null;
}
