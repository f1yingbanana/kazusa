import type { ChatMessage } from "@kazusa/client";
import { dwellMs } from "./director";
import { REVEAL_SHARE } from "./reveal";

/**
 * A conversation that has ended, played again as a scene: its lines in the
 * order they were said, each with who was there to hear it. Pure: the timers,
 * the voices and the scene it is drawn in belong to the caller.
 */

/** One line of a replay. */
export interface ReplayStep {
  readonly message: ChatMessage;
  /**
   * Who is there as it is said, the player left out: whoever was there for the
   * line before, in the order they came, then anyone new.
   */
  readonly members: readonly string[];
}

/** A pause between two lines. */
export const REPLAY_GAP_MS = 350;
/** Time for someone to walk in before they speak or are spoken to. */
export const REPLAY_ENTER_MS = 500;
/** How long the last line stays before the replay ends. */
export const REPLAY_END_MS = 1_200;

/**
 * The steps of a replay, oldest first. Who is there comes from each line
 * itself: its sender and everyone it reached (`receipts`), so people walk in
 * and leave as they did. Stickers and pictures are not shown face to face, so
 * they are no step.
 */
export function replaySteps(
  messages: readonly ChatMessage[],
  playerId: string,
): ReplayStep[] {
  const steps: ReplayStep[] = [];
  let members: readonly string[] = [];
  const said = [...messages].sort((a, b) => a.sequence - b.sequence);
  for (const message of said) {
    if (message.type === "sticker" || message.type === "picture") continue;
    const there = new Set([
      message.senderId,
      ...(message.receipts ?? []).map((receipt) => receipt.id),
    ]);
    there.delete(playerId);
    const stayed = members.filter((id) => there.has(id));
    const came = [...there].filter((id) => !members.includes(id));
    if (came.length > 0 || stayed.length !== members.length)
      members = [...stayed, ...came];
    steps.push({ message, members });
  }
  return steps;
}

/**
 * How long a replayed line holds the panel at least. Read, its reading time
 * (`dwellMs`); heard, only long enough to be typed out, since its voice decides
 * the rest.
 */
export function replayHoldMs(
  message: Pick<ChatMessage, "text">,
  heard: boolean,
): number {
  const dwell = dwellMs({ text: message.text });
  return heard ? Math.ceil(dwell * REVEAL_SHARE) : dwell;
}
