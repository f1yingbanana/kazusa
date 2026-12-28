// @vitest-environment jsdom
import { act, cleanup } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/lib/i18n/testing";
import {
  resetPreferences,
  setUpdateNotices,
} from "@/lib/state/preferences-store";
import { WorldUpdateNotice } from "./world-update-notice";

const mocks = vi.hoisted(() => ({
  downloaded: false,
  toast: vi.fn(),
  dismiss: vi.fn(),
}));
const LATEST = { commit: "abc1234", version: "2.0.0" };

vi.mock("@/hooks/use-world-update", async (original) => ({
  ...(await original<typeof import("@/hooks/use-world-update")>()),
  useWorldUpdate: () => ({
    update: mocks.downloaded ? LATEST : undefined,
    admin: "Arona",
    known: true,
    canAsk: true,
  }),
  useWorldCheck: () => ({
    enabled: true,
    result: { newer: true, downloaded: mocks.downloaded, latest: LATEST },
  }),
}));
vi.mock("@/lib/source/provider", () => ({
  useSources: () => ({ world: { package: { name: "Kivotos" } } }),
}));
vi.mock("@/ui/toast", () => ({
  toast: { info: mocks.toast, dismiss: mocks.dismiss },
}));
vi.mock("../settings/search-params", () => ({
  useOpenSettings: () => vi.fn(),
}));

beforeEach(() => {
  mocks.downloaded = false;
  window.localStorage.clear();
  resetPreferences();
  vi.clearAllMocks();
});
afterEach(cleanup);

it("says a new version of the world is out, unless notices are off", () => {
  setUpdateNotices(false);
  render(createElement(WorldUpdateNotice)).unmount();
  expect(mocks.toast).not.toHaveBeenCalled();
  setUpdateNotices(true);
  render(createElement(WorldUpdateNotice));
  expect(mocks.toast).toHaveBeenCalledOnce();
});

it("takes the notice down when notices are turned off", () => {
  render(createElement(WorldUpdateNotice));
  expect(mocks.dismiss).not.toHaveBeenCalled();
  act(() => setUpdateNotices(false));
  expect(mocks.dismiss).toHaveBeenCalledExactlyOnceWith(
    mocks.toast.mock.calls[0][1].id,
  );
});

it("says a version they downloaded is ready even with notices off", () => {
  mocks.downloaded = true;
  setUpdateNotices(false);
  render(createElement(WorldUpdateNotice));
  expect(mocks.toast).toHaveBeenCalledOnce();
});
