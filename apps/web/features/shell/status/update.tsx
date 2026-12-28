"use client";

import { TextButton } from "@/ui/button";
import { CircleArrowUpIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslations } from "use-intl";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSkippedUpdateVersion } from "@/lib/update/skipped";
import { useAnnouncedRelease } from "@/hooks/use-update";
import {
  dismissUpdate,
  useDismissedUpdateVersion,
  useUpdateNotices,
} from "@/lib/state/preferences-store";
import { toast } from "@/ui/toast";
import { useOpenSettings } from "../../settings/search-params";
import { STATUS_LINK } from "./look";

/**
 * The newer Kazusa to tell the owner about, unless they skipped it or want no
 * notices. `open` shows it in Settings → Updates.
 */
export function useKazusaUpdate() {
  const release = useAnnouncedRelease();
  const skipped = useSkippedUpdateVersion();
  const notices = useUpdateNotices();
  const openSettings = useOpenSettings();
  const told = notices && release?.version !== skipped ? release : null;
  return {
    version: told?.version,
    hosted: told?.hosted ?? false,
    open: () => openSettings("updates"),
  };
}

/**
 * A newer Kazusa, once its downloads are up: a notice that stays until it's
 * dismissed, and this item until Kazusa is updated.
 */
export function UpdateItem() {
  const t = useTranslations("shell.status.update");
  const { version, open } = useKazusaUpdate();
  const dismissed = useDismissedUpdateVersion();
  const desktop = useMediaQuery("(min-width: 768px)");
  const shown = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const id = version ? `update:${version}` : null;
    // Updated from another page, superseded, or notices were turned off.
    if (shown.current && shown.current !== id) {
      toast.dismiss(shown.current);
      shown.current = null;
    }
    if (!desktop || !version || !id || dismissed === version) {
      if (shown.current) toast.dismiss(shown.current);
      shown.current = null;
      return;
    }
    shown.current = id;
    toast.info(t("availableTitle", { version }), {
      id,
      description: t("availableDescription"),
      duration: Infinity,
      action: {
        label: t("viewUpdate"),
        onAction: () => {
          dismissUpdate(version);
          openRef.current();
        },
      },
      onDismiss: () => dismissUpdate(version),
    });
  }, [version, dismissed, desktop, t]);

  if (!version) return null;
  return (
    <TextButton className={STATUS_LINK} onClick={open}>
      <CircleArrowUpIcon aria-hidden />
      {t("button", { version })}
    </TextButton>
  );
}
