// @vitest-environment jsdom
import type { ObservedChatsResponse } from "@kazusa/client";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import useSWR, { SWRConfig, useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidateObservedLists } from "./cache";
import { observedChatKey, observedTextsKeyGetter } from "./http";

afterEach(cleanup);

function wrapper({ children }: { children: ReactNode }) {
  return createElement(
    SWRConfig,
    { value: { provider: () => new Map(), dedupingInterval: 0 } },
    children,
  );
}

const page = (ids: string[], more = false): ObservedChatsResponse => ({
  chats: ids.map((id) => ({ id, type: "direct", name: "", members: [] })),
  hasMore: more,
  ...(more ? { nextCursor: `1:${ids.at(-1)}` } : {}),
});

describe("reading observed chats again after a reconnect", () => {
  it("reads every loaded page of text chats again, not the pages it holds", async () => {
    const fetcher = vi.fn(async ([, , , before]: readonly unknown[]) =>
      before === null ? page(["a"], true) : page(["b"]),
    );
    const { result } = renderHook(
      () => ({
        // As `useObservedTexts` reads them.
        list: useSWRInfinite(observedTextsKeyGetter(""), fetcher, {
          revalidateOnFocus: false,
          revalidateIfStale: false,
          revalidateFirstPage: false,
        }),
        config: useSWRConfig(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.data).toHaveLength(1));
    await act(async () => void (await result.current.list.setSize(2)));
    await waitFor(() => expect(result.current.list.data).toHaveLength(2));
    expect(fetcher).toHaveBeenCalledTimes(2);

    fetcher.mockImplementation(async ([, , , before]: readonly unknown[]) =>
      before === null ? page(["c", "a"], true) : page(["b"]),
    );
    const { cache, mutate } = result.current.config;
    await act(async () => void (await revalidateObservedLists(cache, mutate)));
    await waitFor(() =>
      expect(result.current.list.data?.[0].chats.map((c) => c.id)).toEqual([
        "c",
        "a",
      ]),
    );
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("reads a chat a view shows by id again", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(["old"]))
      .mockResolvedValueOnce(page(["renamed"]));
    const { result } = renderHook(
      () => ({
        chat: useSWR(observedChatKey("x"), read, {
          revalidateOnFocus: false,
          revalidateIfStale: false,
        }),
        config: useSWRConfig(),
      }),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.chat.data?.chats[0].id).toBe("old"),
    );
    const { cache, mutate } = result.current.config;
    await act(async () => void (await revalidateObservedLists(cache, mutate)));
    await waitFor(() =>
      expect(result.current.chat.data?.chats[0].id).toBe("renamed"),
    );
  });
});
