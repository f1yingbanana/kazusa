// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "@/lib/state/ui-store";
import { EntryLink } from "./entry-link";

describe("EntryLink", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  it("signs in with the token in the fragment, after taking it off the address bar", async () => {
    window.history.replaceState(null, "", "/?x=1#owner=se+cr&et=");
    let seen = "";
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      seen = window.location.hash;
      // Refused, so the test page isn't reloaded.
      return Response.json({ error: "no" }, { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(EntryLink));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
      token: "se+cr&et=",
    });
    expect(seen).toBe("");
    expect(window.location.search).toBe("?x=1");
  });

  it("opens a friend's invite, and says when it no longer works", async () => {
    window.history.replaceState(null, "", "/#invite=abc");
    let during: unknown;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      during = useUiStore.getState().invite;
      return Response.json({ error: "no" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(EntryLink));
    await vi.waitFor(() =>
      expect(useUiStore.getState().invite).toBe("refused"),
    );
    expect(during).toBe("opening");
    expect(fetchMock.mock.calls[0][0]).toBe("/join");
    expect(window.location.hash).toBe("");
  });

  it("does nothing without one", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState(null, "", "/#chats");
    render(createElement(EntryLink));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
