"use client";

import type { ChatMessage } from "@kazusa/client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import useSWRImmutable from "swr/immutable";
import { buildUrl, KazusaApiError, request } from "@/lib/source/http";

export function TranslatedMessage({
  chatId,
  message,
  children = message.text,
  subtitle = false,
}: {
  chatId: string;
  message: Pick<ChatMessage, "id" | "sequence" | "text">;
  children?: ReactNode;
  subtitle?: boolean;
}) {
  const original = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible || !original.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setVisible(true);
    });
    observer.observe(original.current);
    return () => observer.disconnect();
  }, [visible]);

  const { data, error, isValidating, mutate } = useSWRImmutable(
    visible
      ? buildUrl("/kazusa/messages/translation", {
          chatId,
          messageId: message.id,
          sequence: message.sequence,
        })
      : null,
    (url) => request<{ text: string | null }>(url),
    {
      // A live line can be rendered while its history lookup catches up.
      onErrorRetry: (failure, _key, _config, revalidate, { retryCount }) => {
        if (!(failure instanceof KazusaApiError) || failure.status !== 404)
          return;
        if (retryCount > 2) return;
        setTimeout(() => void revalidate({ retryCount }), retryCount * 750);
      },
    },
  );

  return (
    <>
      {subtitle && data?.text ? <span lang="zh-CN">{data.text}</span> : null}
      <span
        ref={original}
        className={
          subtitle && data?.text ? "mt-1 block text-sm text-ui-soft" : undefined
        }
      >
        {children}
      </span>
      {data?.text && !subtitle ? (
        <span
          lang="zh-CN"
          className="mt-2 block border-t border-current/20 pt-2"
        >
          <span className="mb-0.5 block text-xs opacity-70">简体中文译文</span>
          <span>{data.text}</span>
        </span>
      ) : visible && isValidating && data === undefined ? (
        <span role="status" className="mt-2 block text-xs opacity-70">
          正在翻译…
        </span>
      ) : error ? (
        <button
          type="button"
          className="mt-2 block text-xs underline"
          onClick={() => void mutate()}
        >
          翻译失败，重试
        </button>
      ) : null}
    </>
  );
}
