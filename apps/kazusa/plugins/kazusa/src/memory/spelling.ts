// Typo tolerance for every keyword search, the way search engines do it
// (Meilisearch, Algolia): each search word is kept, and searched alongside
// the words the index holds that it may have meant: a typo of one, two words
// it ran together, or one word it split. Those count as typos, and a match
// through one ranks below an exact match. As with Algolia's `min` typo
// tolerance, the fewest typos win: a word the index has gets no other
// spellings ("while" never searches "whale", whose rarity BM25 would reward),
// so only "cathpalug", which nothing has, searches "cath palug".

import { typoBudget, typoCost } from "@kazusa/client";
import { NAME_LIKE_WORDS, STOPWORDS } from "./words.ts";

/**
 * Whether a word may be what a typed word meant. Common words are not: they are
 * mostly what a typo lands near ("thier" → "their"), and searching them makes
 * any line match.
 */
const meant = (term: string): boolean =>
  term.length >= 3 && !STOPWORDS.has(term) && !NAME_LIKE_WORDS.has(term);

/** What a search index knows of its words. */
export interface Vocabulary {
  /** How many texts have `word` (the index's own stemming), up to `CAP`. */
  count(word: string): number;
  /** How many texts have these words side by side, up to `CAP`. */
  phraseCount(words: readonly string[]): number;
  /** The words a typo may have meant, with how many texts have each. */
  words(): readonly Term[];
}

export interface Term {
  readonly term: string;
  readonly texts: number;
}

/** Another spelling of a search word: an FTS5 term or phrase. */
export interface Alternative {
  /** The FTS5 expression: `"word"` or `"two words"`. */
  readonly match: string;
  /** Its cost: a split or a join is one typo. */
  readonly typos: number;
}

/** One search word and what else it may have meant. */
export interface SpelledWord {
  readonly word: string;
  readonly alternatives: readonly Alternative[];
}

/** An FTS5 query, and how much a match through it counts. */
export interface Tier {
  readonly match: string;
  readonly weight: number;
}

/**
 * A text's search: the exact words first, then each typo tier. Merge the tiers'
 * scores by row, each times its weight (`mergeTiers`).
 */
export interface SpelledQuery {
  readonly words: readonly SpelledWord[];
  readonly tiers: readonly Tier[];
}

/** Counts stop here: past it a spelling is plainly in use. */
export const CAP = 8;

/**
 * What a match through a typo counts, by typos: half for one, a quarter for
 * two. BM25 adds up over terms, so this keeps exact matches above typo ones the
 * way the engines' typo ranking rule does, without a strict sort.
 */
export const TYPO_WEIGHT = [1, 0.5, 0.25] as const;

/** How many typo spellings one word searches at most, the closest first. */
export const MAX_TYPOS = 3;

/**
 * The words within `word`'s typo budget, closest then most used, at most
 * `MAX_TYPOS`.
 */
export function typosOf(word: string, vocabulary: Vocabulary): Alternative[] {
  const limit = typoBudget(word);
  if (!limit) return [];
  const near: Array<{ term: Term; typos: number }> = [];
  for (const term of vocabulary.words()) {
    if (term.term === word || !meant(term.term)) continue;
    const typos = typoCost(word, term.term, limit);
    if (typos >= 1 && typos <= limit) near.push({ term, typos });
  }
  return near
    .sort((a, b) => a.typos - b.typos || b.term.texts - a.term.texts)
    .slice(0, MAX_TYPOS)
    .map(({ term, typos }) => ({ match: `"${term.term}"`, typos }));
}

/**
 * The one place to split `word` in two (Meilisearch, Algolia): where both
 * halves are most used, the rarer half deciding, and the texts have them side
 * by side. Halves of three letters or more.
 */
export function splitOf(
  word: string,
  vocabulary: Vocabulary,
): Alternative | undefined {
  let best: { halves: [string, string]; texts: number } | undefined;
  for (let at = 3; at <= word.length - 3; at++) {
    const halves: [string, string] = [word.slice(0, at), word.slice(at)];
    if (!halves.every(meant)) continue;
    const texts = Math.min(...halves.map((half) => vocabulary.count(half)));
    if (
      texts &&
      (!best || texts > best.texts) &&
      vocabulary.phraseCount(halves)
    )
      best = { halves, texts };
  }
  return best && { match: `"${best.halves.join(" ")}"`, typos: 1 };
}

/**
 * Two or three typed words in a row the texts write as one ("any way" → anyway,
 * "kazu sa" → kazusa), each with the positions it covers.
 */
export function joinsOf(
  tokens: readonly string[],
  vocabulary: Vocabulary,
): Array<{
  readonly from: number;
  readonly to: number;
  readonly match: string;
}> {
  const out: Array<{ from: number; to: number; match: string }> = [];
  for (let from = 0; from < tokens.length; from++)
    for (let to = from + 1; to < Math.min(tokens.length, from + 3); to++) {
      const word = tokens.slice(from, to + 1).join("");
      if (word.length >= 4 && meant(word) && vocabulary.count(word))
        out.push({ from, to, match: `"${word}"` });
    }
  return out;
}

/** The FTS5 `OR` of `matches`, or undefined for none. */
export function orOf(matches: readonly string[]): string | undefined {
  return matches.length ? [...new Set(matches)].join(" OR ") : undefined;
}

/** One search word's FTS5 match: itself or anything it may have meant. */
export function anyOf(word: SpelledWord): string {
  return [
    ...new Set([
      `"${word.word}"`,
      ...word.alternatives.map((alternative) => alternative.match),
    ]),
  ].join(" OR ");
}

/**
 * Each tier's rows merged by `key`: a row's score is the sum over tiers of its
 * score there times the tier's weight; best first.
 */
export function mergeTiers<R>(
  tiers: ReadonlyArray<{
    readonly weight: number;
    readonly rows: readonly R[];
  }>,
  key: (row: R) => unknown,
  score: (row: R) => number,
): Array<{ row: R; score: number }> {
  const merged = new Map<unknown, { row: R; score: number }>();
  for (const { weight, rows } of tiers)
    for (const row of rows) {
      const id = key(row);
      const found = merged.get(id);
      if (found) found.score += weight * score(row);
      else merged.set(id, { row, score: weight * score(row) });
    }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}

/**
 * Spells search words against one index, each word's alternatives kept until
 * `forget` (or `ttlMs` after the first, for an index that changes with every
 * line).
 */
export class Speller {
  private readonly cache = new Map<string, readonly Alternative[]>();
  private readonly counts = new Map<string, number>();
  private terms?: readonly Term[];
  private since = 0;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly source: {
      /** How many texts match an FTS5 `query`, up to `cap`. */
      readonly count: (query: string, cap: number) => number;
      readonly words: () => readonly Term[];
    },
    options: { readonly ttlMs?: number; readonly now?: () => number } = {},
  ) {
    this.ttlMs = options.ttlMs ?? Infinity;
    this.now = options.now ?? Date.now;
  }

  forget(): void {
    this.cache.clear();
    this.counts.clear();
    this.terms = undefined;
  }

  /**
   * `words` (the text's search words, in order) with what each may have meant:
   * its typos and split, and the joins of the text's own words that take it
   * in.
   */
  spell(text: string, words: readonly string[]): SpelledQuery {
    if (this.now() - this.since > this.ttlMs) this.forget();
    if (!this.counts.size && !this.cache.size) this.since = this.now();
    const vocabulary = this.vocabulary();
    const tokens = [...text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map(
      ([token]) => token,
    );
    // Joins only where a typed word isn't searched as itself: too short to
    // be, or with no exact match.
    const missing = (token: string) =>
      token.length < 3 || !vocabulary.count(token);
    const joins = tokens.some(missing)
      ? joinsOf(tokens, vocabulary).filter(({ from, to }) =>
          tokens.slice(from, to + 1).some(missing),
        )
      : [];
    // A join counts for one of the words it covers, the first searched word
    // the texts don't have, else the first searched: two typed words written
    // as one are one word matched. One that covers no searched word ("ka zu
    // sa", "some body" with "some" a stopword) is a word of its own.
    const owners = joins.map(({ from, to }) => {
      const covered = tokens
        .slice(from, to + 1)
        .filter((token) => words.includes(token));
      return covered.find(missing) ?? covered[0];
    });
    const spelled: SpelledWord[] = words.map((word) => {
      let own = this.cache.get(word);
      if (!own) {
        const split = vocabulary.count(word)
          ? undefined
          : splitOf(word, vocabulary);
        own = vocabulary.count(word)
          ? []
          : [...typosOf(word, vocabulary), ...(split ? [split] : [])];
        this.cache.set(word, own);
      }
      const joined = joins
        .filter((_, at) => owners[at] === word)
        .map(({ match }) => ({ match, typos: 1 }));
      return { word, alternatives: [...own, ...joined] };
    });
    const unowned = new Map<string, SpelledWord>();
    joins.forEach(({ match }, at) => {
      if (owners[at] !== undefined) return;
      const word = match.slice(1, -1);
      unowned.set(word, { word, alternatives: [{ match, typos: 1 }] });
    });
    spelled.push(...unowned.values());
    const tiers: Tier[] = [];
    const exact = orOf(words.map((word) => `"${word}"`));
    if (exact) tiers.push({ match: exact, weight: TYPO_WEIGHT[0] });
    for (const typos of [1, 2] as const) {
      const match = orOf(
        spelled.flatMap(({ alternatives }) =>
          alternatives
            .filter((alternative) => alternative.typos === typos)
            .map((alternative) => alternative.match),
        ),
      );
      if (match) tiers.push({ match, weight: TYPO_WEIGHT[typos] });
    }
    return { words: spelled, tiers };
  }

  private vocabulary(): Vocabulary {
    const count = (query: string): number => {
      const cached = this.counts.get(query);
      if (cached !== undefined) return cached;
      const found = this.source.count(query, CAP);
      this.counts.set(query, found);
      return found;
    };
    return {
      count: (word) => count(`"${word}"`),
      phraseCount: (words) => count(`"${words.join(" ")}"`),
      words: () => (this.terms ??= this.source.words()),
    };
  }
}

/** A name's words, lower case, as search splits them. */
export function nameWords(name: string): string[] {
  return [...name.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)]
    .map(([word]) => word)
    .filter((word) => word.length >= 4);
}
