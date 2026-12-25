"use client";

import { useTranslations } from "use-intl";
import { OwnerSignIn } from "./owner-sign-in";
import { SetupFrame, SetupIntro } from "./setup-frame";

/**
 * A public frontend whose world isn't set up yet: setting it up writes keys and
 * downloads worlds onto this machine, so the owner signs in first.
 */
export function OwnerGate({ signInUrl }: { signInUrl?: string }) {
  const t = useTranslations("setup.ownerGate");
  return (
    <SetupFrame>
      <SetupIntro title={t("title")}>{t("description")}</SetupIntro>
      <OwnerSignIn signInUrl={signInUrl} />
    </SetupFrame>
  );
}
