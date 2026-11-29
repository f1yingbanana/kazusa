"use client";

import { useSyncExternalStore } from "react";

const COOKIE = "kazusa-skipped-update";
const CHANGED = "kazusa:skipped-update";

export function skippedUpdateVersion(): string | null {
  const value = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  try {
    return value ? decodeURIComponent(value) : null;
  } catch {
    return null;
  }
}

export function skipUpdate(version: string): void {
  document.cookie = `${COOKIE}=${encodeURIComponent(version)}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  window.addEventListener("focus", listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("focus", listener);
  };
}

export function useSkippedUpdateVersion(): string | null {
  return useSyncExternalStore(subscribe, skippedUpdateVersion, () => null);
}
