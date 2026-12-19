"use client";

import { useEffect } from "react";

/**
 * A sign-in link: `/#owner=<the Gateway token>`, as whoever started this server
 * can hand its owner (a container given `KAZUSA_OWNER_TOKEN`). The token stays
 * in the fragment, which never reaches a server or a log, and leaves the
 * address bar before anything else happens. The token is all that follows
 * `owner=`, whatever characters it has.
 */
export function OwnerLink() {
  useEffect(() => {
    const token = /^#owner=(.+)$/.exec(window.location.hash)?.[1];
    if (!token) return;
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    void fetch("/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((response) => {
        if (response.ok) window.location.reload();
      })
      .catch(() => undefined);
  }, []);
  return null;
}
