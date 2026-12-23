"use client";

import { useState } from "react";
import { useTranslations } from "use-intl";
import { Button } from "@/ui/button";
import { PasswordField } from "@/ui/field";
import { SetupFrame } from "./setup-frame";

const GATEWAY_TOKEN_ENV = "OPENCLAW_GATEWAY_TOKEN";
const GATEWAY_ENV_PATH = "apps/kazusa/world/.state/.env";

async function postOwnerToken(token: string, fallbackError: string) {
  const response = await fetch("/owner", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch(() => null);
  if (response?.ok) return;
  const body = (await response?.json().catch(() => null)) as {
    error?: string;
  } | null;
  throw new Error(body?.error ?? fallbackError);
}

/**
 * A public frontend whose world isn't set up yet: setting it up writes keys and
 * downloads worlds onto this machine, so the owner signs in first.
 */
export function OwnerGate() {
  const t = useTranslations("setup.ownerGate");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await postOwnerToken(token, t("unreachable"));
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <SetupFrame>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-extrabold tracking-[-0.015em] text-ui-ink">
          {t("title")}
        </h1>
        <p className="text-sm leading-relaxed text-pretty text-ui-soft">
          {t.rich("description", {
            envVar: GATEWAY_TOKEN_ENV,
            path: GATEWAY_ENV_PATH,
            code: (chunks) => (
              <code className="font-[ui-monospace,monospace] text-xs text-ui-ink">
                {chunks}
              </code>
            ),
          })}
        </p>
      </div>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <PasswordField
          label={t("tokenLabel")}
          autoComplete="current-password"
          placeholder={t("tokenPlaceholder")}
          value={token}
          disabled={busy}
          error={error}
          onValueChange={(next) => {
            setToken(next);
            setError(undefined);
          }}
        />
        <div>
          <Button
            type="submit"
            tone="primary"
            pending={busy}
            disabled={!token.trim()}
          >
            {t("signIn")}
          </Button>
        </div>
      </form>
    </SetupFrame>
  );
}
