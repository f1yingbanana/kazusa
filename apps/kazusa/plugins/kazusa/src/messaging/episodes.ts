import { searchQuery, searchWords } from "../memory/index.ts";
import { KEYWORD_FLOOR, RANK_CONSTANT, WEIGHTS } from "../memory/retrieve.ts";
import {
  EPISODE_SILENCE_MS,
  EPISODE_TOKENS,
  lineCost as cost,
  mediumOf,
  silenceOf,
} from "./chunks.ts";
import { heardAs } from "./conversations.ts";
import type {
  Chunk,
  FoundChunk,
  FoundMessage,
  Hidden,
  MessageStore,
} from "./message-database.ts";
import type { ChatLine, MessageDelivery } from "./messaging.ts";

export { EPISODE_SILENCE_MS, EPISODE_TOKENS };
/** About how much one search returns, all its episodes together. */
export const EPISODES_TOKENS = 1_500;
/** Candidate lines each signal reads. */
const CANDIDATES = 40;
/** Candidate chunks each chunk signal reads. */
const CHUNK_CANDIDATES = 12;
/**
 * Below this cosine a chunk is mostly sharing register with the query
 * (text-embedding-3-small; the wiki's floor, checked on the lab's sample).
 */
export const CHUNK_SEMANTIC_FLOOR = 0.38;
/** Chunks each query vector brings up at most. */
const MAX_SEMANTIC_CHUNKS = 6;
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

const audienceKey = (message: MessageDelivery): string =>
  [...message.audience].sort().join(" ");

/** `[sequence, id]` order, as the store reads a chat. */
const order = (a: MessageDelivery, b: MessageDelivery): number =>
  a.sequence - b.sequence || a.id.localeCompare(b.id);

/** How long a silence ends an episode in this message's chat. */
const silenceIn = (message: MessageDelivery): number =>
  silenceOf(mediumOf(message.chatId));

/** The cost of the lines as they'd be rendered. */
const costOf = (lines: readonly MessageDelivery[]): number =>
  lines.reduce((sum, line) => sum + cost(line), 0);

/**
 * The stretch of a chat around `hit` that the character took in, about
 * `EPISODE_TOKENS` long, growing a line at a time on each side in turn. A side
 * stops at a silence (`EPISODE_SILENCE_MS`, by medium), at a line heard by
 * another set of people (who was there is part of what happened), or at one
 * `shown` keeps out (the turn shows it, or it is older than the search reads).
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

/** What a search for episodes asks. */
export interface EpisodeQuery {
  /**
   * What to answer, each searched on its own (what was just said, what they are
   * doing, their plans) and ranked in turn, as the wiki's concerns are.
   */
  readonly texts: readonly string[];
  /** Named in those texts: who spoke, or a mention. */
  readonly entities?: readonly SearchEntity[];
  /**
   * In front of them: the people here, the place, who wrote. Weighed as the
   * wiki weighs its seeds, and only with words to match: on their own they
   * would bring up whatever was said last.
   */
  readonly seeds?: readonly SearchEntity[];
  /** What the turn already shows. */
  readonly hidden?: Hidden;
  /**
   * Passive recall: only lines from `since` on, each worth half as much for
   * every `halfLifeMs` it is older than `now`.
   */
  readonly recency?: {
    readonly now: number;
    readonly since: number;
    readonly halfLifeMs: number;
  };
  /**
   * The texts' embeddings with `model`, in their order (one may be missing):
   * saved chunks nearest to them rank too. Without them, words only.
   */
  readonly vectors?: {
    readonly model: string;
    readonly byText: readonly (Float32Array | undefined)[];
  };
  /**
   * Which signals rank (all by default): lines by their words, chunks by
   * theirs, chunks by vector. For measuring one against another.
   */
  readonly units?: {
    readonly lines?: boolean;
    readonly chunkWords?: boolean;
    readonly chunkVectors?: boolean;
    /**
     * Line hits a closed chunk holds rank too (off by default: the chunk ranks
     * for them, and did better on the labelled sample, §4).
     */
    readonly heldLines?: boolean;
  };
}

/** A name matched as a name, not a word: each words a phrase FTS5 can take. */
const phrasesOf = (entities: readonly SearchEntity[]): string | undefined => {
  const phrases = [
    ...new Set(
      entities.flatMap((entity) =>
        [...entity.names, entity.id]
          .map((name) => name.replace(/[^\p{L}\p{N}]+/gu, " ").trim())
          .filter(Boolean),
      ),
    ),
  ];
  return phrases.length
    ? phrases.map((phrase) => `"${phrase}"`).join(" OR ")
    : undefined;
};

/**
 * What a character took in of their chats that answers `texts`, as whole
 * episodes, best first. With no `recency` there is no decay: an old promise is
 * found as readily as this morning's.
 *
 * Lines are ranked as the wiki ranks pages: for each text, BM25 over the words
 * worth searching for, fused by reciprocal rank with the lines that name an
 * `entity` or a `seed` (sent by it, or mentioning one of its names) and match
 * those words. Saved chunks rank alongside (chat-context-migration.md §4): by
 * BM25 over their text, which scores words spread over a conversation, and by
 * how near their vectors are to the texts'. Each ranked line, unless an episode
 * already holds it, brings up the window around it, and each ranked chunk the
 * lines of it the character took in; windows that overlap merge, until about
 * `budget`. Lines the turn already shows (`hidden`) are left out. Every read is
 * the character's own: lines they received and have read.
 */
export function findEpisodes(
  store: MessageStore,
  agentId: string,
  query: EpisodeQuery,
  budget = EPISODES_TOKENS,
): Episode[] {
  const hidden = new Set(query.hidden?.ids);
  const shown = (message: MessageDelivery): boolean => hidden.has(message.id);
  const since = query.recency?.since;
  const units = {
    lines: query.units?.lines ?? true,
    chunkWords: query.units?.chunkWords ?? true,
    chunkVectors: query.units?.chunkVectors ?? true,
  };
  // A name is matched as a name (who spoke, or a mention), not as a word:
  // as a word, every short line mentioning them outranks what was asked.
  const entities = query.entities ?? [];
  const seeds = query.seeds ?? [];
  const nameWords = new Set(
    [...entities, ...seeds].flatMap((entity) =>
      searchWords([...entity.names, entity.id].join(" ")),
    ),
  );
  const queries = [
    ...new Set(
      query.texts.flatMap((text) => {
        const words = searchQuery(
          searchWords(text)
            .filter((word) => !nameWords.has(word))
            .join(" "),
        );
        return words ? [words] : [];
      }),
    ),
  ];

  // As in the wiki: hits far below a query's best are a stray shared word.
  // Each query's own best: BM25 is on one scale only within a query.
  const strong = <T extends { readonly score: number }>(
    hits: readonly T[],
  ): T[] =>
    hits.filter((hit) => hit.score >= (hits[0]?.score ?? 0) * KEYWORD_FLOOR);
  const strongLines = (hits: readonly FoundMessage[]): MessageDelivery[] =>
    strong(hits).map((hit) => hit.message);
  const hiddenIds = query.hidden ? { hidden: query.hidden } : {};
  const find = (match: string, senders?: readonly string[]): FoundMessage[] =>
    store.find(agentId, match, {
      limit: CANDIDATES,
      ...(senders ? { senders } : {}),
      ...(since === undefined ? {} : { since }),
      ...hiddenIds,
    });
  /**
   * With these words, what they said and what mentions them, a rank of each in
   * turn: BM25 scores compare only within one search, so each keeps its own
   * floor.
   */
  const naming = (
    words: string,
    named: readonly SearchEntity[],
  ): MessageDelivery[] => {
    if (!named.length) return [];
    const ids = named.map((entity) => entity.id);
    const names = phrasesOf(named);
    return interleave([
      strongLines(find(words, ids)),
      names ? strongLines(find(`(${words}) AND (${names})`)) : [],
    ]);
  };

  /** A line or a chunk, each ranked as one. */
  type Unit =
    | { readonly key: string; readonly line: MessageDelivery }
    | { readonly key: string; readonly chunk: Chunk };
  const lineUnit = (line: MessageDelivery): Unit => ({
    key: `line:${line.id}`,
    line,
  });
  const chunkUnit = ({ chunk }: FoundChunk): Unit => ({
    key: `chunk:${chunk.n}`,
    chunk,
  });
  const within = {
    limit: CHUNK_CANDIDATES,
    ...(since === undefined ? {} : { since }),
  };
  const vectors =
    units.chunkVectors && query.vectors
      ? query.vectors.byText.filter((vector): vector is Float32Array =>
          Boolean(vector),
        )
      : [];

  const lists: Array<[weight: number, units: readonly Unit[]]> = [];
  if (queries.length) {
    if (units.lines)
      lists.push(
        [
          WEIGHTS.keyword,
          interleave(queries.map((words) => strongLines(find(words)))).map(
            lineUnit,
          ),
        ],
        [
          WEIGHTS.mention,
          interleave(queries.map((words) => naming(words, entities))).map(
            lineUnit,
          ),
        ],
        [
          WEIGHTS.seed,
          interleave(queries.map((words) => naming(words, seeds))).map(
            lineUnit,
          ),
        ],
      );
    if (units.chunkWords)
      lists.push([
        WEIGHTS.keyword,
        interleave(
          queries.map((words) =>
            strong(store.findChunks(agentId, words, within)),
          ),
        ).map(chunkUnit),
      ]);
  } else if (units.lines && entities.length) {
    // A query that is nothing but names finds mentions, best first, then
    // what they said, newest first.
    const names = phrasesOf(entities);
    lists.push([
      WEIGHTS.mention,
      [
        ...(names ? find(names).map((hit) => hit.message) : []),
        ...store.sentBy(
          agentId,
          entities.map((entity) => entity.id),
          {
            limit: CANDIDATES,
            ...(since === undefined ? {} : { since }),
            ...hiddenIds,
          },
        ),
      ].map(lineUnit),
    ]);
  }
  if (vectors.length && query.vectors)
    lists.push([
      WEIGHTS.semantic,
      interleave(
        store
          .nearestChunks(agentId, query.vectors.model, vectors, within)
          .map((hits) =>
            hits
              .filter((hit) => hit.score >= CHUNK_SEMANTIC_FLOOR)
              .slice(0, MAX_SEMANTIC_CHUNKS),
          ),
      ).map(chunkUnit),
    ]);

  // With words to search, a closed chunk ranks for its lines: a line hit
  // counts only where no closed chunk the reader may rank holds it (another
  // chat's open conversation, or a chunk they took in less than half of). A
  // query of nothing but names ranks lines.
  const held = new Map<string, boolean>();
  const ranksFor = new Map<number, boolean>();
  const rankable = (unit: Unit): boolean => {
    if (!("line" in unit)) return true;
    if (shown(unit.line)) return false;
    if (!queries.length || query.units?.heldLines) return true;
    if (!held.has(unit.key)) {
      const chunk = store.chunkHolding(unit.line);
      if (chunk && !ranksFor.has(chunk.n))
        ranksFor.set(
          chunk.n,
          store.chunkLines(agentId, chunk).length * 2 >= chunk.lines,
        );
      held.set(unit.key, chunk !== undefined && ranksFor.get(chunk.n)!);
    }
    return !held.get(unit.key);
  };
  const found = new Map<string, Unit>();
  const scores = new Map<string, number>();
  for (const [weight, list] of lists) {
    const seen = new Set<string>();
    for (const unit of list.filter(rankable)) {
      if (seen.has(unit.key)) continue;
      found.set(unit.key, unit);
      scores.set(
        unit.key,
        (scores.get(unit.key) ?? 0) + weight / (RANK_CONSTANT + seen.size),
      );
      seen.add(unit.key);
    }
  }
  // Older is fainter: half as strong every half-life.
  const recency = query.recency;
  if (recency)
    for (const [key, score] of scores) {
      const unit = found.get(key)!;
      const at = "line" in unit ? unit.line.timestamp : unit.chunk.lastAt;
      scores.set(
        key,
        score * 0.5 ** (Math.max(0, recency.now - at) / recency.halfLifeMs),
      );
    }
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);

  const outside = (line: MessageDelivery): boolean =>
    shown(line) || (since !== undefined && line.timestamp < since);
  const windows: Array<{ lines: MessageDelivery[]; score: number }> = [];
  // Best first, until the next would overrun the budget.
  for (const [key, score] of ranked) {
    const unit = found.get(key)!;
    let lines: MessageDelivery[];
    if ("line" in unit) {
      const id = unit.line.id;
      if (windows.some((window) => window.lines.some((line) => line.id === id)))
        continue;
      lines = windowAround(store, agentId, unit.line, outside);
    } else {
      lines = store
        .chunkLines(agentId, unit.chunk)
        .filter((line) => !outside(line));
      const held = new Set(windows.flatMap((w) => w.lines.map((l) => l.id)));
      if (!lines.length || lines.every((line) => held.has(line.id))) continue;
    }
    let merged = { lines, score };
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
