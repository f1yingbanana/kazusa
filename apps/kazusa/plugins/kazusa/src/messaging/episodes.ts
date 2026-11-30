import { searchQuery, searchWords } from "../memory/index.ts";
import { KEYWORD_FLOOR, RANK_CONSTANT, WEIGHTS } from "../memory/retrieve.ts";
import { heardAs } from "./conversations.ts";
import type { FoundMessage, Hidden, MessageStore } from "./message-database.ts";
import type { ChatLine, MessageDelivery } from "./messaging.ts";

/** About how long an episode runs around the line that brought it up. */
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
/** About how much one search returns, all its episodes together. */
export const EPISODES_TOKENS = 1_500;
/** Candidate lines each signal reads. */
const CANDIDATES = 40;
/** Lines read either side of a hit, more than an episode can hold. */
const NEIGHBOURS = 40;

/** Someone or something a search names: its id, and what it is called. */
export interface SearchEntity {
  readonly id: string;
  readonly names: readonly string[];
}

/** One stretch of one chat, as the character took it in. */
export interface Episode {
  readonly chatId: string;
  /** How well it matched: its best line's fused rank. */
  readonly score: number;
  /** Oldest first, each at the character's own address for the chat. */
  readonly lines: readonly ChatLine[];
}

/** The character's address for a message's chat, as their copy has it. */
function addressOf(message: MessageDelivery, agentId: string): string {
  return (
    message.copies.find((copy) => copy.agentId === agentId)?.sessionKey ||
    `agent:${agentId}:chat:${message.chatId}`
  );
}

/** About what a line costs as rendered: `[sender HH:mm] text`. */
const cost = (message: MessageDelivery): number =>
  Math.ceil((message.sender.length + heardAs(message.params).length + 9) / 4);

const audienceKey = (message: MessageDelivery): string =>
  [...message.audience].sort().join(" ");

/** `[sequence, id]` order, as the store reads a chat. */
const order = (a: MessageDelivery, b: MessageDelivery): number =>
  a.sequence - b.sequence || a.id.localeCompare(b.id);

/** How long a silence ends an episode in this message's chat. */
const silenceIn = (message: MessageDelivery): number =>
  message.chatId.startsWith("huddle:")
    ? EPISODE_SILENCE_MS.inPerson
    : EPISODE_SILENCE_MS.text;

/** The cost of the lines as they'd be rendered. */
const costOf = (lines: readonly MessageDelivery[]): number =>
  lines.reduce((sum, line) => sum + cost(line), 0);

/**
 * The stretch of a chat around `hit` that the character took in, about
 * `EPISODE_TOKENS` long, growing a line at a time on each side in turn. A side
 * stops at a silence (`EPISODE_SILENCE_MS`, by medium), at a line heard by
 * another set of people (who was there is part of what happened), or at one the
 * turn already shows.
 */
function windowAround(
  store: MessageStore,
  agentId: string,
  hit: MessageDelivery,
  shown: (message: MessageDelivery) => boolean,
): MessageDelivery[] {
  const { before, after } = store.around(agentId, hit, NEIGHBOURS);
  const audience = audienceKey(hit);
  const silence = silenceIn(hit);
  const lines = [hit];
  let tokens = cost(hit);
  let back = 0;
  let ahead = 0;
  let open = { back: true, ahead: true };
  const fits = (next: MessageDelivery, edge: MessageDelivery): boolean =>
    Math.abs(edge.timestamp - next.timestamp) <= silence &&
    audienceKey(next) === audience &&
    !shown(next) &&
    tokens + cost(next) <= EPISODE_TOKENS;
  while (open.back || open.ahead) {
    if (open.back) {
      const next = before[back];
      if (next && fits(next, lines[0])) {
        lines.unshift(next);
        tokens += cost(next);
        back += 1;
      } else open = { ...open, back: false };
    }
    if (open.ahead) {
      const next = after[ahead];
      if (next && fits(next, lines[lines.length - 1])) {
        lines.push(next);
        tokens += cost(next);
        ahead += 1;
      } else open = { ...open, ahead: false };
    }
  }
  return lines;
}

/** The lists' first items, then their second, and so on: rank by rank. */
const interleave = <T>(lists: readonly (readonly T[])[]): T[] =>
  Array.from(
    { length: Math.max(0, ...lists.map((list) => list.length)) },
    (_, rank) =>
      lists.flatMap((list) => (rank < list.length ? [list[rank]] : [])),
  ).flat();

/** Whether two windows of a chat share any of its stretch. */
const overlaps = (a: MessageDelivery[], b: MessageDelivery[]): boolean =>
  a[0].chatId === b[0].chatId &&
  order(a[0], b[b.length - 1]) <= 0 &&
  order(b[0], a[a.length - 1]) <= 0;

/**
 * What a character took in of their chats that answers `text`, as whole
 * episodes, best first, with no decay: an old promise is found as readily as
 * this morning's.
 *
 * Lines are ranked as the wiki ranks pages: BM25 over the words worth searching
 * for, fused by reciprocal rank with the lines that name an `entity` (sent by
 * it, or mentioning one of its names). Each ranked line, unless an episode
 * already holds it, brings up the window around it; windows that overlap merge,
 * until about `EPISODES_TOKENS`. Lines the turn already shows (its chat tail,
 * what woke it) are left out. Every read is the character's own: lines they
 * received and have read.
 */
export function findEpisodes(
  store: MessageStore,
  agentId: string,
  query: {
    readonly text: string;
    readonly entities?: readonly SearchEntity[];
    /** What the turn already shows. */
    readonly hidden?: Hidden;
  },
  budget = EPISODES_TOKENS,
): Episode[] {
  const { hidden } = query;
  const shown = (message: MessageDelivery): boolean =>
    hidden !== undefined &&
    (hidden.ids.includes(message.id) ||
      (message.timestamp >= hidden.since &&
        hidden.chats.includes(message.chatId)));
  // A name is matched as a name (who spoke, or a mention), not as a word:
  // as a word, every short line mentioning them outranks what was asked.
  const entities = query.entities ?? [];
  const nameWords = new Set(
    entities.flatMap((entity) =>
      searchWords([...entity.names, entity.id].join(" ")),
    ),
  );
  const words = searchQuery(
    searchWords(query.text)
      .filter((word) => !nameWords.has(word))
      .join(" "),
  );
  const ids = entities.map((entity) => entity.id);
  const phrases = [
    ...new Set(
      entities.flatMap((entity) =>
        [...entity.names, entity.id]
          .map((name) => name.replace(/[^\p{L}\p{N}]+/gu, " ").trim())
          .filter(Boolean),
      ),
    ),
  ];
  const names = phrases.length
    ? phrases.map((phrase) => `"${phrase}"`).join(" OR ")
    : undefined;

  // As in the wiki: hits far below a query's best are a stray shared word.
  // Each query's own best: BM25 is on one scale only within a query.
  const strong = (hits: readonly FoundMessage[]): MessageDelivery[] =>
    hits
      .filter((hit) => hit.score >= (hits[0]?.score ?? 0) * KEYWORD_FLOOR)
      .map((hit) => hit.message);
  const find = (match: string, senders?: readonly string[]) =>
    store.find(agentId, match, CANDIDATES, {
      ...(senders ? { senders } : {}),
      ...(hidden ? { hidden } : {}),
    });
  const keyword = words ? strong(find(words)) : [];
  // Naming them: with other words, the lines that match those words and were
  // said by them, and those that mention them. A query that is nothing but
  // names finds mentions, then what they said, newest first. The two lists
  // are interleaved by rank, as the wiki interleaves its lists.
  const naming = interleave(
    words
      ? [
          ids.length ? strong(find(words, ids)) : [],
          names ? strong(find(`(${words}) AND (${names})`)) : [],
        ]
      : [
          names ? find(names).map((hit) => hit.message) : [],
          store.sentBy(agentId, ids, CANDIDATES, hidden),
        ],
  );

  const lines = new Map<string, MessageDelivery>();
  const scores = new Map<string, number>();
  const fuse = (list: readonly MessageDelivery[], weight: number): void => {
    const seen = new Set<string>();
    for (const line of list) {
      if (seen.has(line.id) || shown(line)) continue;
      lines.set(line.id, line);
      scores.set(
        line.id,
        (scores.get(line.id) ?? 0) + weight / (RANK_CONSTANT + seen.size),
      );
      seen.add(line.id);
    }
  };
  fuse(keyword, WEIGHTS.keyword);
  fuse(naming, WEIGHTS.mention);
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);

  const windows: Array<{ lines: MessageDelivery[]; score: number }> = [];
  // Best first, until the next would overrun the budget.
  for (const [id, score] of ranked) {
    const hit = lines.get(id)!;
    if (windows.some((window) => window.lines.some((line) => line.id === id)))
      continue;
    let merged = { lines: windowAround(store, agentId, hit, shown), score };
    const kept = windows.filter((window) => {
      if (!overlaps(window.lines, merged.lines)) return true;
      const union = new Map(
        [...window.lines, ...merged.lines].map((line) => [line.id, line]),
      );
      merged = {
        lines: [...union.values()].sort(order),
        score: Math.max(window.score, merged.score),
      };
      return false;
    });
    const total = costOf([...kept, merged].flatMap((window) => window.lines));
    if (total > budget) break;
    windows.splice(0, windows.length, ...kept, merged);
  }
  return windows
    .sort((a, b) => b.score - a.score)
    .map((window) => ({
      chatId: window.lines[0].chatId,
      score: window.score,
      lines: window.lines.map((line) => ({
        id: line.id,
        sessionKey: addressOf(line, agentId),
        sender: line.sender,
        senderName: line.senderName,
        timestamp: line.timestamp,
        text: heardAs(line.params),
      })),
    }));
}
