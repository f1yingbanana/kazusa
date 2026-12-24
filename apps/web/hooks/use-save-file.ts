"use client";

import { useState } from "react";
import { useTranslations } from "use-intl";

const POLL_MS = 1_000;

interface Packing {
  readonly ref: string;
  readonly progress?: { readonly percent: number };
  readonly name?: string;
  readonly error?: string;
}

/**
 * Downloads a save as a file of the whole world. The server makes it first,
 * which takes minutes for a big one, so this asks how far it is and hands it to
 * the browser once it's ready.
 */
export function useSaveFile() {
  const t = useTranslations("hooks.saves");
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

  const download = async (ref: string) => {
    setPreparing({ ref, percent: 0 });
    try {
      let file = await ask({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ref }),
      });
      while (file && !file.name && !file.error) {
        setPreparing({ ref: file.ref, percent: file.progress?.percent ?? 0 });
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        file = await ask();
      }
      if (!file || file.error) throw new Error(file?.error ?? t("actionError"));
      const link = document.createElement("a");
      link.href = "/saves/file/download";
      link.download = "";
      link.click();
    } finally {
      setPreparing(null);
    }
  };

  return { preparing, download };
}
