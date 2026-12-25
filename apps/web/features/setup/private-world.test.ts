// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "@/lib/i18n/testing";
import { setInvite } from "@/lib/state/ui-store";
import { PrivateWorld } from "./private-world";

afterEach(() => {
  cleanup();
  setInvite(null);
});

describe("PrivateWorld", () => {
  it("tells a stranger to ask for an invite, and lets the owner sign in", () => {
    render(createElement(PrivateWorld));
    expect(
      screen.getByRole("heading", { name: "This world is private" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Gateway token")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Is this your world?" }),
    );
    expect(screen.getByLabelText("Gateway token")).toBeTruthy();
  });

  it("sends a hosted world's owner where they sign in, with no token to find", () => {
    render(
      createElement(PrivateWorld, { signInUrl: "https://host.example/worlds" }),
    );
    expect(
      screen
        .getByRole("link", { name: "Sign in at host.example" })
        .getAttribute("href"),
    ).toBe("https://host.example/worlds");
    expect(screen.queryByLabelText("Gateway token")).toBeNull();
  });

  it("says when an invite link no longer works", () => {
    setInvite("refused");
    render(createElement(PrivateWorld));
    expect(
      screen.getByRole("heading", {
        name: "This invite link no longer works",
      }),
    ).toBeTruthy();
  });
});
