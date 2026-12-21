import type { CharacterStatus } from "@kazusa/client";
import { useCallback } from "react";
import { useProviderLabel } from "@/hooks/use-providers";

type Failure = NonNullable<CharacterStatus["failure"]>;

export interface FailureText {
  /** What went wrong and what happens next, for a player. */
  readonly text: string;
  /** Whether the fix is under Settings, Models: credit, a key or the model. */
  readonly settings: boolean;
}

/**
 * The host's text is written for its own Control UI and command line ("open
 * Settings → Logs", "run `openclaw models auth`"), so a failure is told from
 * its reason instead, with the provider's own name.
 */
export function failureText(
  failure: Pick<Failure, "error" | "reason" | "provider">,
  label: (provider: string) => string,
  { linked = false }: { linked?: boolean } = {},
): FailureText {
  // With a link to Models beside it, the text needn't say where.
  const told = linked ? "" : " under Models";
  // A bare id (`openrp`) reads as a typo: say who in general terms until the
  // provider's name is known, and to visitors, who can't read the list.
  const known = failure.provider ? label(failure.provider) : undefined;
  const name = known && known !== failure.provider ? known : "The AI service";
  const credit = failure.provider === "openrp" ? "Diamonds" : "credit";
  const again = "They'll try again on their next turn.";
  switch (failure.reason) {
    case "billing":
      return {
        text: `${name} is out of ${credit}. Add more, or pick another model${told}.`,
        settings: true,
      };
    case "auth":
    case "auth_permanent":
      return {
        text: `${name} rejected its key. Check the key${told}.`,
        settings: true,
      };
    case "session_expired":
      return {
        text: `${name} needs you to sign in again${told}.`,
        settings: true,
      };
    case "no_key":
      return {
        text: `No key is saved for ${name}. Add one${told}, or pick another model.`,
        settings: true,
      };
    case "model_not_found":
      return {
        text: `${name} doesn't offer this model anymore. Pick another${told}.`,
        settings: true,
      };
    case "rate_limit":
      return {
        text: `${name} is limiting how often it answers. ${again}`,
        settings: false,
      };
    case "overloaded":
      return { text: `${name} is overloaded. ${again}`, settings: false };
    case "server_error":
      return {
        text: `${name} had an error on its side. ${again}`,
        settings: false,
      };
    case "timeout":
      return {
        text: `${name} took too long to answer or dropped the connection. ${again}`,
        settings: false,
      };
    case "context_overflow":
      return {
        text: "This turn had more to read than the model can take at once.",
        settings: true,
      };
    case "tool_loop":
      return {
        text: `They kept repeating a tool call that failed, so the turn was stopped. ${again}`,
        settings: false,
      };
    case "format":
      return {
        text: `${name} turned the request down as malformed. ${again}`,
        settings: false,
      };
    case "empty_response":
      return {
        text: `${name} sent back an empty answer. ${again}`,
        settings: false,
      };
    case "tls_certificate":
      return {
        text: `${name} couldn't be reached securely. ${again}`,
        settings: false,
      };
  }
  // Text about OpenClaw's tools or its own workings says nothing a player can
  // use, such as a failure kept from before reasons were.
  return /openclaw|control ui|auth profile|unavailable profiles|api key/i.test(
    failure.error,
  )
    ? { text: `${name} couldn't finish this turn. ${again}`, settings: false }
    : { text: failure.error, settings: false };
}

/** `failureText` with the provider names this world knows. */
export function useFailureText(
  options: { linked?: boolean } = {},
): (failure: Pick<Failure, "error" | "reason" | "provider">) => FailureText {
  const label = useProviderLabel();
  const linked = options.linked ?? false;
  return useCallback(
    (failure) => failureText(failure, label, { linked }),
    [label, linked],
  );
}
