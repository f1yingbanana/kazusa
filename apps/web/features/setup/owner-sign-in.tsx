"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { Button } from "@/ui/button";
import { PasswordField } from "@/ui/field";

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
 * How this Kazusa's owner gets in: at `signInUrl` when whoever hosts it signs
 * its owner in (`KAZUSA_SIGN_IN_URL`), who then never sees a token; else with
 * the Gateway token.
 */
export function OwnerSignIn({
  signInUrl,
  tone = "primary",
}: {
  signInUrl?: string;
  tone?: "primary" | "soft";
}) {
  const t = useTranslations("setup.ownerSignIn");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (signInUrl)
    return (
      <Button
        tone={tone}
        className="self-start"
        icon={<ExternalLinkIcon aria-hidden />}
        render={<a href={signInUrl} />}
      >
        {t("signInAt", { host: new URL(signInUrl).host })}
      </Button>
    );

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
        description={t.rich("tokenDescription", {
          envVar: GATEWAY_TOKEN_ENV,
          path: GATEWAY_ENV_PATH,
          code: (chunks) => (
            <code className="font-[ui-monospace,monospace] wrap-anywhere text-ui-ink">
              {chunks}
            </code>
          ),
        })}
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
          tone={tone}
          pending={busy}
          disabled={!token.trim()}
        >
          {t("signIn")}
        </Button>
      </div>
    </form>
  );
}
