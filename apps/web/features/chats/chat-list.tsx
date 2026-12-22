"use client";

import type { CharacterSummary } from "@kazusa/client";
import { EyeIcon, SquarePenIcon, TerminalIcon } from "lucide-react";
import { useQueryStates } from "nuqs";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useAccess } from "@/hooks/use-access";
import { useCharacters } from "@/hooks/use-characters";
import { useSimNow } from "@/hooks/use-clock";
import { useChats } from "@/hooks/use-chats";
import { useObservedTexts } from "@/hooks/use-observed-chats";
import { usePlay } from "@/hooks/use-play";
import { useSelfIn } from "@/hooks/use-self";
import { formatListTimestamp } from "@/lib/format";
import { useRealtimeStore } from "@/lib/live/realtime-state";
import { messagePreview } from "@/lib/source/chats/display";
import type { ChatInfo } from "@/lib/source/chats/types";
import { useSources } from "@/lib/source/provider";
import { setDraftChat } from "@/lib/state/chat-draft";
import { serializeEntityRef } from "@/lib/state/entity-ref";
import { matchesQuery } from "@/lib/state/grouping";
import { useWatchlist } from "@/lib/state/preferences-store";
import { markQuietSelection } from "@/lib/state/ui-store";
import { AvatarStack } from "@/ui/avatar";
import { Button, IconButton } from "@/ui/button";
import { SearchInput } from "@/ui/input";
import {
  Badge,
  FilterChip,
  ListPane,
  ListPaneScroll,
  ListRow,
  ListRows,
} from "@/ui/list";
import { EmptySeats } from "@/ui/empty-seats";
import { Note } from "@/ui/note";
import { NO_FAVORITES } from "../characters/favorites";
import { Segmented, SegmentedItem } from "@/ui/segmented";
import { chatIcon } from "../entities/chat-meta";
import { CharacterAvatar } from "../characters/character-avatar";
import { CHAT_FILTERS, CONSOLE_DM, chatsParsers } from "./search-params";
import { NewChat } from "./new-chat";
import { conversationParsers, conversationPatch } from "./open";

type Show = (typeof CHAT_FILTERS)[number];

const FILTERS: Record<Show, { label: string; placeholder: string }> = {
  all: { label: "全部", placeholder: "搜索全部聊天" },
  direct: { label: "私信", placeholder: "搜索私信" },
  group: { label: "群聊", placeholder: "搜索群聊" },
  favorites: { label: "收藏", placeholder: "搜索收藏" },
};

interface Row {
  readonly chat: ChatInfo;
  readonly mine: boolean;
}

/**
 * Texts, newest first. Each filter includes both the player's own chats and
 * those they can read along with. A character's "Their chats" temporarily
 * replaces the filter with that character's conversations.
 */
export function ChatList({ onNavigated }: { onNavigated?: () => void }) {
  const { world } = useSources();
  const { canManage } = useAccess();
  const selfOf = useSelfIn();
  const { canAct } = usePlay();
  const { chats: mine, isLoading, error, reload } = useChats();
  const { characters, byId } = useCharacters();
  const now = useSimNow();
  const unread = useRealtimeStore((state) => state.unreadByChat);
  const [params, setParams] = useQueryStates({
    ...conversationParsers,
    "chats.member": chatsParsers["chats.member"],
    "chats.dm": chatsParsers["chats.dm"],
    "chats.show": chatsParsers["chats.show"],
  });
  const [query, setQuery] = useState("");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const member = params["chats.member"];
  const show = member ? "all" : params["chats.show"];
  const kind = show === "direct" || show === "group" ? show : undefined;
  const watchlist = useWatchlist();
  const favorite = new Set(watchlist);
  const q = query.trim().toLowerCase();
  // Others' chats are many: the server filters them and sends a page at a time.
  const searched = useDeferredValue(q);
  const named = useMemo(
    () =>
      searched
        ? characters.filter((c) => matchesQuery(c, searched)).map((c) => c.id)
        : [],
    [characters, searched],
  );
  const observed = useObservedTexts(
    show === "favorites" && !favorite.size
      ? null
      : {
          kind,
          member: member || undefined,
          anyOf: show === "favorites" ? watchlist : undefined,
          query: searched,
          named,
        },
  );

  const all = useMemo((): Row[] => {
    const mineIds = new Set(mine.map((c) => c.id));
    return [
      ...mine.map((chat): Row => ({ chat, mine: true })),
      ...observed.chats
        .filter((chat) => !mineIds.has(chat.id))
        .map((chat): Row => ({ chat, mine: false })),
    ].filter((row) => row.chat.type !== "huddle");
  }, [mine, observed.chats]);

  const rows = all
    .filter(
      (row) =>
        (member
          ? row.chat.members.includes(member)
          : show === "favorites"
            ? row.chat.members.some((m) => favorite.has(m))
            : !kind || row.chat.type === kind) &&
        (!q ||
          row.chat.name.toLowerCase().includes(q) ||
          row.chat.lastMessage?.text.toLowerCase().includes(q) ||
          row.chat.members.some((m) => {
            const c = byId.get(m);
            return c ? matchesQuery(c, q) : false;
          })),
    )
    .sort(
      (a, b) =>
        (b.chat.lastMessage?.timestamp ?? 0) -
        (a.chat.lastMessage?.timestamp ?? 0),
    );

  function open(chat: ChatInfo) {
    const patch = conversationPatch(chat, selfOf(chat));
    if (patch.sel) markQuietSelection(serializeEntityRef(patch.sel));
    void setParams(patch);
    onNavigated?.();
  }

  const loadError = error ?? observed.error;
  function retry() {
    if (error) void reload();
    if (observed.error) void observed.reload();
  }

  const placeholder = member
    ? `Search ${byId.get(member)?.name ?? member}'s chats`
    : FILTERS[show].placeholder;
  const empty = q
    ? `没有找到与“${query}”匹配的聊天。`
    : isLoading || observed.isLoading
      ? "正在加载聊天…"
      : member
        ? "还没有给其他人发过消息。"
        : show === "direct"
          ? "暂无私信。"
          : show === "group"
            ? "暂无群聊。"
            : "暂无聊天。开始发消息后，对话会显示在这里。";

  return (
    <ListPane
      head={
        <>
          <SearchInput
            aria-label="搜索聊天"
            placeholder={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {canManage && world?.console ? (
            <IconButton
              label="控制台"
              title="控制台"
              onClick={() =>
                void setParams({ "chats.id": null, "chats.dm": CONSOLE_DM })
              }
            >
              <TerminalIcon aria-hidden />
            </IconButton>
          ) : null}
          <IconButton
            label="新建聊天"
            title={canAct ? "新建聊天" : "选定要扮演的角色后即可开始聊天"}
            disabled={!canAct}
            onClick={() => setNewChatOpen(true)}
          >
            <SquarePenIcon aria-hidden />
          </IconButton>
        </>
      }
    >
      <div className="flex items-center gap-1.5 pb-3">
        {member ? (
          <FilterChip
            clearLabel="重新显示全部聊天"
            onClear={() => void setParams({ "chats.member": null })}
          >
            {`${byId.get(member)?.name ?? member} 的聊天`}
          </FilterChip>
        ) : (
          <Segmented<Show>
            aria-label="筛选聊天"
            value={show}
            onValueChange={(next) =>
              next && void setParams({ "chats.show": next })
            }
            className="flex-1"
          >
            {CHAT_FILTERS.map((value) => (
              <SegmentedItem
                key={value}
                value={value}
                className="flex-auto px-1.5 whitespace-nowrap"
              >
                {FILTERS[value].label}
              </SegmentedItem>
            ))}
          </Segmented>
        )}
      </div>

      <ListPaneScroll>
        {loadError ? (
          <Note
            inset="list"
            action={
              <Button tone="link" onClick={retry}>
                重试
              </Button>
            }
          >
            {rows.length > 0
              ? "部分聊天加载失败。"
              : "无法连接 Kazusa 服务器，聊天加载失败。"}
          </Note>
        ) : null}
        {rows.length === 0 && !loadError ? (
          show === "favorites" && !q && !isLoading && !observed.isLoading ? (
            favorite.size ? (
              <EmptySeats title="暂无收藏角色的聊天">
                收藏的角色暂时还没有发过消息。
              </EmptySeats>
            ) : (
              <EmptySeats title="暂无收藏">{NO_FAVORITES}</EmptySeats>
            )
          ) : (
            <Note inset="list">{empty}</Note>
          )
        ) : null}
        {rows.length > 0 ? (
          <ListRows>
            {rows.map(({ chat, mine: own }) => (
              <li key={chat.id}>
                <ChatRow
                  chat={chat}
                  own={own}
                  self={own ? selfOf(chat) : ""}
                  byId={byId}
                  unread={unread[chat.id] ?? 0}
                  now={now}
                  current={params["chats.id"] === chat.id}
                  onOpen={() => open(chat)}
                />
              </li>
            ))}
            {observed.hasMore && !observed.error ? (
              <MoreChats
                loading={observed.isLoadingMore}
                onMore={observed.loadMore}
              />
            ) : null}
          </ListRows>
        ) : null}
      </ListPaneScroll>

      <NewChat
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        onDirect={(id) => {
          void setParams({ view: "chats", "chats.id": null, "chats.dm": id });
          onNavigated?.();
        }}
        // A new group is a draft until its first message, so it isn't in the
        // lists yet; the conversation reads it from the draft store.
        onGroup={(chat) => {
          setDraftChat(chat);
          open(chat);
        }}
      />
    </ListPane>
  );
}

/** The end of what's loaded: more load as it scrolls into view. */
function MoreChats({
  loading,
  onMore,
}: {
  loading: boolean;
  onMore: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMore();
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onMore]);
  return (
    <li ref={ref} className="py-2 text-center">
      <Button tone="link" disabled={loading} onClick={onMore}>
        {loading ? "正在加载较早的聊天…" : "查看较早的聊天"}
      </Button>
    </li>
  );
}

function ChatRow({
  chat,
  own,
  self,
  byId,
  unread,
  now,
  current,
  onOpen,
}: {
  chat: ChatInfo;
  own: boolean;
  self: string;
  byId: ReadonlyMap<string, CharacterSummary>;
  unread: number;
  now: number;
  current: boolean;
  onOpen: () => void;
}) {
  const faces = chat.members
    .filter((id) => id !== self)
    .map((id) => byId.get(id))
    .filter((c): c is CharacterSummary => Boolean(c))
    .slice(0, 2);
  const last = chat.lastMessage;
  const preview = last
    ? messagePreview(last, chat, self, (id) => byId.get(id)?.name ?? "")
    : "No messages yet";
  const ChatTypeIcon = chatIcon(chat.type);
  return (
    <ListRow
      current={current}
      onClick={onOpen}
      leading={
        faces.length > 0 ? (
          <AvatarStack>
            {faces.map((c) => (
              <CharacterAvatar
                key={c.id}
                id={c.id}
                name={c.name}
                avatarUrl={c.avatarUrl}
                kind={c.kind}
              />
            ))}
          </AvatarStack>
        ) : (
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-ui-tint text-ui-soft [&_svg]:size-4.5">
            <ChatTypeIcon aria-hidden />
          </span>
        )
      }
      title={
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">{chat.name}</span>
          {chat.members.some((id) => id.startsWith("user:")) ? (
            <span className="shrink-0 rounded-full bg-ui-tint px-1.5 py-px text-[0.625rem] font-extrabold tracking-wide text-ui-soft uppercase">
              Admin
            </span>
          ) : null}
          {last && now ? (
            <span className="shrink-0 text-xs font-semibold text-ui-soft tabular-nums">
              {formatListTimestamp(last.timestamp, now)}
            </span>
          ) : null}
        </span>
      }
      sub={
        own ? (
          preview
        ) : (
          <>
            <EyeIcon
              aria-label="旁观中"
              className="me-1 inline size-3.5 align-[-0.15em]"
            />
            {preview}
          </>
        )
      }
      trailing={unread > 0 ? <Badge count={unread} label="未读" /> : null}
    />
  );
}
