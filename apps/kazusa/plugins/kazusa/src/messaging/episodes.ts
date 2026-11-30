import { searchQuery, searchWords } from "../memory/index.ts";
import { KEYWORD_FLOOR, RANK_CONSTANT, WEIGHTS } from "../memory/retrieve.ts";
import { lineCost as cost } from "./chunks.ts";
import { heardAs } from "./conversations.ts";
import type {
  Chunk,
  FoundChunk,
  FoundMessage,
  Hidden,
  MessageStore,
} from "./message-database.ts";
import type { ChatLine, MessageDelivery } from "./messaging.ts";

/** About how much one search returns, all its episodes together. */
export const EPISODES_TOKENS = 1_500;
/** Candidate lines each signal reads. */
const CANDIDATES = 40;
/** Candidate chunks each chunk signal reads. */
const CHUNK_CANDIDATES = 12;
/**
 * A chunk comes to mind by vector only if it stands out among everything the
 * reader heard in the window: its cosine at least this many standard deviations
 * above their mean for the query. The bar follows the register of their chats,
 * where a fixed cosine floor tuned on long role-play scenes found a quarter of
 * the short exchanges (chat-context-migration.md §4).
 */
export const CHUNK_CURVE_SPREADS = 0.75;
/**
 * How much a closed chunk's rank counts, by vector or (only without vectors) by
 * its words, against a line's keyword rank (`WEIGHTS.keyword`, 1.5): tuned on
 * the labelled sample (chat-context-migration.md §4). With vectors, chunk
 * keywords only added noise (87% of needed chunks found without them, 67% at
 * this weight).
 */
const CHUNK_WEIGHT = 1;
/** Chunks each query vector brings up at most. */
const MAX_SEMANTIC_CHUNKS = 6;
/**
 * Links (chat-context-migration.md §5). A page the moment names reaches the
 * chunks that name it too, or whose vector stands out for it among everything
 * the reader heard (this many deviations above their mean cosine to the page):
 * the old lighthouse reaches what was said about Cape Ise.
 */
export const LINK_SPREADS = 1.5;
/**
 * Chunks one named page brings up at most: those that name it first, then those
 * near it by vector, each the most relevant to the query first.
 */
const LINKS_PER_PAGE = 2;
/**
 * A page linked to more than this share of what the reader heard in the window
 * (a cafeteria they eat in daily, a friend in every chat) says nothing about
 * any one chunk of it: it links none.
 */
const HUB_SHARE = 0.2;
/** And a page with this many links or fewer is never a hub. */
const HUB_FLOOR = 3;
/**
 * How much a linked chunk's rank counts, against `CHUNK_WEIGHT`'s 1: a name
 * shared is a stronger cue than a vector near (1.5–3 measured alike).
 */
const LINK_WEIGHT = 2;
/**
 * How much a chunk a note found as its source counts (§6): at the links' weight
 * it crowded out what the moment needed on the real pool.
 */
const CUE_WEIGHT = 0.5;
/**
 * A chunk an episode comes from brings the chunk next to it in the same
 * conversation (one the size cap cut it from) when that one is relevant too:
 * this many deviations above the reader's mean cosine to the query.
 */
export const NEIGHBOUR_SPREADS = 2.5;

/** Someone or something a search names: its id, and what it is called. */
export interface SearchEntity {
  readonly id: string;
  readonly names: readonly string[];
}

/**
 * A wiki page the moment names, as recall follows it to the reader's chats
 * (chat-context-migration.md §5). Only a page the reader can see, with the
 * vectors of only the passages they can read: the wiki's eligibility decides
 * this hop, and the chat store's who heard what decides the next.
 */
export interface PageLink {
  readonly id: string;
  /** What it is called: its name and aliases, the reader's and the world's. */
  readonly names: readonly string[];
  /**
   * Whether words name it, as the wiki reads a name (a first name only
   * capitalized, a short one only as written); without it any phrase match.
   */
  readonly mentions?: (text: string) => boolean;
  /** The vectors of the passages the reader can read. */
  readonly vectors?: readonly Float32Array[];
  /** Its own words: a note's, for its `source` when there is no vector. */
  readonly words?: string;
  /**
   * Where a note came from (§6): only a chunk said between `from` and `to` (sim
   * time) with a line by one of `speakers`, when given; the one nearest the
   * note by vector, or by its words.
   */
  readonly source?: {
    readonly from: number;
    readonly to: number;
    readonly speakers?: readonly string[];
  };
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

/** The cost of the lines as they'd be rendered. */
const costOf = (lines: readonly MessageDelivery[]): number =>
  lines.reduce((sum, line) => sum + cost(line), 0);

/** A list's mean score and spread: the reader's curve for one query. */
const curveOf = (
  hits: readonly { readonly score: number }[],
): { readonly mean: number; readonly spread: number } | undefined => {
  if (hits.length < 2) return undefined;
  const mean = hits.reduce((sum, hit) => sum + hit.score, 0) / hits.length;
  const spread = Math.sqrt(
    hits.reduce((sum, hit) => sum + (hit.score - mean) ** 2, 0) / hits.length,
  );
  return { mean, spread };
};

/** The lists' first items, then their second, and so on: rank by rank. */
const interleave = <T>(lists: readonly (readonly T[])[]): T[] =>
  Array.from(
    { length: Math.max(0, ...lists.map((list) => list.length)) },
    (_, rank) =>
      lists.flatMap((list) => (rank < list.length ? [list[rank]] : [])),
  ).flat();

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
  /**
   * Wiki pages the texts name, each followed to the chunks it links to
   * (`PageLink`).
   */
  readonly pages?: readonly PageLink[];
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
   * The texts' embeddings with `model`, in their order (one may be missing),
   * and `extra` ones with no words of their own (the moment in its context):
   * saved chunks nearest to each rank too. Without them, words only.
   */
  readonly vectors?: {
    readonly model: string;
    readonly byText: readonly (Float32Array | undefined)[];
    readonly extra?: readonly Float32Array[];
  };
  /**
   * Which signals rank (all by default): lines by their words, chunks by
   * theirs, chunks by vector. For measuring one against another.
   */
  /**
   * At most this many episodes; and, for measuring (the recall benchmark),
   * other cuts than the curve's.
   */
  readonly limits?: {
    readonly cosFloor?: number;
    /** Leave out chunks under this share of the best cosine. */
    readonly relativeFloor?: number;
    /** The curve's bar in standard deviations (`CHUNK_CURVE_SPREADS`). */
    readonly zFloor?: number;
    readonly maxEpisodes?: number;
    /** `LINK_SPREADS`, `LINKS_PER_PAGE`, `HUB_SHARE`, `LINK_WEIGHT`. */
    readonly linkSpreads?: number;
    readonly linksPerPage?: number;
    readonly hubShare?: number;
    readonly linkWeight?: number;
    /** `CUE_WEIGHT`. */
    readonly cueWeight?: number;
    /** Chunks that name a page before those near it by vector (default). */
    readonly namesFirst?: boolean;
    /** `NEIGHBOUR_SPREADS`. */
    readonly neighbourSpreads?: number;
  };
  readonly units?: {
    readonly lines?: boolean;
    readonly chunkWords?: boolean;
    readonly chunkVectors?: boolean;
    /** Pages to the chunks that name them, by words and by vector. */
    readonly links?: boolean;
    readonly cosineLinks?: boolean;
    /** A chunk to its neighbour in the same conversation. */
    readonly neighbours?: boolean;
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
 * how near their vectors are to the texts'. Each wiki page the texts name
 * (`pages`) ranks the chunks linked to it (§5): those that name it, by any of
 * its names, or whose vector stands out for it; a page in too much of what they
 * heard links none. Each ranked line, unless an episode already holds it,
 * brings up the chunk holding it, and each ranked chunk the lines of it the
 * character took in, with the chunk next to it in the same conversation when
 * that one stands out for the texts too, until about `budget`. Lines the turn
 * already shows (`hidden`) are left out. Every read, each hop included, is the
 * character's own: chunks they took in half of, lines they received and have
 * read.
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
    links: query.units?.links ?? true,
    cosineLinks: query.units?.cosineLinks ?? true,
    neighbours: query.units?.neighbours ?? true,
  };
  const limits = query.limits ?? {};
  // A name is matched as a name (who spoke, or a mention), not as a word:
  // as a word, every short line mentioning them outranks what was asked.
  const entities = query.entities ?? [];
  const seeds = query.seeds ?? [];
  const nameWords = new Set(
    [...entities, ...seeds].flatMap((entity) =>
      searchWords([...entity.names, entity.id].join(" ")),
    ),
  );
  const wordsOf = (text: string): string | undefined =>
    searchQuery(
      searchWords(text)
        .filter((word) => !nameWords.has(word))
        .join(" "),
    );
  const queries = [
    ...new Set(
      query.texts.flatMap((text) => {
        const words = wordsOf(text);
        return words ? [words] : [];
      }),
    ),
  ];
  /** The searches whose concern has a vector of its own. */
  const vectored = new Set(
    query.texts.flatMap((text, i) => {
      const words = wordsOf(text);
      return words && units.chunkVectors && query.vectors?.byText[i]
        ? [words]
        : [];
    }),
  );

  // As in the wiki: hits far below a query's best are a stray shared word.
  // Each query's own best: BM25 is on one scale only within a query.
  const strong = <T extends { readonly score: number }>(
    hits: readonly T[],
  ): T[] =>
    hits.filter((hit) => hit.score >= (hits[0]?.score ?? 0) * KEYWORD_FLOOR);
  /**
   * Chunks with a line the turn doesn't show: one it shows whole (the open
   * chunk holding the stimulus, a closed one kept in the tail) would match best
   * and set every floor, then never be shown.
   */
  const unshown = (hits: readonly FoundChunk[]): FoundChunk[] =>
    hits.filter(
      (hit) =>
        !hit.chunk.ids.some((id) => hidden.has(id)) ||
        store
          .chunkLines(agentId, hit.chunk)
          .some((line) => !hidden.has(line.id)),
    );
  const strongLines = (hits: readonly FoundMessage[]): MessageDelivery[] =>
    strong(hits).map((hit) => hit.message);
  const hiddenIds = query.hidden ? { hidden: query.hidden } : {};
  // With words to search, line hits only bring up conversations no closed
  // chunk holds yet (another chat's open one), left out before the limit:
  // closed chunks rank by their own vector or words. Slivers of closed chunks
  // a reader heard less than half of cost more than they found (§4). A query
  // of nothing but names ranks any line.
  const find = (match: string, senders?: readonly string[]): FoundMessage[] =>
    store.find(agentId, match, {
      limit: CANDIDATES,
      ...(senders ? { senders } : {}),
      ...(since === undefined ? {} : { since }),
      ...hiddenIds,
      ...(queries.length ? { unchunked: true } : {}),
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
      ? [
          ...query.vectors.byText.filter((vector): vector is Float32Array =>
            Boolean(vector),
          ),
          ...(query.vectors.extra ?? []),
        ]
      : [];
  // Nearest chunks to each vector; none at all when the provider is down or
  // their chunks aren't embedded yet with this model, and then words rank.
  // Every chunk they heard: the cut is graded on their curve.
  const spreads = limits.zFloor ?? CHUNK_CURVE_SPREADS;
  // The pages' vectors ask in the same pass: one read of the chunks heard.
  const pages = units.links ? (query.pages ?? []) : [];
  const pageVectors = pages.map((page) =>
    units.cosineLinks && query.vectors ? (page.vectors ?? []) : [],
  );
  const asked = [...vectors, ...pageVectors.flat()];
  const all =
    asked.length && query.vectors
      ? store.nearestChunks(agentId, query.vectors.model, asked, {
          ...within,
          limit: Number.MAX_SAFE_INTEGER,
        })
      : [];
  const scored = all.slice(0, vectors.length);
  // Chunks the turn shows whole set no bar: left out before the curve.
  const near = scored.map(unshown);
  const curves = near.map(curveOf);
  /** Each list's cut on its own curve: mean plus `spreads` deviations. */
  const curveCut = curves.map((curve) =>
    curve ? curve.mean + spreads * curve.spread : -Infinity,
  );
  const byVector = near.some((hits) => hits.length > 0);
  /**
   * How far a chunk stands out for the query on the reader's curves, at its
   * best: undefined for a chunk they didn't hear in the window (or with no
   * vector), which no link reaches.
   */
  const standing = new Map<number, number>();
  near.forEach((hits, i) => {
    const curve = curves[i];
    if (!curve) return;
    for (const hit of hits) {
      const z = (hit.score - curve.mean) / (curve.spread || 1);
      standing.set(
        hit.chunk.n,
        Math.max(standing.get(hit.chunk.n) ?? -Infinity, z),
      );
    }
  });
  /** The chunks they heard in the window, by number. */
  const heard = new Set((all[0] ?? []).map((hit) => hit.chunk.n));

  const lists: Array<[weight: number, units: readonly Unit[]]> = [];
  if (queries.length) {
    if (units.lines)
      lists.push([
        WEIGHTS.keyword,
        interleave(queries.map((words) => strongLines(find(words)))).map(
          lineUnit,
        ),
      ]);
    if (units.lines)
      lists.push([
        WEIGHTS.mention,
        interleave(queries.map((words) => naming(words, entities))).map(
          lineUnit,
        ),
      ]);
    if (units.lines)
      lists.push([
        WEIGHTS.seed,
        interleave(queries.map((words) => naming(words, seeds))).map(lineUnit),
      ]);
    // By words: every closed chunk for a concern with no vector, or (with
    // one) those not embedded yet, so the index's lag hides nothing.
    if (units.chunkWords)
      lists.push([
        CHUNK_WEIGHT,
        interleave(
          queries.map((words) =>
            strong(
              store.findChunks(agentId, words, {
                ...within,
                ...hiddenIds,
                ...(byVector && query.vectors && vectored.has(words)
                  ? { withoutVector: query.vectors.model }
                  : {}),
              }),
            ),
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
  if (byVector)
    lists.push([
      CHUNK_WEIGHT,
      interleave(
        near.map((hits, i) =>
          hits
            .filter((hit) => hit.score >= curveCut[i])
            .filter(
              (hit) =>
                hit.score >=
                (hits[0]?.score ?? 0) * (limits.relativeFloor ?? 0),
            )
            .filter((hit) => hit.score >= (limits.cosFloor ?? 0))
            .slice(0, MAX_SEMANTIC_CHUNKS),
        ),
      ).map(chunkUnit),
    ]);

  // Links: each page the texts name, to the chunks they heard that name it
  // or that stand out for it by vector. A hub page links none; the rest
  // bring their most relevant chunks first.
  if (pages.length) {
    let at = vectors.length;
    // Of every chunk they took in in the window, embedded or not.
    const hub = Math.max(
      HUB_FLOOR,
      store.chunksHeard(agentId, within) * (limits.hubShare ?? HUB_SHARE),
    );
    /**
     * The chunk a note came from: said that day, with a line by its source when
     * it names one, nearest the note by vector, else by its words.
     */
    const sourceOf = (
      page: PageLink,
      source: NonNullable<PageLink["source"]>,
      lists: readonly FoundChunk[][],
    ): FoundChunk[] => {
      const then = (chunk: Chunk): boolean =>
        chunk.firstAt < source.to &&
        chunk.lastAt >= source.from &&
        (!source.speakers?.length ||
          store
            .chunkLines(agentId, chunk)
            .some((line) => source.speakers!.includes(line.sender)));
      const nearest = new Map<number, FoundChunk>();
      for (const hits of lists)
        for (const hit of unshown(hits))
          if ((nearest.get(hit.chunk.n)?.score ?? -Infinity) < hit.score)
            nearest.set(hit.chunk.n, hit);
      const byVector = [...nearest.values()].sort((a, b) => b.score - a.score);
      const words = page.words ? wordsOf(page.words) : undefined;
      const candidates = byVector.length
        ? byVector
        : words
          ? // Every match: the source's day and speaker are checked after.
            unshown(
              store.findChunks(agentId, words, {
                ...within,
                limit: Number.MAX_SAFE_INTEGER,
                ...hiddenIds,
              }),
            )
          : [];
      const found = candidates.find((hit) => then(hit.chunk));
      return found ? [{ chunk: found.chunk, score: 0 }] : [];
    };
    const linked = pages.map((page, p) => {
      const lists = all.slice(at, (at += pageVectors[p].length));
      if (page.source) return sourceOf(page, page.source, lists);
      const chunks = new Map<number, Chunk>();
      const byName = new Set<number>();
      for (const hits of lists) {
        const curve = curveOf(hits);
        if (!curve) continue;
        for (const hit of unshown(hits))
          // Above, not at: with no spread at all, nothing stands out.
          if (
            hit.score >
            curve.mean + (limits.linkSpreads ?? LINK_SPREADS) * curve.spread
          )
            chunks.set(hit.chunk.n, hit.chunk);
      }
      // By name: the index finds the words, the page's own reading of a name
      // confirms them, until the page proves a hub.
      const names = phrasesOf([{ id: "", names: page.names }]);
      const named = names
        ? unshown(
            store.findChunks(agentId, names, {
              ...within,
              limit: Number.MAX_SAFE_INTEGER,
              ...hiddenIds,
            }),
          )
        : [];
      for (const { chunk } of named) {
        if (chunks.size > hub) break;
        // Confirmed on the lines they read, a vector link included: the
        // index holds the whole chunk, unread lines and all.
        if (
          !page.mentions ||
          page.mentions(
            store
              .chunkLines(agentId, chunk)
              .map((line) => heardAs(line.params))
              .join("\n"),
          )
        ) {
          chunks.set(chunk.n, chunk);
          byName.add(chunk.n);
        }
      }
      if (chunks.size > hub) return [];
      return [...chunks.values()]
        .sort(
          (a, b) =>
            (limits.namesFirst === false
              ? 0
              : Number(byName.has(b.n)) - Number(byName.has(a.n))) ||
            (standing.get(b.n) ?? -Infinity) -
              (standing.get(a.n) ?? -Infinity) ||
            b.lastAt - a.lastAt,
        )
        .slice(0, limits.linksPerPage ?? LINKS_PER_PAGE)
        .map((chunk) => ({ chunk, score: 0 }));
    });
    // Pages the texts name weigh as links; notes searching the conversations
    // they came from (§6) as a weaker list of their own.
    const cue = (page: PageLink): boolean => page.source !== undefined;
    lists.push([
      limits.linkWeight ?? LINK_WEIGHT,
      interleave(linked.filter((_, p) => !cue(pages[p]))).map(chunkUnit),
    ]);
    lists.push([
      limits.cueWeight ?? CUE_WEIGHT,
      interleave(linked.filter((_, p) => cue(pages[p]))).map(chunkUnit),
    ]);
  }

  const rankable = (unit: Unit): boolean =>
    !("line" in unit) || !shown(unit.line);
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

  const neighbourBefore = (chunk: Chunk): Chunk | undefined => {
    const before = store.chunkBefore(chunk);
    return before?.closed === "size" ? before : undefined;
  };
  const outside = (line: MessageDelivery): boolean =>
    shown(line) || (since !== undefined && line.timestamp < since);
  const windows: Array<{ lines: MessageDelivery[]; score: number }> = [];
  // Best first, until the next would overrun the budget.
  // Best first, each hit as the chunk holding it (a line outside any closed
  // chunk brings up its open one), lines already shown left out; what
  // doesn't fit is skipped for what does.
  for (const [key, score] of ranked) {
    const unit = found.get(key)!;
    const chunk =
      "chunk" in unit
        ? unit.chunk
        : store.chunkHolding(unit.line, { open: true });
    const held = new Set(windows.flatMap((w) => w.lines.map((l) => l.id)));
    const lines = (
      chunk
        ? store.chunkLines(agentId, chunk)
        : "line" in unit
          ? [unit.line]
          : []
    ).filter((line) => !outside(line) && !held.has(line.id));
    if (!lines.length) continue;
    if (costOf([...windows.flatMap((w) => w.lines), ...lines]) > budget)
      continue;
    // Its neighbours in the same conversation, each when it is relevant
    // too and fits: a late answer, the reasons before a decision.
    if (chunk && units.neighbours)
      for (const next of [
        // One the cap cut, not a silence: the same conversation.
        neighbourBefore(chunk),
        chunk.closed === "size" ? store.chunkAfter(chunk) : undefined,
      ]) {
        if (!next) continue;
        // Only one they heard (half its lines) in the window.
        if (!heard.has(next.n)) continue;
        if (
          (standing.get(next.n) ?? -Infinity) <
          (limits.neighbourSpreads ?? NEIGHBOUR_SPREADS)
        )
          continue;
        const taken = new Set(lines.map((line) => line.id));
        const more = store
          .chunkLines(agentId, next)
          .filter(
            (line) =>
              !outside(line) && !held.has(line.id) && !taken.has(line.id),
          );
        if (
          more.length &&
          costOf([...windows.flatMap((w) => w.lines), ...lines, ...more]) <=
            budget
        )
          lines.push(...more);
      }
    lines.sort((a, b) => a.sequence - b.sequence);
    windows.push({ lines, score });
    if (windows.length >= (limits.maxEpisodes ?? Infinity)) break;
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
