import { heardAs } from "./conversations.ts";
import type { MessageStore } from "./message-database.ts";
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
  text: 3_600_000,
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

/**
 * Where a chat's tail starts: the sequence after which its lines are shown
 * verbatim. That is everything after its last closed chunk, and with `keep`, up
 * to that many closed chunks before it. Face to face the walk stops at a
 * silence, which began a new conversation; in a text chat it doesn't, as a
 * phone shows the history however long ago it was written.
 */
export function tailStart(
  store: Pick<MessageStore, "lastClosed" | "chunkHolding">,
  chatId: string,
  keep = 0,
): number {
  let chunk = store.lastClosed(chatId);
  if (!chunk) return Number.MIN_SAFE_INTEGER;
  const acrossSilence = mediumOf(chatId) === "text";
  let after = chunk.lastSequence;
  for (
    let kept = 0;
    kept < keep && chunk && (acrossSilence || chunk.closed === "size");
    kept += 1
  ) {
    after = chunk.firstSequence - 1;
    chunk = store.chunkHolding({
      chatId,
      sequence: chunk.firstSequence - 1,
    });
  }
  return after;
}

/** What a chat's tail holds besides its open chunk (§4, decided by measurement). */
export interface TailShape {
  /** Closed chunks of the same conversation before the open one. */
  readonly closedChunks: number;
  /** And every line from this many sim minutes back. */
  readonly minutes: number;
  /** At most this many tokens (`lineCost`), newest first. */
  readonly maxTokens: number;
}

/**
 * A chat's tail from the lines a reader took in there, oldest first: those
 * after `after` (`tailStart`: the open chunk and the kept closed ones) and
 * those from the last `minutes`, newest first until `maxTokens`. Two closed
 * chunks carry a slow conversation (a text answered hours later); the minutes
 * carry a fast one (a busy huddle closes a chunk every minute or two).
 */
export function tailOf<
  T extends Pick<
    MessageDelivery,
    "sequence" | "timestamp" | "sender" | "params"
  >,
>(
  lines: readonly T[],
  after: number,
  now: number,
  shape: Pick<TailShape, "minutes" | "maxTokens">,
): T[] {
  const since = now - shape.minutes * 60_000;
  const wanted = lines.filter(
    (line) => line.sequence > after || line.timestamp >= since,
  );
  const kept: T[] = [];
  let tokens = 0;
  for (let i = wanted.length - 1; i >= 0; i -= 1) {
    tokens += lineCost(wanted[i]);
    if (tokens > shape.maxTokens) break;
    kept.unshift(wanted[i]);
  }
  return kept;
}
