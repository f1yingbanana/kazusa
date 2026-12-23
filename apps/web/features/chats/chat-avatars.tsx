"use client";

import type { Actor, CharacterSummary } from "@kazusa/client";
import type { ChatInfo } from "@/lib/source/chats/types";
import { AvatarStack, avatarCountClass } from "@/ui/avatar";
import { cx } from "@/ui/cx";
import { CharacterAvatar } from "../characters/character-avatar";

type Face = Pick<CharacterSummary, "id" | "name" | "avatarUrl"> & {
  kind?: CharacterSummary["kind"];
};

type Conversation = Pick<ChatInfo, "type" | "members">;

export interface ChatProfiles {
  byId: ReadonlyMap<string, Face>;
  operator: Actor;
  isLoading: boolean;
}

/**
 * Keep the header names and the icon in sync, including the viewer in larger
 * groups.
 */
export function chatRoster(
  chat: Conversation,
  self: string,
  { byId, operator, isLoading }: ChatProfiles,
) {
  const grid = chat.type === "group" && chat.members.length >= 3;
  const members = grid
    ? chat.members
    : chat.members.filter((id) => id !== self);
  const limit = grid && members.length === 4 ? 4 : 3;
  // The operator can join groups in worlds without a console.
  const profile = (id: string) =>
    byId.get(id) ?? (id === operator.id ? operator : undefined);
  return { members, grid, limit, profile, pending: grid && isLoading };
}

export function chatFaces(
  chat: Conversation,
  self: string,
  profiles: ChatProfiles,
) {
  const { members, grid, limit, profile, pending } = chatRoster(
    chat,
    self,
    profiles,
  );
  if (pending) return { faces: [], grid, more: 0 };
  const more = grid ? members.length - limit : 0;
  const faces: Face[] = grid
    ? members.slice(0, limit).map((id) => profile(id) ?? { id, name: "?" })
    : members
        .map((id) => profiles.byId.get(id))
        .filter((face) => face !== undefined);
  return { faces, grid, more };
}

export function ChatAvatars({
  faces,
  grid,
  more,
  header = false,
  direct = false,
}: ReturnType<typeof chatFaces> & { header?: boolean; direct?: boolean }) {
  const size = grid || (header && !direct) ? "sm" : "md";
  const visible = grid ? faces : faces.slice(0, header ? 3 : 2);
  const portraits = visible.map((face) => (
    <CharacterAvatar
      key={face.id}
      id={face.id}
      name={face.name}
      avatarUrl={face.avatarUrl}
      kind={face.kind}
      size={size}
      decorative={header}
    />
  ));
  if (!grid) return <AvatarStack>{portraits}</AvatarStack>;

  return (
    <span
      className="flex w-12.5 shrink-0 flex-wrap justify-center p-0.75 *:-m-0.75"
      dir="ltr"
    >
      {portraits}
      {more > 0 ? (
        <span
          aria-hidden={header}
          className={cx(
            avatarCountClass("sm"),
            "relative size-7 min-w-0 bg-ui-tint px-0",
            more >= 1000 ? "text-[7px]" : more >= 100 && "text-[9px]",
          )}
        >
          +{more}
        </span>
      ) : null}
    </span>
  );
}
