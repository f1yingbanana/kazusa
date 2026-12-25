"use client";

import { useEffect } from "react";
import { setInvite } from "@/lib/state/ui-store";

const ROUTE = { owner: "/owner", invite: "/join" } as const;

/**
 * A link that lets someone in: `/#owner=<the Gateway token>`, as whoever
 * started this server can hand its owner (a container given
 * `KAZUSA_OWNER_TOKEN`), or a friend's `/#invite=<theirs>` from Settings →
 * Sharing. The token stays in the fragment, which never reaches a server or a
 * log, and leaves the address bar before anything else happens. The token is
 * all that follows the `=`, whatever characters it has.
 */
export function EntryLink() {
  useEffect(() => {
    const link = /^#(owner|invite)=(.+)$/.exec(window.location.hash);
    if (!link) return;
    const kind = link[1] as keyof typeof ROUTE;
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    if (kind === "invite") setInvite("opening");
    void fetch(ROUTE[kind], {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: link[2] }),
    })
      .then((response) => response.ok)
      .catch(() => false)
      .then((ok) => {
        if (ok) window.location.reload();
        else if (kind === "invite") setInvite("refused");
      });
  }, []);
  return null;
}
