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
): FailureText {
  const name = failure.provider ? label(failure.provider) : "The model";
  const credit = failure.provider === "openrp" ? "Diamonds" : "credit";
  const again = "They'll try again on their next turn.";
  switch (failure.reason) {
    case "billing":
      return {
        text: `${name} is out of ${credit}. Add more, or pick another model under Models.`,
        settings: true,
      };
    case "auth":
    case "auth_permanent":
      return {
        text: `${name} rejected its key. Check the key under Models.`,
        settings: true,
      };
    case "session_expired":
      return {
        text: `${name} needs you to sign in again under Models.`,
        settings: true,
      };
    case "no_key":
      return {
        text: `No key is saved for ${name}. Add one under Models, or pick another model.`,
        settings: true,
      };
    case "model_not_found":
      return {
        text: `${name} doesn't offer this model anymore. Pick another under Models.`,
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
  // Text that sends a player to OpenClaw's own tools says nothing they can use.
  return /openclaw|control ui/i.test(failure.error)
    ? { text: `${name} couldn't finish this turn. ${again}`, settings: false }
    : { text: failure.error, settings: false };
}

/** `failureText` with the provider names this world knows. */
export function useFailureText(): (
  failure: Pick<Failure, "error" | "reason" | "provider">,
) => FailureText {
  const label = useProviderLabel();
  return useCallback((failure) => failureText(failure, label), [label]);
}
