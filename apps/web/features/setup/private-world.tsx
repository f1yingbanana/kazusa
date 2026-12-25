"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useTranslations } from "use-intl";
import { useUiStore } from "@/lib/state/ui-store";
import { Fold, Folds } from "@/ui/fold";
import { OwnerSignIn } from "./owner-sign-in";
import { SetupFrame, SetupIntro } from "./setup-frame";

/** Someone the world doesn't know: it is its owner's and their friends'. */
export function PrivateWorld({ signInUrl }: { signInUrl?: string }) {
  const t = useTranslations("setup.privateWorld");
  const invite = useUiStore((state) => state.invite);

  if (invite === "opening")
    return (
      <SetupFrame>
        <p
          role="status"
          className="flex items-center gap-2.5 text-sm font-bold text-ui-ink"
        >
          <LoaderCircleIcon
            aria-hidden
            className="size-4 motion-safe:animate-ui-spin"
          />
          {t("opening")}
        </p>
      </SetupFrame>
    );

  return (
    <SetupFrame>
      <SetupIntro title={invite === "refused" ? t("refusedTitle") : t("title")}>
        {invite === "refused" ? t("refusedDescription") : t("description")}
      </SetupIntro>
      {signInUrl ? (
        <section
          aria-label={t("ownerTitle")}
          className="flex flex-col gap-3 border-t border-ui-line pt-4"
        >
          <h2 className="text-sm font-extrabold text-ui-ink">
            {t("ownerTitle")}
          </h2>
          <OwnerSignIn signInUrl={signInUrl} tone="soft" />
        </section>
      ) : (
        <Folds>
          <Fold value="owner" title={t("ownerTitle")}>
            <OwnerSignIn />
          </Fold>
        </Folds>
      )}
    </SetupFrame>
  );
}
