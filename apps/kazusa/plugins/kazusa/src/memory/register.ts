import { existsSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import {
  WikiDeletePayloadSchema,
  WikiIdSchema,
  WikiKindSchema,
  WikiPageFormSavePayloadSchema,
  WikiSavePayloadSchema,
  type WikiEditResult,
  type WikiKind,
  type WikiMember,
  type WikiPageForm,
  type WikiReachResponse,
  type WikiSavePayload,
  type MemoryRunsResponse,
  type WikiLintResponse,
  type WikiListItem,
  type WikiListResponse,
  type WikiPage,
  type WikiPageResponse,
} from "@kazusa/client";
import { listAgentIds } from "openclaw/plugin-sdk/agent-scope-runtime";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { z } from "zod";
import { currentConfig } from "../current-config.ts";
import { sharedDir } from "../shared-dir.ts";
import {
  createRouteRegistrar,
  readJsonBody,
  TEXT_BODY_BYTES,
  sendJson,
} from "../http/helpers.ts";
import type { Clock } from "../clock/clock.ts";
import { pluginSkillLoader } from "../context-engine/skill-loader.ts";
import { resolveStateDir } from "../state-dir.ts";
import { createSkillText, describeTool } from "../skill-text.ts";
import { appendLedgerEntry } from "../ledger.ts";
import { withJournalSeq, type KazusaRealtimeBroadcaster } from "../realtime.ts";
import {
  createSleep,
  REFLECT,
  type Night,
  type SleepDeps,
  type SleepState,
  type Subject,
} from "./sleep.ts";
import {
  embedPending,
  embedQueries,
  openAiEmbedder,
  type Embedder,
} from "./embeddings.ts";
import { modelsConfig } from "../models/config.ts";
import { modelSelection } from "../models/selection.ts";
import {
  configuredChoice,
  registerEmbeddingModels,
} from "./embedding-models.ts";
import { MemoryIndex, WORLD_SCOPE } from "./index.ts";
import { ledgerRenderer } from "../context-engine/context-engine.ts";
import type {
  Episode,
  EpisodeQuery,
  SearchEntity,
} from "../messaging/episodes.ts";
import { lintMap } from "../location/world.ts";
import { renameCards, renamedText } from "../location/pages.ts";
import type { PlaceEdits } from "../location/register.ts";
import { readFrontmatter } from "../markdown/frontmatter.ts";
import { auditWorld, workspacesBeside, type WorldAudit } from "./audit.ts";
import { lintPersonal, lintWorld, type LintFinding } from "./lint.ts";
import { composePage, splitPage, withMembership } from "./form.ts";
import {
  pageKind,
  plainLinks,
  type Certainty,
  type HistoryLine,
  type Page,
  type PageKind,
} from "./page.ts";
import { renderEntity, renderOnYourMind, renderRoster } from "./render.ts";
import {
  linkedPages,
  mentionsIn,
  retrieve,
  searchConcerns,
  type RetrievalRequest,
} from "./retrieve.ts";
import {
  applyOperation,
  newPage,
  withField,
  withNote,
  plansOn,
  withPlan,
} from "./writes.ts";
import { MEMORY_CONFIG } from "./config.ts";
import {
  deleteSource,
  readSource,
  saveSource,
  SourceConflict,
} from "./source.ts";
import {
  createFamiliarity,
  type FamiliarityRecord,
  type FamiliarityService,
} from "./familiarity.ts";

export interface MemoryPrefetch {
  /** `On your mind`, empty when nothing came up. */
  readonly onYourMind: string;
  /** Earlier episodes of their chats that come to mind, best first. */
  readonly episodes?: readonly Episode[];
  /** `People you know`. */
  readonly roster: string;
  readonly ids: readonly string[];
}

export interface RememberedPlace {
  readonly id: string;
  readonly byName: boolean;
}

/** How long a started query embedding waits to be used. */
const QUERY_VECTOR_TTL_MS = 120_000;
/** At most this many recent query embeddings are kept. */
const QUERY_VECTOR_LIMIT = 256;

interface QueryVectorCache {
  readonly entries: Map<
    string,
    {
      readonly at: number;
      readonly vector: Promise<Float32Array | undefined>;
      /** Started by `warm`, and not yet read by a turn. */
      unused: boolean;
    }
  >;
  /** Embeddings `warm` started. */
  warmed: number;
  /** Turns that found theirs started or done. */
  hits: number;
  /** Turns that had to start their own. */
  misses: number;
  /** Warmed embeddings no turn read before they left. */
  wasted: number;
}

const QUERY_VECTORS = Symbol.for("kazusa.queryVectors");

/** The process's query embeddings, shared by every registration. */
function queryVectorCache(): QueryVectorCache {
  const holder = globalThis as { [QUERY_VECTORS]?: QueryVectorCache };
  return (holder[QUERY_VECTORS] ??= {
    entries: new Map(),
    warmed: 0,
    hits: 0,
    misses: 0,
    wasted: 0,
  });
}

/** Forget every query embedding and count, as at process start. */
export function resetQueryVectors(): void {
  const cache = queryVectorCache();
  cache.entries.clear();
  cache.warmed = cache.hits = cache.misses = cache.wasted = 0;
}

/** How many query embeddings are kept, and how often warming paid off. */
export function queryVectorStats(): Omit<QueryVectorCache, "entries"> & {
  readonly entries: number;
} {
  const { entries, ...counts } = queryVectorCache();
  return { ...counts, entries: entries.size };
}

/**
 * One embedding per model and text, shared for two minutes: a turn reuses what
 * Perception started at handoff. The texts not kept yet are embedded together,
 * in one request (`embed`). Expired and least recent entries leave; a failed
 * one leaves at once, so the next asks again.
 */
export function queryVectorsFor(
  embedder: Pick<Embedder, "model"> & { readonly vectors?: string },
  texts: readonly string[],
  warming: boolean,
  embed: (
    texts: readonly string[],
  ) => Promise<ReadonlyArray<Float32Array | undefined>>,
): Promise<Array<Float32Array | undefined>> {
  const cache = queryVectorCache();
  const now = Date.now();
  for (const [key, entry] of cache.entries) {
    if (now - entry.at < QUERY_VECTOR_TTL_MS) break;
    if (entry.unused) cache.wasted += 1;
    cache.entries.delete(key);
  }
  // By the key its vectors are kept under: two endpoints can share a model
  // name and not their vectors.
  const keyOf = (text: string) =>
    `${embedder.vectors ?? embedder.model}\u0000${text}`;
  const vectors = new Map<string, Promise<Float32Array | undefined>>();
  const missing: string[] = [];
  for (const text of new Set(texts)) {
    const found = cache.entries.get(keyOf(text));
    if (!found) {
      missing.push(text);
      continue;
    }
    if (!warming) {
      if (found.unused) cache.hits += 1;
      found.unused = false;
    }
    vectors.set(text, found.vector);
  }
  if (missing.length) {
    if (warming) cache.warmed += missing.length;
    else cache.misses += missing.length;
    const batch = embed(missing).catch(() => []);
    missing.forEach((text, i) => {
      const key = keyOf(text);
      const vector = batch.then((embedded) => embedded[i]);
      const entry = { at: now, vector, unused: warming };
      cache.entries.set(key, entry);
      vectors.set(text, vector);
      void vector.then((value) => {
        if (!value && cache.entries.get(key) === entry)
          cache.entries.delete(key);
      });
    });
  }
  while (cache.entries.size > QUERY_VECTOR_LIMIT) {
    const [oldest, first] = cache.entries.entries().next().value!;
    if (first.unused) cache.wasted += 1;
    cache.entries.delete(oldest);
  }
  return Promise.all(texts.map((text) => vectors.get(text)!));
}

/** The vectors that came back. */
const present = (
  vectors: ReadonlyArray<Float32Array | undefined>,
): Float32Array[] =>
  vectors.filter((vector): vector is Float32Array => Boolean(vector));

/** What passive recall brings back, and from what. */
export interface EpisodeWithin {
  /** At most this many episodes within `tokens`. */
  readonly count: number;
  readonly tokens: number;
  /** From the last `hours`, half as strong every `halfLifeHours`. */
  readonly hours: number;
  readonly halfLifeHours: number;
  /**
   * The lines before the stimulus (`Name: text`): the moment in its context is
   * searched by vector too, alongside the stimulus alone.
   */
  readonly context?: readonly string[];
}

/** An embedder and the key its vectors are kept under (`vectors`). */
export type ChunkEmbedder = Embedder & { readonly vectors: string };

export interface MemoryService {
  /** Public display name for a wiki link; never returns page contents. */
  readonly pageName: (reference: string) => string | undefined;
  /**
   * Starts the embedding `prefetch` will want for this request, without
   * waiting: Perception calls it as it hands a brain its messages, so the
   * turn's first build finds the embedding started or done.
   */
  readonly warm: (request: RetrievalRequest) => void;
  readonly prefetch: (
    request: RetrievalRequest,
    options?: {
      readonly maxTokens?: number;
      readonly rosterLimit?: number;
      /** Already shown this turn (who is here): not listed again. */
      readonly exclude?: readonly string[];
      /**
       * Earlier episodes come to mind too (passive recall): from the last
       * `hours`, half as strong every `halfLifeHours`, within `tokens`.
       */
      readonly episodes?: EpisodeWithin;
    },
  ) => Promise<MemoryPrefetch>;
  /**
   * The chosen embedding model, with the key its vectors are kept under, or
   * none: what saved chat chunks embed with.
   */
  readonly embedder: () => Promise<ChunkEmbedder | undefined>;
  /** They did something with these at `at`: familiarity (`familiarity.ts`). */
  readonly use: FamiliarityService["use"];
  /** How familiar each person and place is to them now, by page id. */
  readonly familiarity: (
    agentId: string,
    now: number,
  ) => Promise<ReadonlyMap<string, number>>;
  /** World events at this place since they last saw it, in the world's words. */
  readonly placeChanges: (
    agentId: string,
    placeId: string,
    now: number,
  ) => readonly string[];
  /** They took the place in: stamps their card and notes what changed. */
  readonly visited: (agentId: string, placeId: string, now: number) => void;
  /**
   * Their own places this text brings up: `byName` when it names one (a name or
   * alias in it), not just shares a word with its page.
   */
  readonly places: (
    agentId: string,
    text: string,
    now: number,
  ) => readonly RememberedPlace[];
  /** Whole entities, one string each, for the decision context. */
  readonly recollections: (
    request: RetrievalRequest,
    limit: number,
  ) => readonly string[];
  readonly lint: (agentId?: string) => readonly LintFinding[];
  readonly audit: () => WorldAudit;
  readonly explain: (agentId: string, pageId?: string) => unknown;
  readonly sleep: ReturnType<typeof createSleep>;
}

const INDEX_CELL = Symbol.for("kazusa.memory");
const NIGHTS_CELL = Symbol.for("kazusa.memory.nights");
type Cells = Map<string, MemoryIndex>;

/** One index per world per process: every registration shares it. */
function sharedIndex(
  api: OpenClawPluginApi,
  worldDir: string,
  model: string,
): MemoryIndex {
  const holder = globalThis as unknown as Record<symbol, Cells | undefined>;
  const cells: Cells = holder[INDEX_CELL] ?? new Map<string, MemoryIndex>();
  holder[INDEX_CELL] = cells;
  let index = cells.get(worldDir);
  if (!index) {
    index = new MemoryIndex({
      worldDir,
      model,
      vectorsPath: path.join(
        resolveStateDir(process.env, homedir()),
        "kazusa",
        "memory-vectors.sqlite",
      ),
      workspaceDir: (agentId) =>
        api.runtime.agent.resolveAgentWorkspaceDir(currentConfig(api), agentId),
    });
    cells.set(worldDir, index);
  }
  return index;
}

/** A rough estimate is enough here: entities are dropped whole, never cut. */
const estimate = (text: string): number => Math.ceil(text.length / 4);

const CERTAINTIES = ["sure", "think so", "suspect", "doubt it"] as const;
const SOURCE = /^(seen it|read it|my guess|(told by|overheard) .+)$/;
const SLUG = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");

export function registerMemory(
  api: OpenClawPluginApi,
  deps: {
    readonly clock: Pick<Clock, "time">;
    readonly broadcaster?: KazusaRealtimeBroadcaster;
    /** The world's states a night's sleep reviews (`stats.review`). */
    readonly states?: SleepDeps["states"];
    /** More calls for the run that goes over a day (`roomForSleep`). */
    readonly room?: SleepDeps["room"];
    /**
     * Perception registers later; it hands a character a turn of their own, for
     * a night asked for by hand.
     */
    readonly turn?: { current?: NonNullable<SleepDeps["deliver"]> };
    /** Location registers later; it edits place pages so the map holds. */
    readonly places?: { current?: PlaceEdits };
    /**
     * What a character took in of their chats (Messaging), leaving out what the
     * turn shows, within `budget` tokens.
     */
    readonly episodes?: (
      agentId: string,
      query: Omit<EpisodeQuery, "hidden">,
      options?: { readonly budget?: number },
    ) => readonly Episode[];
  },
): MemoryService {
  const config = MEMORY_CONFIG.parse(
    (api.pluginConfig as { memory?: unknown } | undefined)?.memory ?? {},
  );
  const worldDir = config.wikiDir ?? sharedDir("wiki");
  const index = sharedIndex(
    api,
    worldDir,
    configuredChoice(config.embedding).vectors,
  );
  const nameOf = (id: string): string | undefined =>
    index.world().pages.get(id)?.name;
  const familiarity = createFamiliarity(
    api.runtime.state.openKeyedStore<FamiliarityRecord>({
      namespace: "familiarity",
      retention: "retained",
    }),
    config.familiarity,
  );
  const familiarTo = (agentId: string, now: number) =>
    familiarity.scores(agentId, now, index.personal(agentId).values());
  const warn = (message: string): void => {
    api.logger.warn(message);
  };

  const models = registerEmbeddingModels(api, {
    selection: modelSelection(api),
    configured: configuredChoice(config.embedding),
    config: modelsConfig(api.pluginConfig),
    useVectors: (vectors) => index.useVectors(vectors),
    progress: () => {
      index.world(); // loads the world wiki if no turn has yet
      return index.embeddingProgress();
    },
    fillIn: () => embedInBackground(),
  });
  /** The chosen model, asked for per use: a key or a switch applies at once. */
  const currentEmbedder = async (): Promise<ChunkEmbedder | undefined> => {
    const choice = await models.current().catch((error: unknown) => {
      warn(`Memory: keywords only, no embedding choice: ${String(error)}`);
      return undefined;
    });
    if (!choice || !models.usable(choice)) return undefined;
    index.useVectors(choice.vectors);
    return {
      ...openAiEmbedder({
        baseUrl: choice.baseUrl,
        model: choice.model,
        apiKey: async () =>
          (
            await api.runtime.modelAuth.resolveApiKeyForProvider({
              provider: choice.provider,
            })
          ).apiKey,
      }),
      vectors: choice.vectors,
    };
  };
  /**
   * The texts' query embeddings, in order, and the key they compare under:
   * those not kept yet in one request (`queryVectorsFor`); none without a
   * model.
   */
  const queryVectors = async (
    texts: readonly string[],
    warming = false,
  ): Promise<
    | {
        readonly model: string;
        readonly vectors: ReadonlyArray<Float32Array | undefined>;
      }
    | undefined
  > => {
    const embedder = await currentEmbedder();
    if (!embedder) return undefined;
    return {
      model: embedder.vectors,
      vectors: await queryVectorsFor(embedder, texts, warming, (missing) =>
        embedQueries(embedder, missing, warn),
      ),
    };
  };
  /** One background embed at a time; a turn never waits for it. */
  let embedding = false;
  function embedInBackground(agentId?: string): void {
    if (embedding) return;
    embedding = true;
    void currentEmbedder()
      .then((embedder) => embedder && embedPending(index, embedder, agentId))
      .catch((error: unknown) => {
        warn(`Memory: embedding failed: ${String(error)}`);
      })
      .finally(() => {
        embedding = false;
      });
  }
  /**
   * The query texts a turn embeds, in one request: each concern as chat chunks
   * are embedded (who said each line) for the chats, and as its words alone for
   * the wiki, whose pages have no speakers (memory.md §7.2); then `more`.
   */
  const queryTexts = (
    concerns: ReturnType<typeof searchConcerns>,
    more: readonly string[] = [],
  ): string[] => [
    ...concerns.map((concern) => concern.named),
    ...concerns.map((concern) => concern.text),
    ...more,
  ];
  /** The request with its concerns' vectors for the wiki: their words alone. */
  const withVector = async (
    request: RetrievalRequest,
  ): Promise<RetrievalRequest> => {
    const embedded = await queryVectors(
      searchConcerns(request).map((concern) => concern.text),
    );
    const found = present(embedded?.vectors ?? []);
    return found.length ? { ...request, queryVectors: found } : request;
  };

  const changesSince = (
    agentId: string,
    placeId: string,
    now: number,
  ): readonly HistoryLine[] => {
    const history = index.world().pages.get(placeId)?.history ?? [];
    const seen = index.personal(agentId).get(placeId)?.seen;
    const today = new Date(now).toISOString().slice(0, 10);
    return history.filter(
      (line) => line.date <= today && (!seen || line.date > seen),
    );
  };

  const workspaceOf = (agentId: string): string =>
    api.runtime.agent.resolveAgentWorkspaceDir(currentConfig(api), agentId);
  const skills = pluginSkillLoader(api);
  const text = createSkillText(skills);
  /** Who or what a character means by `about`, among what they know. */
  const subjectOf = (agentId: string, about: string): Subject => {
    const world = index.world();
    const personal = index.personal(agentId);
    const id =
      mentionsIn(about, personal.values())[0] ??
      world.resolve(about) ??
      mentionsIn(about, world.pages.values())[0] ??
      SLUG(about);
    if (!id) throw new Error("about needs a name.");
    const page = personal.get(id);
    return {
      id,
      kind: page?.kind ?? world.pages.get(id)?.kind ?? "concept",
      name: world.pages.get(id)?.name ?? page?.name ?? about,
      ...(page ? { page } : {}),
      unknown: !page && !world.pages.has(id),
    };
  };
  /**
   * What `recall` would bring up for a name, as lines: the pages a character is
   * shown before one is made for a name nothing answers to.
   */
  const similarTo = async (
    agentId: string,
    about: string,
  ): Promise<string | undefined> => {
    const found = retrieve(
      index,
      await withVector({ agentId, stimulus: about, now: deps.clock.time() }),
    )
      .filter(
        (entity) =>
          (entity.personal ?? entity.world)?.kind !== "day" &&
          entity.signals.some(
            (s) => s === "mention" || s === "keyword" || s === "semantic",
          ),
      )
      .slice(0, 3);
    if (!found.length) return undefined;
    return found
      .map((entity) => {
        const page = entity.personal ?? entity.world;
        return `- ${page?.name ?? entity.id} (\`${entity.id}\`): ${plainLinks(page?.summary ?? "", (id) => nameOf(id) ?? id)}`.trimEnd();
      })
      .join("\n");
  };
  const holder = globalThis as unknown as Record<
    symbol,
    Map<string, Night> | undefined
  >;
  const nights = holder[NIGHTS_CELL] ?? new Map<string, Night>();
  holder[NIGHTS_CELL] = nights;
  const sleep = createSleep(
    {
      index,
      enabled: config.sleep.enabled,
      categories: config.sleep.categories,
      minMinutes: config.sleep.minMinutes,
      everyMinutes: config.sleep.everyMinutes,
      notesPerPage: config.sleep.notesPerPage,
      now: () => deps.clock.time(),
      workspaceOf,
      store: api.runtime.state.openKeyedStore<SleepState>({
        namespace: "memory",
        retention: "retained",
      }),
      touched: familiarity.since,
      subject: subjectOf,
      similar: similarTo,
      text: (ref, values, agentId) =>
        text(ref, values, { agentId, workspaceDir: workspaceOf(agentId) }),
      ...(deps.states ? { states: deps.states } : {}),
      ...(deps.room ? { room: deps.room } : {}),
      deliver: async (agentId, message) => {
        if (!deps.turn?.current)
          throw new Error("Nothing can hand them a turn yet.");
        await deps.turn.current(agentId, message);
      },
      record: async (agentId, event, text) => {
        const simTime = deps.clock.time();
        const payload = {
          ...event,
          pages: [...event.pages],
          newPages: [...event.newPages],
        };
        await appendLedgerEntry(api, {
          agentId,
          stream: "tasks",
          text,
          timestamp: simTime,
          metadata: { kind: "memory.consolidated", payload },
        });
        deps.broadcaster?.broadcast({
          type: "journal",
          event: withJournalSeq({
            simTime,
            actors: [agentId],
            kind: "memory.consolidated",
            payload,
          }),
        });
      },
      warn,
    },
    nights,
  );

  /** Today's plans from MEMORY.md, which a query falls back to with no words. */
  const plansFor = (agentId: string, now: number): string[] => {
    const memory = path.join(workspaceOf(agentId), "MEMORY.md");
    return plansOn(
      existsSync(memory) ? readFileSync(memory, "utf8") : "",
      new Date(now).toISOString().slice(0, 10),
    );
  };

  /**
   * Who or what an id is called, as a search matches it by name. A sender keeps
   * its own id (`user:…`, `guest:…`); a player's page is under the bare one.
   */
  const searchEntity = (agentId: string, id: string): SearchEntity => {
    const pageId = id.replace(/^user:/, "");
    const page =
      index.world().pages.get(pageId) ?? index.personal(agentId).get(pageId);
    return { id, names: page ? [page.name, ...page.aliases] : [] };
  };
  /**
   * Passive recall (chat-context-migration.md §3): the wiki's concerns searched
   * over their chats. Seeds are who and what is in front of them; what was
   * said, what they are doing and their plans are searched each on their own;
   * who those name is matched by name. Only the last `hours` count, older lines
   * fainter.
   */
  const passiveEpisodes = async (
    request: RetrievalRequest,
    within: EpisodeWithin,
    concerns: ReturnType<typeof searchConcerns>,
    vectors: EpisodeQuery["vectors"],
  ): Promise<readonly Episode[]> => {
    if (!deps.episodes) return [];
    const { agentId } = request;
    const searched = concerns.map((concern) => concern.text);
    const seeds = [...new Set(request.seeds ?? [])].filter(
      (id) => id !== agentId,
    );
    // Only pages they can see (§5): a name or alias of a page they don't
    // know never searches their chats, and its passages never rank them.
    const pages = linkedPages(
      index,
      request,
      searched.join("\n"),
      new Set(seeds.map((id) => id.replace(/^user:/, ""))),
    );
    return deps.episodes(
      agentId,
      {
        texts: searched,
        entities: pages.map((page) => searchEntity(agentId, page.id)),
        ...(pages.length ? { pages } : {}),
        seeds: seeds.map((id) => searchEntity(agentId, id)),
        recency: {
          now: request.now,
          since: request.now - within.hours * 3_600_000,
          halfLifeMs: within.halfLifeHours * 3_600_000,
        },
        ...(vectors ? { vectors } : {}),
        limits: { maxEpisodes: within.count },
      },
      { budget: within.tokens },
    );
  };

  const service: MemoryService = {
    sleep,
    warm: (request) => {
      const planned = {
        ...request,
        plans: plansFor(request.agentId, request.now),
      };
      void queryVectors(queryTexts(searchConcerns(planned)), true).catch(
        (error: unknown) => {
          warn(`Memory: could not start an embedding early: ${String(error)}`);
        },
      );
    },
    prefetch: async (request, options) => {
      const planned = {
        ...request,
        plans: plansFor(request.agentId, request.now),
      };
      // What the turn searches by vector, in one request (none of it again
      // if warm asked already): each concern for the chats and for the wiki
      // (`queryTexts`), and for the chats the moment in its context: the
      // lines before it, then what was said.
      const concerns = searchConcerns(planned);
      const spoken = concerns.map((concern) => concern.named);
      const context = options?.episodes?.context?.length
        ? [[...options.episodes.context, spoken[0] ?? ""].join("\n")]
        : [];
      const [embedded, familiar] = await Promise.all([
        queryVectors(queryTexts(concerns, context)),
        familiarTo(request.agentId, request.now),
      ]);
      const count = concerns.length;
      const byText = embedded?.vectors.slice(0, count) ?? [];
      const words = present(embedded?.vectors.slice(count, 2 * count) ?? []);
      const extra = present(embedded?.vectors.slice(2 * count) ?? []);
      const vectors =
        embedded && (byText.some(Boolean) || extra.length)
          ? {
              model: embedded.model,
              byText,
              ...(extra.length ? { extra } : {}),
            }
          : undefined;
      // Earlier episodes, alongside the wiki and on the same concerns.
      const recalled = options?.episodes
        ? passiveEpisodes(planned, options.episodes, concerns, vectors).catch(
            (error: unknown) => {
              warn(
                `Memory: could not recall ${request.agentId}'s chats: ${String(error)}`,
              );
              return [];
            },
          )
        : Promise.resolve([]);
      const entities = retrieve(index, {
        ...planned,
        familiarity: familiar,
        ...(words.length ? { queryVectors: words } : {}),
      });
      embedInBackground(request.agentId);
      const episodes = await recalled;
      const { text, ids } = renderOnYourMind(entities, {
        maxTokens: options?.maxTokens ?? config.maxTokens,
        estimate,
        nameOf,
      });
      return {
        onYourMind: text,
        ...(episodes.length ? { episodes } : {}),
        ids,
        // Nobody twice: not who is On your mind or in front of them.
        roster: renderRoster(
          index.personal(request.agentId).values(),
          options?.rosterLimit ?? config.rosterLimit,
          nameOf,
          familiar,
          new Set([...ids, ...(options?.exclude ?? [])]),
        ),
      };
    },
    pageName: (reference) => {
      const world = index.world();
      const id = world.resolve(reference);
      return id ? world.pages.get(id)?.name : undefined;
    },
    embedder: currentEmbedder,
    use: familiarity.use,
    familiarity: familiarTo,
    placeChanges: (agentId, placeId, now) =>
      changesSince(agentId, placeId, now).map((line) => line.text),
    visited: (agentId, placeId, now) => {
      const workspace = api.runtime.agent.resolveAgentWorkspaceDir(
        currentConfig(api),
        agentId,
      );
      const changes = changesSince(agentId, placeId, now);
      const date = new Date(now).toISOString().slice(0, 10);
      applyOperation(
        path.join(
          workspace,
          "wiki",
          readSource(path.join(workspace, "wiki"), placeId, "concept").path,
        ),
        (raw) => {
          let next = withField(
            raw ?? newPage(nameOf(placeId) ?? placeId, "been there"),
            "seen",
            date,
          );
          for (const line of changes) {
            next = withNote(next, {
              date,
              source: "seen it",
              certainty: "sure",
              text: line.text,
            });
          }
          return next;
        },
      );
    },
    places: (agentId, text, now) =>
      retrieve(index, { agentId, stimulus: text, now })
        .filter(
          (entity) =>
            Boolean(entity.world?.place ?? entity.personal?.place) &&
            entity.signals.some((s) => s === "mention" || s === "keyword"),
        )
        .map((entity) => ({
          id: entity.id,
          byName: entity.signals.includes("mention"),
        })),
    recollections: (request, limit) =>
      retrieve(index, request)
        .filter((entity) => entity.signals.some((s) => s !== "salience"))
        .slice(0, limit)
        .map((entity) => renderEntity(entity, nameOf)),
    audit: () => {
      const config = currentConfig(api);
      const systemAgent = config.agents?.defaults?.systemAgent?.agentId;
      // Registering comes last, and applies only once its run has ended. A cast
      // still on disk has to count, or the audit passes with nobody to check.
      const onDisk = systemAgent
        ? workspacesBeside(workspaceOf(systemAgent))
        : [];
      return auditWorld(
        index.world(),
        [...new Set([...Object.keys(config.agents?.entries ?? {}), ...onDisk])],
        (agentId) => index.personal(agentId),
        systemAgent,
      );
    },
    lint: (agentId) => {
      const world = index.world();
      return agentId
        ? lintPersonal(agentId, index.personal(agentId).values(), world)
        : [
            ...lintWorld(world),
            ...lintMap(config.wikiDir ?? sharedDir("wiki")),
          ];
    },
    explain: (agentId, pageId) => {
      const world = index.world();
      const personal = index.personal(agentId);
      if (pageId) return world.depth(agentId, pageId, personal.has(pageId));
      const footprint = world.footprint(agentId, new Set(personal.keys()));
      return {
        counts: Object.fromEntries(
          Object.entries(footprint).map(([depth, ids]) => [depth, ids.length]),
        ),
        footprint,
        personalPages: personal.size,
      };
    },
  };

  const toolAgent = (context: { agentId?: string }): string => {
    if (!context.agentId) throw new Error("No character is calling this.");
    return context.agentId;
  };
  const simDate = (): string =>
    new Date(deps.clock.time()).toISOString().slice(0, 10);
  const plain = (text: string) => ({
    content: [{ type: "text" as const, text }],
    details: {},
  });

  // Their wording is the `kazusa-tools` skill's.
  const worded = <P>(name: string, parameters: P, agentId?: string) =>
    describeTool(text, { name, parameters }, {}, agentId ? { agentId } : {});

  api.registerTool((context) => ({
    ...worded(
      "recall",
      {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
        additionalProperties: false,
      },
      context.agentId,
    ),
    catalogMode: "direct-only",
    label: "Recall",
    async execute(_id: string, input: unknown) {
      const agentId = toolAgent(context);
      const { query } = z.object({ query: z.string().min(1) }).parse(input);
      // One embedding for both searches: a timed-out one isn't asked again.
      const embedded = await queryVectors([query]);
      const queryVector = embedded?.vectors[0];
      const vectors = queryVector
        ? { model: embedded.model, byText: [queryVector] }
        : undefined;
      const found = retrieve(index, {
        agentId,
        stimulus: query,
        now: deps.clock.time(),
        ...(queryVector ? { queryVectors: [queryVector] } : {}),
      })
        .filter((entity) =>
          entity.signals.some(
            (s) => s === "mention" || s === "keyword" || s === "semantic",
          ),
        )
        .slice(0, 5);
      embedInBackground(agentId);
      // Then what was said, in whole episodes: whoever or whatever the query
      // names matches who spoke or a mention.
      const world = index.world();
      const personal = index.personal(agentId);
      const entities = [
        ...new Set([
          ...mentionsIn(query, personal.values()),
          ...mentionsIn(query, world.pages.values()),
        ]),
      ].map((id): SearchEntity => ({
        id,
        // What everyone calls them, and what this character does.
        names: [
          ...new Set(
            [world.pages.get(id), personal.get(id)].flatMap((page) =>
              page ? [page.name, ...page.aliases] : [],
            ),
          ),
        ],
      }));
      const episodes =
        deps.episodes?.(agentId, {
          texts: [query],
          entities,
          ...(vectors ? { vectors } : {}),
        }) ?? [];
      const said = (ref: string, values: Record<string, string> = {}) =>
        text(`kazusa-results#${ref}`, values, { agentId });
      const render = ledgerRenderer((section) =>
        text(`kazusa-deliveries#${section}`, {}, { agentId }),
      );
      const parts = [
        ...found.map((entity) =>
          said(entity.personal ? "recall-yours" : "recall-everyone", {
            entry: renderEntity(entity, nameOf),
          }),
        ),
        ...(episodes.length
          ? [
              said("recall-chats"),
              ...episodes.map((episode) => render(episode.lines)),
            ]
          : []),
      ];
      return plain(parts.length ? parts.join("\n") : said("recall-nothing"));
    },
  }));

  api.registerTool((context) => ({
    ...worded(
      "look_up",
      {
        type: "object",
        properties: { topic: { type: "string" } },
        required: ["topic"],
        additionalProperties: false,
      },
      context.agentId,
    ),
    catalogMode: "direct-only",
    label: "Look Up",
    async execute(_id: string, input: unknown) {
      const agentId = toolAgent(context);
      const { topic } = z.object({ topic: z.string().min(1) }).parse(input);
      const world = index.world();
      const isPublic = (page: Page | undefined): page is Page =>
        Boolean(page) && world.isPublic(page!);
      const ids = [
        ...new Set([
          ...mentionsIn(topic, world.pages.values()),
          ...index
            .search(agentId, topic)
            .filter(
              (hit) =>
                hit.scope === WORLD_SCOPE &&
                (hit.layer === "L0" ||
                  (hit.layer === "L1" &&
                    ["knows", "close"].includes(
                      world.pages.get(hit.pageId)?.everyone ?? "",
                    ))),
            )
            .map((hit) => hit.pageId),
        ]),
      ]
        .filter((id) => isPublic(world.pages.get(id)))
        .slice(0, 3);
      const text = ids.length
        ? ids
            .map((id) => {
              const page = world.pages.get(id)!;
              // What everyone knows of it: the opening only if everyone knows it.
              const known =
                page.everyone === "knows" || page.everyone === "close"
                  ? page.lead || page.summary
                  : page.summary;
              return `${page.name} \`${id}\`: ${plainLinks(known, (link) => nameOf(link) ?? link).replace(/\s+/g, " ")}`;
            })
            .join("\n")
        : "Nothing public turns up.";
      // Into their own record, so what they read can stay with them.
      await appendLedgerEntry(api, {
        agentId,
        stream: "tasks",
        text: `Looked up "${topic}".\n${text}`,
        timestamp: deps.clock.time(),
      });
      return plain(text);
    },
  }));

  api.registerTool((context) => ({
    ...worded(
      "remember",
      {
        type: "object",
        properties: {
          about: { type: "string" },
          note: { type: "string" },
          source: { type: "string" },
          certainty: { type: "string", enum: [...CERTAINTIES] },
          on: { type: "string" },
          new: { type: "boolean" },
        },
        required: ["about", "note"],
        additionalProperties: false,
      },
      context.agentId,
    ),
    catalogMode: "direct-only",
    label: "Remember",
    async execute(_id: string, input: unknown) {
      const agentId = toolAgent(context);
      const args = z
        .object({
          about: z.string().min(1),
          note: z.string().min(1),
          source: z.string().default("seen it"),
          certainty: z.enum(CERTAINTIES).default("sure"),
          on: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          new: z.boolean().optional(),
        })
        .parse(input);
      const workspace = api.runtime.agent.resolveAgentWorkspaceDir(
        currentConfig(api),
        agentId,
      );
      if (["me", "myself"].includes(args.about.trim().toLowerCase())) {
        sleep.write(agentId, path.join(workspace, "MEMORY.md"), (raw) =>
          withPlan(raw ?? "", args.on ?? simDate(), args.note),
        );
        return plain("Noted in your plans.");
      }
      if (!SOURCE.test(args.source))
        throw new Error(
          "source must be `seen it`, `told by <id>`, `overheard <id>`, `read it` or `my guess`.",
        );
      const world = index.world();
      const person = args.source.match(/^(?:told by|overheard) (.+)$/)?.[1];
      const teller = person && world.resolve(person);
      if (person && !teller)
        throw new Error(`You don't know anyone called ${person}.`);
      const source = teller ? args.source.replace(person, teller) : args.source;
      const subject = subjectOf(agentId, args.about);
      const { id, kind, name } = subject;
      const first = await sleep.knownOrNew(
        agentId,
        subject,
        args.about,
        args.new,
      );
      if (first) return plain(first);
      // Where their page on it is, or would go.
      const file = path.join(
        workspace,
        "wiki",
        readSource(path.join(workspace, "wiki"), id, kind).path,
      );
      const certainty: Certainty = args.certainty;
      sleep.write(
        agentId,
        file,
        (raw) =>
          withNote(raw ?? newPage(name, source), {
            date: sleep.day(agentId) ?? simDate(),
            source,
            certainty,
            text: args.note,
          }),
        { page: id, note: true },
      );
      return plain(`Noted, about ${name}.`);
    },
  }));

  api.registerTool((context) => ({
    ...worded(
      "reflect",
      {
        type: "object",
        properties: {
          about: { type: "string" },
          view: { type: "string" },
          summary: { type: "string" },
          relation: { type: "string" },
          openThreads: { type: "array", items: { type: "string" } },
          theyThinkOfMe: { type: "string" },
          goals: { type: "array", items: { type: "string" } },
          dream: { type: "string" },
          states: {
            type: "object",
            additionalProperties: { type: ["string", "number"] },
          },
          new: { type: "boolean" },
        },
        required: ["about"],
        additionalProperties: false,
      },
      context.agentId,
    ),
    catalogMode: "direct-only",
    label: "Reflect",
    async execute(_id: string, input: unknown) {
      return plain(
        await sleep.reflect(toolAgent(context), REFLECT.parse(input)),
      );
    },
  }));

  // Administrative: allowlisted for the system agent only (`openclaw.json`).
  const textResult = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }],
    details: value,
  });
  api.registerTool({
    name: "wiki_lint",
    label: "Wiki Lint",
    description:
      "Problems in the World Wiki, or in one character's personal wiki when `agent` is given.",
    parameters: {
      type: "object",
      properties: { agent: { type: "string" } },
      additionalProperties: false,
    },
    async execute(_id: string, input: unknown) {
      const { agent } = z.object({ agent: z.string().optional() }).parse(input);
      return textResult(service.lint(agent));
    },
  });
  api.registerTool({
    name: "world_audit",
    label: "World Audit",
    description:
      "Counts for the whole world, plus what lint can't see: characters with no relationships, separate social groups, and how the map divides.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    async execute() {
      return textResult(service.audit());
    },
  });
  api.registerTool({
    name: "memory_preview",
    label: "Memory Preview",
    description:
      "What a character would have come to mind if they read `text` now, with no model call. Use it to check that someone knows what they should and no more.",
    parameters: {
      type: "object",
      properties: { agent: { type: "string" }, text: { type: "string" } },
      required: ["agent", "text"],
      additionalProperties: false,
    },
    async execute(_id: string, input: unknown) {
      const { agent, text } = z
        .object({ agent: z.string(), text: z.string() })
        .parse(input);
      const { onYourMind, ids } = await service.prefetch({
        agentId: agent,
        stimulus: text,
        seeds: [],
        now: Date.now(),
      });
      return textResult({ onYourMind, ids });
    },
  });
  api.registerTool({
    name: "knowledge_explain",
    label: "Knowledge Explain",
    description:
      "How deeply a character knows a World Wiki page and why; with no `page`, everything they know by depth.",
    parameters: {
      type: "object",
      properties: { agent: { type: "string" }, page: { type: "string" } },
      required: ["agent"],
      additionalProperties: false,
    },
    async execute(_id: string, input: unknown) {
      const { agent, page } = z
        .object({ agent: z.string(), page: z.string().optional() })
        .parse(input);
      return textResult(service.explain(agent, page));
    },
  });

  api.registerTool({
    name: "memory_consolidate",
    label: "Consolidate Memory",
    description:
      "Have one character go over everything since they last slept on things, now, in a turn of their own, without waiting for them to sleep.",
    parameters: {
      type: "object",
      properties: { agent: { type: "string" } },
      required: ["agent"],
      additionalProperties: false,
    },
    async execute(_id: string, input: unknown) {
      const { agent } = z.object({ agent: z.string() }).parse(input);
      await sleep.consolidate(agent);
      return textResult({ asked: agent });
    },
  });
  api.registerTool({
    name: "memory_restore",
    label: "Restore Memory",
    description:
      "Undo one night's sleep: every file it touched goes back as it was. The run id is in the memory.consolidated journal event. States it changed stay.",
    parameters: {
      type: "object",
      properties: { agent: { type: "string" }, run: { type: "string" } },
      required: ["agent", "run"],
      additionalProperties: false,
    },
    async execute(_id: string, input: unknown) {
      const { agent, run } = z
        .object({ agent: z.string(), run: z.string() })
        .parse(input);
      return textResult({ restored: await sleep.restore(agent, run) });
    },
  });

  const route = createRouteRegistrar(api);
  const params = (req: { url?: string }): URLSearchParams =>
    new URL(req.url ?? "/", "http://localhost").searchParams;
  const listItem = (page: Page): WikiListItem => ({
    id: page.id,
    kind: page.kind,
    name: page.name,
    aliases: [...page.aliases],
    summary: page.summary,
    ...(page.parent ? { parent: page.parent } : {}),
    ...(page.place ? { place: true } : {}),
    ...(page.group ? { group: true } : {}),
  });
  /**
   * Who knows a page, as the Wiki shows it: in a world not yet upgraded, its
   * older `groups` and `renown` said the new way, so nothing looks empty.
   */
  const whoKnows = (
    page: Page,
  ): Pick<WikiPage, "known" | "in" | "everyone"> => {
    const copy = (list: Page["known"]) =>
      list.map(({ ref, level }) => ({ ref, level }));
    if (index.world().upgraded)
      return {
        ...(page.known.length ? { known: copy(page.known) } : {}),
        ...(page.in.length ? { in: copy(page.in) } : {}),
        ...(page.everyone ? { everyone: page.everyone } : {}),
      };
    const older = page.legacyGroups.filter(
      ({ ref }) => ref.toLowerCase() !== "everyone",
    );
    const member = (level: string) =>
      page.kind === "person" && level !== "heard of";
    const everyone =
      page.legacyGroups.find(({ ref }) => ref.toLowerCase() === "everyone")
        ?.level ??
      (page.renown === "famous"
        ? "knows"
        : page.renown === "known"
          ? "heard of"
          : undefined);
    return {
      known: copy(older.filter(({ level }) => !member(level))),
      in: copy(older.filter(({ level }) => member(level))),
      ...(everyone ? { everyone } : {}),
    };
  };
  const fullPage = (page: Page): WikiPage => ({
    ...listItem(page),
    lead: page.lead,
    sections: page.sections.map((section) => ({
      ...section,
      knownBy: [...section.knownBy],
    })),
    notes: page.notes.map((note) => ({ ...note })),
    history: page.history.map((line) => ({ ...line })),
    openThreads: [...page.openThreads],
    ...(page.theyThinkOfMe ? { theyThinkOfMe: page.theyThinkOfMe } : {}),
    ...(page.relation ? { relation: page.relation } : {}),
    ...whoKnows(page),
    ...(page.home ? { home: page.home } : {}),
    place: page.place,
    group: page.group,
    ...(page.seen ? { seen: page.seen } : {}),
  });
  route("wiki", "GET", async (req, res) => {
    const agent = params(req).get("agent");
    const pages = agent
      ? index.personal(agent).values()
      : index.world().pages.values();
    sendJson(res, 200, {
      pages: [...pages].map(listItem),
      upgraded: index.world().upgraded,
    } satisfies WikiListResponse);
  });
  route("wiki/page", "GET", async (req, res) => {
    const query = params(req);
    const id = query.get("id");
    if (!id) {
      sendJson(res, 400, { error: "Missing required id query parameter." });
      return;
    }
    const agent = query.get("agent");
    const world = index.world().pages.get(id);
    const personal = agent ? index.personal(agent).get(id) : undefined;
    sendJson(res, 200, {
      ...(world ? { world: fullPage(world) } : {}),
      ...(personal ? { personal: fullPage(personal) } : {}),
      ...(agent && world
        ? { knowledge: index.world().depth(agent, id, Boolean(personal)) }
        : {}),
    } satisfies WikiPageResponse);
  });
  route("wiki/reach", "GET", async (req, res) => {
    const id = params(req).get("id");
    if (!id) {
      sendJson(res, 400, { error: "Missing required id query parameter." });
      return;
    }
    const world = index.world();
    const config = currentConfig(api);
    const system = config.agents?.defaults?.systemAgent?.agentId;
    const reach: WikiReachResponse = {
      well: [],
      knows: [],
      heard: [],
      none: 0,
      members: [],
      notes: [],
    };
    const cast = new Set(listAgentIds(config));
    for (const member of world.members(id)) {
      if (!cast.has(member) || member === system) continue;
      const memberPage = world.pages.get(member);
      const level = memberPage
        ? world.memberships(memberPage).get(id)
        : undefined;
      reach.members.push({
        id: member,
        name: memberPage?.name ?? member,
        ...(level ? { level } : {}),
      });
    }
    for (const agent of listAgentIds(config)) {
      if (agent === system || agent === id) continue;
      const agentName = world.pages.get(agent)?.name ?? agent;
      const personalPage = index.personal(agent).get(id);
      const { depth, why, through } = world.depth(
        agent,
        id,
        Boolean(personalPage),
      );
      const person = {
        id: agent,
        name: agentName,
        ...(depth !== "none" ? { why } : {}),
        ...(through ? { through } : {}),
      };
      if (depth === "intimate") reach.well.push(person);
      else if (depth === "familiar") reach.knows.push(person);
      else if (depth === "heard of") reach.heard.push(person);
      else reach.none += 1;
      if (
        personalPage &&
        (personalPage.summary.trim() ||
          personalPage.lead.trim() ||
          personalPage.relation?.trim() ||
          personalPage.openThreads.length ||
          personalPage.notes.length)
      ) {
        reach.notes?.push({
          id: agent,
          name: agentName,
          summary: personalPage.summary,
          lead: personalPage.lead,
          ...(personalPage.relation ? { relation: personalPage.relation } : {}),
          ...(personalPage.openThreads.length
            ? { openThreads: [...personalPage.openThreads] }
            : {}),
          ...(personalPage.notes.length
            ? {
                notes: personalPage.notes.map(({ date, text }) => ({
                  date,
                  text,
                })),
              }
            : {}),
        });
      }
    }
    for (const list of [
      reach.well,
      reach.knows,
      reach.heard,
      reach.members,
      reach.notes ?? [],
    ])
      list.sort((a, b) => a.name.localeCompare(b.name));
    sendJson(res, 200, reach);
  });
  /** The world's wiki, or one character's; never a path the request names. */
  const wikiRoot = (agent: string | null | undefined): string => {
    if (!agent) return worldDir;
    if (!listAgentIds(currentConfig(api)).includes(agent))
      throw new Error(`No character called ${agent}.`);
    return path.join(workspaceOf(agent), "wiki");
  };
  // Editing by hand: the Markdown is the page, so the next turn reads it.
  route("wiki/source", "GET", async (req, res) => {
    const query = params(req);
    const id = WikiSavePayloadSchema.shape.id.parse(query.get("id"));
    const kind = WikiKindSchema.optional().parse(
      query.get("kind") ?? undefined,
    );
    const agent = query.get("agent");
    // A new page of theirs goes where the world keeps the same thing.
    const fallback = kind ?? index.world().pages.get(id)?.kind;
    sendJson(res, 200, readSource(wikiRoot(agent), id, fallback));
  });
  const PLACE_ID_FIELD = z.object({ place_id: z.string().optional() });
  const placeIdIn = (text: string): string | undefined => {
    try {
      return readFrontmatter(text, PLACE_ID_FIELD).data.place_id;
    } catch {
      return undefined;
    }
  };
  const conflict = (res: ServerResponse, error: unknown): void => {
    if (!(error instanceof SourceConflict)) throw error;
    sendJson(res, 409, { error: error.message, current: error.current });
  };
  /** Writes a page by hand, as the raw editor and the form both do. */
  const savePage = async (
    payload: WikiSavePayload,
  ): Promise<ReturnType<typeof saveSource>> => {
    const kind = payload.kind ?? index.world().pages.get(payload.id)?.kind;
    const root = wikiRoot(payload.agent);
    {
      // A world place saved under a new `place_id` is renamed, so whatever
      // names it, and whoever is there, follows instead of losing it.
      const current = readSource(root, payload.id, kind);
      const from = current.exists ? placeIdIn(current.text) : undefined;
      const to = placeIdIn(payload.text);
      const places = deps.places?.current;
      if (
        !payload.agent &&
        places &&
        from !== undefined &&
        to !== undefined &&
        from !== to
      ) {
        if (payload.base !== undefined && payload.base !== current.hash)
          throw new SourceConflict(current);
        await places.rename(from, to);
        index.invalidateWorld();
        return saveSource(root, {
          id: to,
          kind: "concept",
          text: renamedText(payload.text, { [from]: to }),
        });
      }
      // A world place saved as no place any more comes off the map the way
      // a removed one does, its page kept: what was in it moves up, homes and
      // people there go to its area, routes to it go.
      if (!payload.agent && places && from !== undefined && to === undefined) {
        if (payload.base !== undefined && payload.base !== current.hash)
          throw new SourceConflict(current);
        await places.remove(from, path.join(root, current.path), payload.text);
        index.invalidateWorld();
        return readSource(root, payload.id, kind);
      }
      const saved = saveSource(root, {
        id: payload.id,
        text: payload.text,
        ...(kind ? { kind } : {}),
        ...(payload.base !== undefined ? { base: payload.base } : {}),
      });
      index.invalidateWorld();
      return saved;
    }
  };
  route("wiki/save", "POST", async (req, res) => {
    const payload = WikiSavePayloadSchema.parse(
      await readJsonBody(req, TEXT_BODY_BYTES),
    );
    try {
      sendJson(res, 200, await savePage(payload));
    } catch (error) {
      conflict(res, error);
    }
  });
  /** A page's kind: what was asked, else where it lives. */
  const kindOf = (root: string, id: string, asked?: WikiKind): PageKind =>
    asked ?? pageKind(readSource(root, id).path.split("/").join(path.sep));
  route("wiki/form", "GET", async (req, res) => {
    const query = params(req);
    const id = WikiIdSchema.safeParse(query.get("id")).data;
    if (!id) {
      sendJson(res, 400, { error: "Say which page, by its id." });
      return;
    }
    const agent = query.get("agent") ?? undefined;
    const asked = WikiKindSchema.safeParse(query.get("kind") ?? undefined);
    const root = wikiRoot(agent);
    const kind = kindOf(root, id, asked.success ? asked.data : undefined);
    const source = readSource(root, id, kind);
    sendJson(res, 200, {
      id,
      kind,
      exists: source.exists,
      hash: source.hash,
      ...splitPage(source.text, { id, kind, personal: agent !== undefined }),
      ...(agent || kind !== "concept" ? {} : { members: membersOf(id) }),
    } satisfies WikiPageForm);
  });
  /** The characters in a group, from their pages' `in`. */
  const membersOf = (id: string): WikiMember[] => {
    const world = index.world();
    return [...world.pages.values()]
      .filter((page) => page.kind === "person")
      .flatMap((page) => {
        // As the model reads it: the group by any name, the closer of two.
        const level = world.memberships(page).get(id);
        return level ? [{ id: page.id, name: page.name, level }] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  type WikiMemberPick = {
    readonly id: string;
    readonly level: "heard of" | "knows" | "close";
  };
  /** Writes who is in a group onto each character whose place in it changed. */
  const saveMembers = (id: string, wanted: readonly WikiMemberPick[]) => {
    const world = index.world();
    const group = world.pages.get(id);
    const names = [id, ...(group ? [group.name, ...group.aliases] : [])];
    const before = new Map(
      membersOf(id).map(({ id: who, level }) => [who, level]),
    );
    const after = new Map(wanted.map(({ id: who, level }) => [who, level]));
    for (const who of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(who) === after.get(who)) continue;
      const current = readSource(worldDir, who, "person");
      if (!current.exists) continue;
      saveSource(worldDir, {
        id: who,
        kind: "person",
        base: current.hash,
        text: withMembership(current.text, id, names, after.get(who)),
      });
    }
    index.invalidateWorld();
  };
  route("wiki/form/save", "POST", async (req, res) => {
    const payload = WikiPageFormSavePayloadSchema.parse(
      await readJsonBody(req, TEXT_BODY_BYTES),
    );
    const root = wikiRoot(payload.agent);
    const kind = kindOf(root, payload.id, payload.kind);
    const source = readSource(root, payload.id, kind);
    const NAME = z.object({ name: z.string().optional() });
    const nameIn = (text: string): string | undefined => {
      try {
        return readFrontmatter(text, NAME).data.name;
      } catch {
        return undefined;
      }
    };
    try {
      const saved = await savePage({
        id: payload.id,
        ...(payload.agent ? { agent: payload.agent } : {}),
        kind,
        base: payload.base,
        text: composePage(source.text, payload, payload.moveOther === true, {
          id: payload.id,
          kind,
          personal: payload.agent !== undefined,
        }),
      });
      if (!payload.agent && payload.members)
        saveMembers(saved.id, payload.members);
      // A place called something new: characters' cards for it follow.
      const after = source.exists ? readSource(root, saved.id, kind) : source;
      const name = nameIn(after.text);
      if (
        !payload.agent &&
        source.exists &&
        placeIdIn(after.text) !== undefined &&
        name !== undefined &&
        name !== nameIn(source.text)
      ) {
        renameCards({
          workspaces: listAgentIds(currentConfig(api)).map(workspaceOf),
          id: placeIdIn(after.text)!,
          name,
          cwd: process.cwd(),
        });
        index.invalidateWorld();
      }
      sendJson(res, 200, saved);
    } catch (error) {
      conflict(res, error);
    }
  });
  route("wiki/delete", "POST", async (req, res) => {
    const payload = WikiDeletePayloadSchema.parse(await readJsonBody(req));
    const root = wikiRoot(payload.agent);
    const page = payload.agent
      ? undefined
      : index.world().pages.get(payload.id);
    try {
      const current = readSource(root, payload.id);
      if (
        !current.exists ||
        (payload.base !== undefined && payload.base !== current.hash)
      )
        throw new SourceConflict(current);
      if (
        page?.kind === "person" &&
        listAgentIds(currentConfig(api)).includes(payload.id)
      ) {
        sendJson(res, 400, {
          error: `${payload.id} is a character in this world; their card can't be deleted while they are.`,
        });
        return;
      }
      const places = deps.places?.current;
      const placeId =
        payload.agent || !current.exists ? undefined : placeIdIn(current.text);
      if (placeId !== undefined && places) {
        const { changed, relocated } = await places.remove(
          placeId,
          path.join(root, current.path),
        );
        index.invalidateWorld();
        sendJson(res, 200, {
          id: payload.id,
          changed: [...changed],
          relocated: [...relocated],
        } satisfies WikiEditResult);
        return;
      }
      deleteSource(root, payload);
      index.invalidateWorld();
      sendJson(res, 200, {
        id: payload.id,
        changed: [],
        relocated: [],
      } satisfies WikiEditResult);
    } catch (error) {
      conflict(res, error);
    }
  });
  // Go over the day now, on request: what a long sleep starts, in its own turn.
  route("memory/consolidate", "POST", async (req, res) => {
    const { agent } = z
      .object({ agent: z.string().min(1) })
      .parse(await readJsonBody(req));
    await sleep.consolidate(agent);
    sendJson(res, 200, { asked: agent });
  });
  route("memory/runs", "GET", async (req, res) => {
    const agent = params(req).get("agent");
    if (!agent) {
      sendJson(res, 400, { error: "Missing required agent query parameter." });
      return;
    }
    sendJson(res, 200, {
      runs: (await sleep.runs(agent)).map((run) => ({
        id: run.id,
        at: run.at,
        files: Object.entries(run.preimages).map(([file, before]) => ({
          path: file,
          before,
          after: run.postimages[file] ?? null,
        })),
      })),
    } satisfies MemoryRunsResponse);
  });
  // Characters are part of the wiki: one list, so the count is the whole.
  route("wiki/lint", "GET", async (_req, res) => {
    const config = currentConfig(api);
    const systemAgent = config.agents?.defaults?.systemAgent?.agentId;
    sendJson(res, 200, {
      findings: [
        ...service.lint(),
        ...listAgentIds(config)
          .filter((agent) => agent !== systemAgent)
          .flatMap((agent) =>
            service.lint(agent).map((finding) => ({ ...finding, agent })),
          ),
      ],
    } satisfies WikiLintResponse);
  });

  return service;
}
