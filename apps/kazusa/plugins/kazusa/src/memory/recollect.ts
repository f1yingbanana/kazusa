import type { Episode, EpisodeQuery, PageLink } from "../messaging/episodes.ts";
import type { MemoryIndex } from "./index.ts";
import {
  linkedPages,
  retrieve,
  searchConcerns,
  type Entity,
  type RetrievalRequest,
  type Signal,
} from "./retrieve.ts";

/**
 * What a character took in of their chats that answers a query, within `budget`
 * tokens (Messaging's `findEpisodes`, leaving out what the turn shows).
 */
export type ChatReader = (
  agentId: string,
  query: Omit<EpisodeQuery, "hidden">,
  options?: { readonly budget?: number },
) => readonly Episode[];

/**
 * How one recall reads (chat-context-migration.md §6): the same graph, other
 * settings. Passive recall is cued by the moment, with a high bar, and older
 * chats fainter; active recall (`recall`) by what the character chose to look
 * for, with no fading: their chat history is theirs to scroll.
 */
export interface RecallMode {
  readonly episodes: {
    /** At most this many episodes, within `tokens`. */
    readonly count?: number;
    readonly tokens?: number;
    /** Only the last `hours`, older ones fainter. */
    readonly fade?: { readonly hours: number };
    /**
     * The lines before the moment (`Name: words`), as passive recall reads it
     * in its context.
     */
    readonly context?: readonly string[];
  };
  /**
   * Only entities a cue reached by one of these signals (active recall: what
   * the query names or matches, not who happens to be in front of them).
   */
  readonly signals?: readonly Signal[];
  /** At most this many entities. */
  readonly maxEntities?: number;
  /**
   * Pages the strongest recalled episodes name come up too (§6, §7; on by
   * default; off to measure without).
   */
  readonly episodePages?: boolean;
  /** What a named thing's own text brings to mind (on by default). */
  readonly associations?: boolean;
  /** A reached note searches the conversation it came from (default on). */
  readonly noteSources?: boolean;
}

/**
 * At most this many notes search the conversations they came from in one
 * recall: on the real pool more crowded out what the moment needed (§6).
 */
const MAX_NOTE_SOURCES = 3;
/**
 * Only the strongest recalled episodes bring the pages they name (§7): on the
 * real pool, the pages named in the 4th to 10th added 166 tokens a turn and 1%
 * of their parts were needed (8% needed or related), against 12% (38%) for what
 * On your mind showed anyway. A faint memory doesn't bring everything about the
 * people in it.
 */
const EPISODE_PAGES = 3;
const DAY_MS = 86_400_000;

/**
 * The notes the cues reached, best entity first, as cues for the chats (§6):
 * each searches the conversation it came from, by the day it was written and
 * who it was heard from.
 */
function wikiCues(index: MemoryIndex, entities: readonly Entity[]): PageLink[] {
  const cues: PageLink[] = [];
  for (const entity of entities) {
    const notes = [
      ...(entity.personal?.notes ?? []),
      ...(entity.world?.notes ?? []),
    ];
    for (const text of entity.reached ?? []) {
      const note = notes.find((note) => note.text === text);
      const from = note ? Date.parse(`${note.date}T00:00:00Z`) : NaN;
      if (!note || Number.isNaN(from)) continue;
      const vector = index.vectorOf(text);
      const who = /^(?:told by|overheard) (.+)$/.exec(note.source)?.[1];
      cues.push({
        id: `${entity.id}#${cues.length}`,
        names: [],
        words: text,
        ...(vector ? { vectors: [vector] } : {}),
        source: {
          from,
          to: from + DAY_MS,
          ...(who ? { speakers: [who, `user:${who}`] } : {}),
        },
      });
    }
  }
  return cues;
}

/**
 * `recall`: what the query names or matches, at most 5 entities, and whole
 * episodes with no fading, within 6,000 tokens. A character asks for it rarely
 * (48 times in about 28,000 turns on the 2026-12-01 live run), and what they
 * asked about often ranks past the first few chunks: asked about what a moment
 * needed, it found 27 of 48 needed lines at 1,500 tokens, 38 at 6,000 and 44 at
 * any size, whatever the weights.
 */
export const ACTIVE_RECALL: RecallMode = {
  episodes: { tokens: 6_000 },
  signals: ["mention", "keyword", "semantic"],
  maxEntities: 5,
};

/** What the cues were embedded as, in `searchConcerns`' order. */
export interface CueVectors {
  /** The key the vectors compare under. */
  readonly model: string;
  /** Each concern's words alone, for the wiki and the chats. */
  readonly plain: readonly (Float32Array | undefined)[];
  /** The moment in its context, with no words of its own: chats only. */
  readonly extra?: readonly Float32Array[];
}

/** What came to mind: wiki entities and chat episodes, best first. */
export interface Recollection {
  readonly entities: readonly Entity[];
  readonly episodes: readonly Episode[];
}

const present = (
  vectors: readonly (Float32Array | undefined)[],
): Float32Array[] =>
  vectors.filter((vector): vector is Float32Array => Boolean(vector));

/**
 * One recall over a character's wiki and chats (chat-context-migration.md §6),
 * passive or active by `mode`. The wiki ranks its pages (`retrieve`); the chats
 * are searched on the same concerns, each on its own, with who and what is in
 * front of them as seeds, the pages the concerns name followed to the chunks
 * they link to (§5), and only what this character can see on every hop.
 */
export function recollect(
  index: MemoryIndex,
  chats: ChatReader | undefined,
  request: RetrievalRequest,
  vectors: CueVectors | undefined,
  mode: RecallMode,
): Recollection {
  const { agentId } = request;
  const concerns = searchConcerns(request);
  const plain = present(vectors?.plain ?? []);
  /** The wiki, with what came to mind from the chats as one more cue. */
  const wiki = (recalled: readonly Episode[]): Entity[] => {
    const ranked = retrieve(index, {
      ...request,
      ...(plain.length ? { queryVectors: plain } : {}),
      ...(mode.associations === false ? { associations: false } : {}),
      ...(recalled.length && mode.episodePages !== false
        ? {
            recalled: recalled
              .slice(0, EPISODE_PAGES)
              .map((episode) =>
                episode.lines.map((line) => line.text).join("\n"),
              ),
          }
        : {}),
    });
    const signals = mode.signals;
    return ranked
      .filter(
        (entity) =>
          !signals || entity.signals.some((signal) => signals.includes(signal)),
      )
      .slice(0, mode.maxEntities ?? Infinity);
  };
  if (!chats) return { entities: wiki([]), episodes: [] };
  // The notes the wiki reached search the conversations they came from
  // (§6). Other passages searching the chats by their words and vectors
  // found more on the engineered set and cost precision on the real pool.
  const cues =
    mode.noteSources === false
      ? []
      : wikiCues(index, wiki([])).slice(0, MAX_NOTE_SOURCES);

  const searched = concerns.map((concern) => concern.text);
  const seeds = new Set(
    (request.seeds ?? []).map((id) => id.replace(/^user:/, "")),
  );
  // Only pages they can see (§5): a name or alias of a page they don't know
  // never searches their chats, and its passages never rank them.
  const pages = linkedPages(index, request, searched.join("\n"), seeds);
  // The last line perceived: who is speaking to them, and where. Active
  // recall has no one in front of it: the people its query names instead.
  const last = [
    ...request.stimulus.matchAll(
      /^\s*-\s*\[[^\]`]*`((?:user:)?[^`]+)`[^\]]*\]\s*\(chat:([^)]+)\)/gm,
    ),
  ].at(-1);
  const speakers = mode.episodes.fade
    ? last
      ? [last[1]]
      : []
    : pages
        .filter(
          (page) =>
            (
              index.world().pages.get(page.id) ??
              index.personal(agentId).get(page.id)
            )?.kind === "person",
        )
        .flatMap((page) => [page.id, `user:${page.id}`]);
  const context = mode.episodes.context?.length
    ? [...mode.episodes.context, concerns[0]?.named ?? ""].join("\n")
    : undefined;
  // The model with whatever came back: a page's or a note's vectors search
  // the chats even when the stimulus has none of its own.
  const chatVectors: EpisodeQuery["vectors"] | undefined = vectors
    ? {
        model: vectors.model,
        byText: vectors.plain,
        ...(vectors.extra?.length ? { extra: vectors.extra } : {}),
      }
    : undefined;
  const fade = mode.episodes.fade;
  const episodes = chats(
    agentId,
    {
      texts: searched,
      ...(context ? { context } : {}),
      ...(speakers.length ? { speakers } : {}),
      ...(fade && last ? { chatId: last[2] } : {}),
      ...(pages.length || cues.length ? { pages: [...pages, ...cues] } : {}),
      ...(fade
        ? {
            recency: {
              now: request.now,
              since: request.now - fade.hours * 3_600_000,
            },
          }
        : {}),
      ...(chatVectors ? { vectors: chatVectors } : {}),
      ...(mode.episodes.count === undefined
        ? {}
        : { limits: { maxEpisodes: mode.episodes.count } }),
    },
    mode.episodes.tokens === undefined
      ? undefined
      : { budget: mode.episodes.tokens },
  );
  return { entities: wiki(episodes), episodes };
}
