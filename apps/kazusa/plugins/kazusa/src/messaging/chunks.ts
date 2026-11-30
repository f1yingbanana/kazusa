import { heardAs } from "./conversations.ts";
import type { MessageDelivery } from "./messaging.ts";

/**
 * About how long an episode runs: a window around a line a search found, and a
 * saved chunk of a chat (chat-context-migration.md §4) alike.
 */
export const EPISODE_TOKENS = 350;
/**
 * A silence this long (sim time) ends an episode. Face to face, a quarter hour
 * without a word is a new conversation; a text is often answered hours later,
 * once whatever the reader was doing is over.
 */
export const EPISODE_SILENCE_MS = {
  inPerson: 15 * 60_000,
  text: 12 * 3_600_000,
} as const;
/**
 * Lines a chunk the size cap closed shares with the next, so a thought cut in
 * two is whole in one of them. A silence shares none: what follows it is
 * another conversation.
 */
export const CHUNK_OVERLAP = 3;

/** How a chat is had: face to face (a huddle), or by text. */
export type Medium = "in person" | "text";

export const mediumOf = (chatId: string): Medium =>
  chatId.startsWith("huddle:") ? "in person" : "text";

/** How long a silence ends an episode in this chat. */
export const silenceOf = (medium: Medium): number =>
  medium === "in person"
    ? EPISODE_SILENCE_MS.inPerson
    : EPISODE_SILENCE_MS.text;

/** About what a line costs as rendered: `[sender HH:mm] text`. */
export const lineCost = (
  message: Pick<MessageDelivery, "sender" | "params">,
): number =>
  Math.ceil((message.sender.length + heardAs(message.params).length + 9) / 4);

/** A line as a chunk's text holds it: who said it, and what was heard. */
export const chunkLine = (
  message: Pick<MessageDelivery, "senderName" | "params">,
): string => `${message.senderName}: ${heardAs(message.params)}`;
