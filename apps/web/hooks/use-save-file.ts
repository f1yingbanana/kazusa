"use client";

import { useState } from "react";
import { useTranslations } from "use-intl";
import { useCharacters } from "@/hooks/use-characters";
import { formatBytes } from "@/lib/format";
import type { FileProblem } from "../../kazusa/plugins/kazusa/src/world/file-problem.ts";

const POLL_MS = 1_000;

interface Packing {
  readonly ref: string;
  readonly progress?: { readonly percent: number };
  readonly name?: string;
  readonly error?: string;
  readonly about?: FileProblem;
}

/**
 * Downloads a save as a file of the whole world. The server makes it first,
 * which takes minutes for a big one, so this asks how far it is and hands it to
 * the browser once it's ready.
 */
export function useSaveFile() {
  const t = useTranslations("hooks.saves");
  const { byId } = useCharacters();
  const [preparing, setPreparing] = useState<{
    readonly ref: string;
    readonly percent: number;
  } | null>(null);

  const ask = async (init?: RequestInit): Promise<Packing | null> => {
    const response = await fetch("/saves/file", {
      cache: "no-store",
      ...init,
    });
    const body = (await response.json().catch(() => null)) as Packing | null;
    if (!response.ok) throw new Error(body?.error ?? t("actionError"));
    return body;
  };

  /** Why it couldn't be made, in the reader's own words if we have any. */
  const failure = (ref: string, file: Packing | null): string => {
    if (file && file.ref !== ref) return t("fileBusy");
    const about = file?.about;
    if (about?.problem === "key") {
      // Where they'd look for it, when it's a page they can open here.
      const [, id, page] =
        /^workspaces\/([^/]+)\/wiki\/(.+)\.md$/.exec(about.file) ?? [];
      const name = byId.get(id)?.name;
      return t("fileHasKey", {
        file: name ? t("wikiPage", { name, page }) : about.file,
      });
    }
    if (about?.problem === "empty") return t("fileEmpty");
    if (about?.problem === "no-room")
      return t("noRoom", {
        needed: formatBytes(about.needed),
        free: formatBytes(about.free),
      });
    return file?.error ?? t("actionError");
  };

  const download = async (ref: string) => {
    setPreparing({ ref, percent: 0 });
    try {
      let file = await ask({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ref }),
      });
      // Another page may be having one made: it's told of that one instead.
      while (file?.ref === ref && !file.name && !file.error) {
        setPreparing({ ref, percent: file.progress?.percent ?? 0 });
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        file = await ask();
      }
      if (file?.ref !== ref || file.error) throw new Error(failure(ref, file));
      const link = document.createElement("a");
      link.href = `/saves/file/download?ref=${encodeURIComponent(ref)}`;
      link.download = "";
      link.click();
    } finally {
      setPreparing(null);
    }
  };

  return { preparing, download };
}
