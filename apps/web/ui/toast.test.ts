// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toasts, toast, type ToastData } from "./toast";

describe("Toasts", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    Element.prototype.getAnimations ??= () => [];
    toast.dismiss();
  });

  afterEach(() => {
    toast.dismiss();
    window.matchMedia = originalMatchMedia;
    cleanup();
  });

  it("anchors to bottom on narrow mobile viewports and top on desktop", () => {
    let mobile = true;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 767px") ? mobile : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;

    const view = render(createElement(Toasts));
    act(() => {
      toast.info("Kivotos 0.5.1 is out", {
        description: "88 KB to download.",
        action: { label: "View update", onAction: () => {} },
      });
    });

    const mobileRegion = screen.getByRole("region", { name: "Notifications" });
    expect(mobileRegion.getAttribute("data-side")).toBe("bottom");

    view.unmount();
    toast.dismiss();
    mobile = false;

    render(createElement(Toasts));
    act(() => {
      toast.info("Kivotos 0.5.1 is out");
    });

    const desktopRegion = screen.getByRole("region", {
      name: "Notifications",
    });
    expect(desktopRegion.getAttribute("data-side")).toBe("top");
  });

  it("opens a link beside the action in a new tab, and stays", () => {
    const onDismiss = vi.fn();
    const onAction = vi.fn();
    render(createElement(Toasts));
    act(() => {
      toast.info("Kazusa 0.5.1 is out", {
        duration: Infinity,
        action: { label: "View update", onAction },
        data: {
          link: { label: "Release notes", href: "#notes" },
        } satisfies ToastData,
        onDismiss,
      });
    });
    const link = screen.getByRole("link", { name: "Release notes" });
    expect(link.getAttribute("href")).toBe("#notes");
    expect(link.getAttribute("target")).toBe("_blank");
    fireEvent.click(link);
    expect(onAction).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "View update" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("has no link unless it's given one", () => {
    render(createElement(Toasts));
    act(() => {
      toast.info("Saved");
    });
    expect(screen.queryByRole("link")).toBeNull();
  });
});
