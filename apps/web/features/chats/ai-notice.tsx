"use client";

import { useTranslations } from "use-intl";
import { usePlayedBy } from "@/hooks/use-play";
import { useSources } from "@/lib/source/provider";
import { cx } from "@/ui/cx";

/**
 * Says who writes the messages of a chat, for as long as it is open: laws on AI
 * companions ask for it, on a world people host themselves too. It never calls
 * a person AI: someone else playing a member, or writing in from Discord. A
 * visitor isn't told who is played, so theirs always allows for it.
 */
export function AiNotice({
  members = [],
  className,
}: {
  members?: readonly string[];
  className?: string;
}) {
  const t = useTranslations("chats.aiNotice");
  const playedBy = usePlayedBy();
  const { data: world } = useSources().worldResource;
  const people =
    (world !== undefined && world.players === undefined) ||
    members.some((id) => id.startsWith("guest:") || playedBy(id) !== undefined);
  return (
    <p className={cx("text-[0.6875rem]/4 text-ui-soft", className)}>
      {people ? t("withPeople") : t("written")}
    </p>
  );
}
