import type {
  Episode,
  EpisodeQuery,
  PageLink,
  SearchEntity,
} from "../messaging/episodes.ts";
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
    /** Only the last `hours`, half as strong every `halfLifeHours`. */
    readonly fade?: {
      readonly hours: number;
      readonly halfLifeHours: number;
    };
  };
  /**
   * Only entities a cue reached by one of these signals (active recall: what
   * the query names or matches, not who happens to be in front of them).
   */
  readonly signals?: readonly Signal[];
  /** At most this many entities. */
  readonly maxEntities?: number;
  /**
   * Pages the recalled episodes name come up too (§6, on by default; off to
   * measure without).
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
 * episodes with no fading, within `findEpisodes`' own budget.
 */
export const ACTIVE_RECALL: RecallMode = {
  episodes: {},
  signals: ["mention", "keyword", "semantic"],
  maxEntities: 5,
};

/** What the cues were embedded as, in `searchConcerns`' order. */
export interface CueVectors {
  /** The key the vectors compare under. */
  readonly model: string;
  /** Each concern with who said each line (`Name: words`), for the chats. */
  readonly named: readonly (Float32Array | undefined)[];
  /** Each concern's words alone, for the wiki. */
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
            recalled: recalled.map((episode) =>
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
  const seeds = [...new Set(request.seeds ?? [])].filter(
    (id) => id !== agentId,
  );
  /**
   * Who or what an id is called, as a search matches it by name. A sender keeps
   * its own id (`user:…`, `guest:…`); a player's page is under the bare one.
   */
  const searchEntity = (id: string): SearchEntity => {
    const pageId = id.replace(/^user:/, "");
    const page =
      index.world().pages.get(pageId) ?? index.personal(agentId).get(pageId);
    return { id, names: page ? [page.name, ...page.aliases] : [] };
  };
  // Only pages they can see (§5): a name or alias of a page they don't know
  // never searches their chats, and its passages never rank them.
  const pages = linkedPages(
    index,
    request,
    searched.join("\n"),
    new Set(seeds.map((id) => id.replace(/^user:/, ""))),
  );
  const named = vectors?.named ?? [];
  // The model with whatever came back: a page's or a note's vectors search
  // the chats even when the stimulus has none of its own.
  const chatVectors: EpisodeQuery["vectors"] | undefined = vectors
    ? {
        model: vectors.model,
        byText: vectors.named,
        ...(vectors.extra?.length ? { extra: vectors.extra } : {}),
      }
    : undefined;
  const fade = mode.episodes.fade;
  const episodes = chats(
    agentId,
    {
      texts: searched,
      entities: pages.map((page) => searchEntity(page.id)),
      ...(pages.length || cues.length ? { pages: [...pages, ...cues] } : {}),
      ...(seeds.length ? { seeds: seeds.map(searchEntity) } : {}),
      ...(fade
        ? {
            recency: {
              now: request.now,
              since: request.now - fade.hours * 3_600_000,
              halfLifeMs: fade.halfLifeHours * 3_600_000,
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
