import { expect, it } from "vitest";
import { failureText } from "./failure-text";

const label = (id: string) =>
  ({ openrp: "OpenRP", venice: "Venice" })[id] ?? id;

it("says a provider is out of credit, in Diamonds on OpenRP", () => {
  expect(
    failureText(
      {
        error:
          'Auth profile "openrp:manual" is temporarily unavailable for openrp/venice/google-gemma-4-31b-it.',
        reason: "billing",
        provider: "openrp",
      },
      label,
    ),
  ).toEqual({
    text: "OpenRP is out of Diamonds. Add more, or pick another model under Models.",
    settings: true,
  });
  expect(
    failureText({ error: "x", reason: "billing", provider: "venice" }, label)
      .text,
  ).toBe(
    "Venice is out of credit. Add more, or pick another model under Models.",
  );
});

it("says a passing problem fixes itself", () => {
  expect(
    failureText(
      {
        error: "LLM request timed out.",
        reason: "timeout",
        provider: "venice",
      },
      label,
    ),
  ).toEqual({
    text: "Venice took too long to answer or dropped the connection. They'll try again on their next turn.",
    settings: false,
  });
});

it("never sends a player to OpenClaw's own tools", () => {
  expect(
    failureText(
      {
        error:
          "⚠️ OpenClaw couldn't finish this reply. For details, open Settings → Logs in the Control UI or run `openclaw logs --follow` in your terminal.",
        provider: "venice",
      },
      label,
    ).text,
  ).toBe(
    "Venice couldn't finish this turn. They'll try again on their next turn.",
  );
});

it("keeps a text it has no reason for", () => {
  expect(failureText({ error: "Brain stuck." }, label)).toEqual({
    text: "Brain stuck.",
    settings: false,
  });
});
