import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { parseAuthMode } from "@kazusa/client";
import { OwnerGate } from "@/features/setup/owner-gate";
import { PrivateWorld } from "@/features/setup/private-world";
import { SetupGuide } from "@/features/setup/setup-guide";
import { StartOver } from "@/features/setup/start-over";
import { Shell } from "@/features/shell/shell";
import { LOCALE_COOKIE, localeFor } from "@/lib/i18n/locales";
import { messagesFor } from "@/lib/i18n/messages";
import { I18nProvider } from "@/lib/i18n/provider";
import { setup } from "@/lib/setup/setup";
import {
  AuthError,
  isAllowedHost,
  PrivateWorldError,
  resolveViewer,
} from "@/lib/auth/access";
import { ownerSignInUrl } from "@/lib/auth/owner-session";

/**
 * Who is looking decides everything here, so all of it is read per request,
 * inside the boundary; the shell around it is the same for everyone.
 */
export default function Page() {
  return (
    <Suspense>
      <InLanguage />
    </Suspense>
  );
}

/** The app's text in the language picked here, or the browser's own. */
async function InLanguage() {
  const locale = localeFor(
    (await cookies()).get(LOCALE_COOKIE)?.value,
    (await headers()).get("accept-language"),
  );
  const messages = messagesFor(locale);
  return (
    <I18nProvider locale={locale} messages={messages}>
      <Entry messages={messages} />
    </I18nProvider>
  );
}

async function Entry({
  messages,
}: {
  messages: ReturnType<typeof messagesFor>;
}) {
  // Only ever for the request at hand: who is signed in is checked against the
  // time, and whether a world is set up is read off the disk.
  await connection();
  let viewer;
  try {
    const reqHeaders = await headers();
    viewer = resolveViewer(reqHeaders);
    if (!isAllowedHost(reqHeaders.get("host")))
      return <p>{messages.entry.openAtLocalhost}</p>;
  } catch (err) {
    if (err instanceof PrivateWorldError)
      return setup.outdated() || !setup.configured() ? (
        <OwnerGate signInUrl={ownerSignInUrl()} />
      ) : (
        <PrivateWorld signInUrl={ownerSignInUrl()} />
      );
    if (err instanceof AuthError) {
      return <p>{err.message}</p>;
    }
    return <p>{messages.entry.authMisconfigured}</p>;
  }
  // Only this machine's Kazusa has a setup step: the desktop, or its public
  // frontend (`npm run public`). A hosted frontend learns whether its world is
  // up from its Gateway, so it never touches local setup machinery.
  const mode = parseAuthMode(process.env.KAZUSA_AUTH_MODE);
  const ownMachine =
    mode === "local" || (mode === "public" && viewer.signIn === true);
  // Kazusa was updated past a world an older version made, or there is none.
  if (ownMachine && (setup.outdated() || !setup.configured())) {
    // Setting up writes keys and downloads worlds: the owner signs in first.
    if (viewer.role !== "owner")
      return <OwnerGate signInUrl={ownerSignInUrl()} />;
    if (setup.outdated()) return <StartOver />;
    return <SetupGuide status={await setup.status()} />;
  }
  return <Shell />;
}
