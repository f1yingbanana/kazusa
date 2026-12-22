"use client";

import type { ChatMessage } from "@kazusa/client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import useSWRImmutable from "swr/immutable";
import { buildUrl, request } from "@/lib/source/http";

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

  const { data, error, mutate } = useSWRImmutable(
    visible
      ? buildUrl("/kazusa/messages/translation", {
          chatId,
          messageId: message.id,
          sequence: message.sequence,
        })
      : null,
    (url) => request<{ text: string | null }>(url),
    { shouldRetryOnError: false },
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
