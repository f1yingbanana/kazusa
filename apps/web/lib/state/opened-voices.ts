import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** Older ones go back to unopened: nobody scrolls that far to notice. */
const MOST = 500;

/**
 * The voice messages opened in this browser, played or read, newest last: their
 * words stay out, and their play button no longer stands out.
 */
export const useOpenedVoices = create<{ readonly ids: readonly string[] }>()(
  persist(() => ({ ids: [] as readonly string[] }), {
    name: "kazusa-opened-voices",
    version: 1,
    storage: createJSONStorage(() => window.localStorage),
    merge: (kept, now) => {
      const ids = (kept as { ids?: unknown } | undefined)?.ids;
      return Array.isArray(ids)
        ? { ids: ids.filter((id): id is string => typeof id === "string") }
        : now;
    },
  }),
);

export function openVoice(id: string): void {
  const { ids } = useOpenedVoices.getState();
  if (ids.includes(id)) return;
  try {
    useOpenedVoices.setState({ ids: [...ids, id].slice(-MOST) });
  } catch {
    // Storage blocked or full: it is opened until the page is left.
  }
}
