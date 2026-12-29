import type {
  DecisionAnswer,
  DecisionBatch,
} from "openclaw/plugin-sdk/decisions";
import { namesThem } from "../context-engine/decision-context.ts";
import type { ParsedSkillDocument } from "../context-engine/skill-loader.ts";
import { heardAs } from "../messaging/conversations.ts";
import type { MessageStore } from "../messaging/message-database.ts";
import { mediumOf } from "../messaging/chunks.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import type { MemoryService, Speaker } from "../memory/register.ts";
import type { Said } from "../memory/said.ts";
import type { SkillText } from "../skill-text.ts";
import type { StatsService } from "../stats/register.ts";
import type { StoriesConfig } from "./config.ts";
import { judgedIn, questionsAbout, together } from "./judgment.ts";
import type {
  Fresh,
  Pause,
  Story,
  StoryStore,
  Unsettled,
} from "./story-database.ts";
import {
  accountIn,
  blocksOf,
  learnedIn,
  type Line,
  momentOf,
  nearest,
  type NewNote,
  type Note,
  noteLines,
  notesIn,
  numbered,
  openedIn,
  OWN_PART,
  paragraphsFor,
  peopleIn,
  placedIn,
  staysOf,
  strengthOf,
  takenPartIn,
} from "./stories.ts";

/**
 * Looking back (memory.md §7.8): lines are set aside as they are said, and once
 * enough of them wait, a cheap model makes short notes of them and says which
 * stories the notes belong to, those they have or new ones, in one answer. The
 * decision model then judges every story that got notes again as a whole, all
 * in one call, so one that began dull can become strong. A strong one is told
 * on a page of their wiki once it pauses. Once a day is over, what its stories
 * change between them and others goes on those people's pages, and what they
 * learn from them on the page of whom or what it is about.
 */
export interface LookDeps {
  readonly store: StoryStore;
  readonly messages: Pick<
    MessageStore,
    "since" | "lastSequence" | "chunkHolding"
  >;
  readonly config: Pick<
    StoriesConfig,
    "lookAfterChars" | "restHours" | "lookAfterHours" | "pageFrom"
  >;
  /** Whose stories are kept, now. */
  readonly characters: () => ReadonlySet<string>;
  readonly nameOf: (id: string) => string;
  /** Every name they answer to. */
  readonly namesOf: (id: string) => readonly string[];
  readonly placeName: (id: string) => string;
  readonly text: SkillText;
  /** Asks the memory model; its reply's text. */
  readonly ask: (
    prompt: string,
    maxTokens: number,
    signal?: AbortSignal,
  ) => Promise<string>;
  /**
   * Asks the decision model; nothing where it can't answer such a question, as
   * against one that can't be reached, which throws.
   */
  readonly decide: (
    agentId: string,
    batch: DecisionBatch,
    rubricVersion: string,
    signal?: AbortSignal,
  ) => Promise<Readonly<Record<string, DecisionAnswer>> | undefined>;
  /** What it is asked by: the `story-judgment` skill. */
  readonly rubric: (agentId: string) => Promise<ParsedSkillDocument>;
  /** Writes a story as a page of their wiki, and returns its id. */
  readonly keepPage: MemoryService["keepStory"];
  readonly people: MemoryService["people"];
  readonly learning: MemoryService["learning"];
  /** The world's states a day changes (`stats.review`). */
  readonly states?: StatsService["review"];
  /** Sim time. */
  readonly now: () => number;
}

const HOUR_MS = 3_600_000;
/** Messages read at a time, so no pass holds the main thread for long. */
const BATCH = 200;
/** What was said this recently (sim) may not have been read yet. */
const SETTLE_MS = 10 * 60_000;
/** Further behind than this (sim), the last pass was not a moment ago. */
const STALE_MS = 48 * HOUR_MS;
/** A line's words at most: enough to follow, and nobody fills a look alone. */
const LINE_CHARS = 150;
const NAME_CHARS = 40;
/** A chat this big is a public square, not a talk they are part of. */
const CROWD = 20;
/** The most one look reads, and the most it chooses that from. */
const LOOK_CHARS = 60_000;
const WAITING_CHARS = 10 * LOOK_CHARS;
/** Lines nobody will answer about are let go once they are this few. */
const LEAST_CHARS = 2_000;
/** Stories the placing is shown: the last to move, and older ones by words. */
const LATEST = 9;
const OLDER = 5;
/** Stories gone through for those older ones. */
const REMEMBERED = 500;
/** Notes in no story that may still go in one. */
const LOOSE = 15;
/** People whose pages are gone over in one question. */
const PEOPLE = 6;
/** Fewer notes of someone than this say nothing of how things stand. */
const PERSON_NOTES = 2;
/** Notes of one story shown for a person's page. */
const STORY_LINES = 14;
/** A story that begins to matter later than this is told from its notes. */
const KEEP_WORDS_MS = 7 * 24 * HOUR_MS;
/** Weak stories in a row that a page begins with, as what led up to it. */
const LED_UP = 3;
/** Times one thing is asked before it is let be. */
const ASKS = 3;
const NOTES_TOKENS = 6_000;
const WRITE_TOKENS = 2_800;
const PEOPLE_TOKENS = 3_600;
const LEARN_TOKENS = 1_500;
/** Of what they learned before, the latest shown. */
const LESSONS_SHOWN = 20;

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A message as a line for each of `listeners` who said it or took it in, but
 * for those it passed by in a crowd. What all of them share is worked out
 * once.
 */
function linesOf(
  deps: LookDeps,
  message: MessageDelivery,
  listeners: readonly string[],
): { readonly agentId: string; readonly line: Line }[] {
  const { sender, chatId, audience } = message;
  const words = flat(heardAs(message.params));
  if (!words || !listeners.length) return [];
  const unread = new Set(
    message.copies
      .filter((copy) => copy.role === "user" && copy.readAt === undefined)
      .map((copy) => copy.agentId),
  );
  const medium = mediumOf(chatId);
  const crowd = medium === "text" && audience.length > CROWD;
  const who = listeners.filter(
    (id) =>
      id === sender ||
      (!unread.has(id) && (!crowd || namesThem(words, deps.namesOf(id)))),
  );
  if (!who.length) return [];
  const speaker = `${flat(message.senderName).slice(0, NAME_CHARS)}${sender.startsWith("guest:") ? " (visitor)" : ""}`;
  const said = words.slice(0, LINE_CHARS);
  const held =
    medium === "in person"
      ? deps.messages.chunkHolding(message, { open: true })?.place
      : undefined;
  const place = held ? { placeId: held, place: deps.placeName(held) } : {};
  const members = crowd
    ? []
    : audience
        .filter((id) => !id.startsWith("guest:"))
        .map((id) => ({ id, name: deps.nameOf(id) }));
  return who.map((agentId) => ({
    agentId,
    line: {
      sequence: message.sequence,
      chatId,
      at: message.timestamp,
      own: agentId === sender,
      sender,
      senderName: message.senderName,
      text: `${agentId === sender ? "you" : speaker}: ${said}`,
      medium,
      crowd,
      ...place,
      company: members
        .filter(({ id }) => id !== agentId)
        .map(({ name }) => name),
    },
  }));
}

/**
 * Sets aside what was said since the last pass for everyone whose stories are
 * kept. Each message is read once, whoever heard it. The first pass begins at
 * the present, and so does one after days with this switched off.
 */
export function setAside(deps: LookDeps): void {
  const { store, messages } = deps;
  const characters = deps.characters();
  const after = store.cursor();
  const now = deps.now();
  const batch = after === undefined ? [] : messages.since(after, BATCH);
  if (after === undefined || (batch[0]?.timestamp ?? now) < now - STALE_MS) {
    store.setAside([], messages.lastSequence());
    return;
  }
  const settled = now - SETTLE_MS;
  const wait = batch.findIndex(({ timestamp }) => timestamp > settled);
  const ready = wait < 0 ? batch : batch.slice(0, wait);
  const last = ready.at(-1);
  if (!last) return;
  store.setAside(
    ready.flatMap((message) =>
      linesOf(
        deps,
        message,
        [...new Set([message.sender, ...message.audience])].filter((id) =>
          characters.has(id),
        ),
      ),
    ),
    last.sequence,
  );
}

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Enough new to look back on, or waiting long enough. */
const isEnough = (
  { config, now }: LookDeps,
  { chars, since }: Fresh,
): boolean => {
  const waited = now() - since;
  return (
    (chars >= config.lookAfterChars && waited >= config.restHours * HOUR_MS) ||
    waited >= config.lookAfterHours * HOUR_MS
  );
};

/**
 * A story pauses when nothing came of it for longer than two looks are apart,
 * and is not waited for longer than the time they look back at least. By the
 * times of its notes, so it is the same after a restart.
 */
const pauseOf = ({ config, now }: LookDeps): Pause => ({
  quiet: now() - (config.restHours + 1) * HOUR_MS,
  long: now() - config.lookAfterHours * HOUR_MS,
});

/** When today began. */
const todayOf = ({ now }: LookDeps): number =>
  Date.parse(`${dayOf(now())}T00:00:00Z`);

/** Whether all that was said to them before today has been read. */
const hasReadTheDay = (deps: LookDeps, agentId: string): boolean =>
  (deps.store.fresh().get(agentId)?.since ?? Infinity) >= todayOf(deps);

/** Who has something to look back on. */
export function due(deps: LookDeps): string[] {
  const { store } = deps;
  const over = store
    .unsettledOf(todayOf(deps))
    .filter((agentId) => hasReadTheDay(deps, agentId));
  const kept = deps.characters();
  const ready = [...store.fresh()]
    .filter(([, fresh]) => isEnough(deps, fresh))
    .map(([agentId]) => agentId);
  // Whoever was cut off in the middle goes on first.
  return [
    ...new Set([...store.unfinished(pauseOf(deps)), ...over, ...ready]),
  ].filter((id) => kept.has(id));
}

/** No usable answer, asked `ASKS` times: as against a model out of reach. */
class Unreadable extends Error {}

/** Asks until the reply can be read, `times` times at most. */
async function answer<T>(
  { ask }: LookDeps,
  prompt: string,
  maxTokens: number,
  read: (reply: string) => T,
  signal?: AbortSignal,
  times = ASKS,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < times; i += 1) {
    const reply = await ask(prompt, maxTokens, signal);
    try {
      return read(reply);
    } catch (error) {
      last = error;
    }
  }
  throw new Unreadable(String(last));
}

/** What `asked` comes to, or `otherwise` where no answer can be used. */
async function or<T, U>(asked: Promise<T>, otherwise: U): Promise<T | U> {
  try {
    return await asked;
  } catch (error) {
    if (error instanceof Unreadable) return otherwise;
    throw error;
  }
}

const paragraphs = (...parts: readonly (string | undefined)[]): string =>
  parts.filter(Boolean).join("\n\n");

/** The sections of the prompts (`story-memory`), as they ask about someone. */
const promptText =
  ({ text, nameOf }: LookDeps, agentId: string) =>
  (section: string, values: Readonly<Record<string, string>> = {}): string =>
    text(
      `story-memory#${section}`,
      { me: nameOf(agentId), ...values },
      { agentId },
    );

const lengthOf = (lines: readonly Line[]): number =>
  lines.reduce((sum, { text }) => sum + text.length, 0);

/** The oldest of these lines, `maxChars` of them at most but always one. */
function oldest(lines: readonly Line[], maxChars: number): Line[] {
  let chars = 0;
  const end = lines.findIndex(({ text }, i) => {
    chars += text.length;
    return chars > maxChars && i > 0;
  });
  return end < 0 ? [...lines] : lines.slice(0, end);
}

/**
 * Reads the lines that wait: makes notes of them and puts those in the stories
 * they have, in new ones, or in none yet. It is one answer, kept whole or not
 * at all, and only then are the lines let go. Of more than one look can read,
 * it leaves out the texts they took no part in, and what is still too much
 * waits for the next.
 */
async function read(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const waiting = store.lines(agentId, WAITING_CHARS);
  const worth = lengthOf(waiting) > LOOK_CHARS ? takenPartIn(waiting) : waiting;
  const all = store.stories(agentId, REMEMBERED);
  const latest = all.slice(0, LATEST);
  const shown = [
    ...latest,
    ...nearest(
      all.slice(LATEST),
      worth.flatMap(({ own, text }) => (own ? [text] : [])).join(" "),
      [deps.nameOf(agentId), ...deps.namesOf(agentId)],
      OLDER,
    ),
  ].toSorted((a, b) => a.n - b.n);
  const known = shown.map(({ n }) => ({ n, notes: store.notes(n) }));
  const before = store.loose(agentId, LOOSE);
  const say = promptText(deps, agentId);
  const beginning = [
    say("going-over"),
    shown.length
      ? say("kept", {
          stories: shown
            .map(
              ({ title, what, over, to }, i) =>
                `K${i + 1}. ${title} (${over ? "over" : "still going"}, last ${momentOf(to)}): ${what}`,
            )
            .join("\n"),
        })
      : undefined,
    before.length ? say("loose", { notes: noteLines(before, "L") }) : undefined,
  ];
  // Where no answer can be used (a refusal, say) it is asked about the first
  // half alone, so one line loses little.
  for (let most = LOOK_CHARS, times = ASKS; ; times = 1) {
    const lines = oldest(worth, most);
    const blocks = blocksOf(lines);
    const { stays, last } = staysOf(blocks, store.stay(agentId));
    const count = String(blocks.length);
    const inPlace = (note: NewNote) => {
      const [first] = note.blocks;
      const { at, where } = blocks[first];
      const stay = stays[first];
      return { ...note, at, where, ...(stay === undefined ? {} : { stay }) };
    };
    const found = lines.some(({ own }) => own)
      ? await or(
          answer(
            deps,
            paragraphs(
              ...beginning,
              say("day", { count }),
              numbered(blocks),
              say("look", { count }),
            ),
            NOTES_TOKENS,
            (reply) => {
              const notes = notesIn(reply, blocks.length).map(inPlace);
              return { notes, stories: placedIn(reply, known, before, notes) };
            },
            signal,
            times,
          ),
          undefined,
        )
      : // They said nothing: whatever happened, it was other people's.
        { notes: [], stories: [] };
    const chars = lengthOf(lines);
    if (!found && chars > LEAST_CHARS && lines.length > 1) {
      most = chars / 2;
      continue;
    }
    const through =
      lines.length < worth.length ? lines.at(-1)!.sequence : Infinity;
    store.looked(agentId, {
      read: waiting.flatMap(({ sequence }) =>
        sequence <= through ? [sequence] : [],
      ),
      blocks,
      before,
      ...(found ?? { notes: [], stories: [] }),
      ...(last ? { stay: last } : {}),
    });
    // The next is waited for, and longer each time: it may be the model.
    if (!found)
      throw new Unreadable(`${lines.length} lines let go, no usable answer`);
    return;
  }
}

/** Whether a story gets a page, by what the decision model said of it. */
const isStrong = (
  { config }: LookDeps,
  { strength = 0, answers }: Pick<Story, "strength" | "answers">,
): boolean => strength >= config.pageFrom && (answers?.part ?? 0) >= OWN_PART;

/** The time of the note in the middle of these: when it mostly happened. */
const middleOf = (notes: readonly Pick<Note, "at">[]): number =>
  notes.map(({ at }) => at).sort((a, b) => a - b)[notes.length >> 1];

/**
 * The stories one may have come out of: those near it in time that mostly
 * happened before it, and didn't come out of it themselves.
 */
function earlierThan(
  store: StoryStore,
  story: Story,
  notes: readonly Note[],
  all: ReadonlyMap<number, Story>,
): Story[] {
  const middle = middleOf(notes);
  const leadsBack = (n: number | undefined, seen = 0): boolean =>
    n === story.n ||
    (n !== undefined &&
      seen < all.size &&
      leadsBack(all.get(n)?.cameFrom, seen + 1));
  return [...all.values()]
    .filter(({ to }) => to > story.from - 24 * HOUR_MS)
    .filter(({ n }) => !leadsBack(n) && middleOf(store.notes(n)) < middle)
    .slice(0, LATEST);
}

/**
 * Judges every story that got notes, as a whole. One that gets no usable answer
 * is asked about alone, and then stays as it was judged before.
 */
async function judge(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const waiting = store.waiting(agentId, "judge");
  if (!waiting.length) return;
  const all = new Map(
    store.stories(agentId, REMEMBERED).map((story) => [story.n, story]),
  );
  const stories = waiting.map((story) => {
    const notes = store.notes(story.n);
    return { story, notes, earlier: earlierThan(store, story, notes, all) };
  });
  const rubric = await deps.rubric(agentId);
  const answersOn = async (some: typeof stories) => {
    const { batch, version } = questionsAbout(
      some,
      deps.nameOf(agentId),
      rubric,
    );
    const said = await deps.decide(agentId, batch, version, signal);
    return said ? judgedIn(said, some) : [];
  };
  let unjudged = 0;
  for (const some of together(stories)) {
    const judged = await answersOn(some);
    for (const [i, one] of some.entries()) {
      const { story } = one;
      const verdict =
        judged[i] ??
        (some.length > 1 ? (await answersOn([one]))[0] : undefined);
      if (!verdict) {
        unjudged += 1;
        store.next(story.n, isStrong(deps, story) ? "write" : undefined);
        continue;
      }
      const own = store
        .blocks(story.n)
        .reduce((sum, block) => sum + block.own, 0);
      // Never weaker than it was: a dull end takes nothing away.
      const strength = Math.max(
        story.strength ?? 0,
        strengthOf(verdict.answers, own),
      );
      const now = { ...verdict, strength };
      store.judged(story.n, now, isStrong(deps, now) ? "write" : undefined);
    }
  }
  if (unjudged)
    throw new Unreadable(`${unjudged} stories got no usable judgment`);
}

/** Tells what is new of a story. */
async function write(
  deps: LookDeps,
  story: Story,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const { n, agentId, sections } = story;
  const fresh = store.notes(n).filter(({ told }) => !told);
  const others = new Map(
    store.stories(agentId, REMEMBERED).map((other) => [other.n, other]),
  );
  // A moment of two stories is told once: in the one that has a page, else in
  // the first that gets one.
  const tellsIt = (other: number): boolean => {
    const its = others.get(other);
    if (!its || other === n) return false;
    return story.page
      ? its.page !== undefined && other < n
      : its.page !== undefined || (isStrong(deps, its) && other < n);
  };
  const blocksIn = (of: number, notes: readonly Note[]) =>
    store
      .blocks(
        of,
        notes.map((note) => note.n),
      )
      .filter((block) => !store.storiesOf(block.n).some(tellsIt));
  const own = blocksIn(n, fresh);
  if (!own.length) return store.next(n, undefined);
  // Told or about to be: what only a weak one has is told nowhere else.
  const isTold = (other: Story): boolean =>
    other.page !== undefined || isStrong(deps, other);
  // The weak ones it came out of, back to the last that is told.
  const weak: Story[] = [];
  let before = sections.length ? undefined : others.get(story.cameFrom ?? -1);
  while (before && !isTold(before) && weak.length < LED_UP) {
    weak.unshift(before);
    before = others.get(before.cameFrom ?? -1);
  }
  const theirs = weak.flatMap((other) => store.notes(other.n));
  const ledUp = theirs.filter(({ at }) => at < story.from);
  // What happened in the middle of it is told there, as its own.
  const within = theirs.filter(({ at, told }) => at >= story.from && !told);
  const blocks = [
    ...new Map(
      [...own, ...weak.flatMap((other) => blocksIn(other.n, within))].map(
        (block) => [block.n, block],
      ),
    ).values(),
  ].sort((a, b) => a.at - b.at);
  const happened = [...fresh, ...within].sort((a, b) => a.at - b.at);
  const lines = blocks.flatMap(({ text }) => (text ? [{ text }] : []));
  const around = [...others.values()].filter(
    (other) =>
      other.n !== n &&
      isTold(other) &&
      other.from <= story.to + HOUR_MS &&
      other.to >= story.from - HOUR_MS,
  );
  const say = promptText(deps, agentId);
  const more = sections.length > 0;
  const account = sections.map((section) => section.text).join("\n\n");
  const written = await or(
    answer(
      deps,
      paragraphs(
        say("diary", { title: story.title, what: story.what }),
        more ? say("so-far", { account }) : undefined,
        before && isTold(before)
          ? say("came-out-of", { title: before.title })
          : undefined,
        ledUp.length
          ? say("led-up", {
              notes: ledUp.map(({ what }) => `- ${what}`).join("\n"),
            })
          : undefined,
        say(more ? "since" : "in-short", {
          notes: happened.map((note) => `- ${note.what}`).join("\n"),
        }),
        lines.length ? say("lines", { lines: numbered(lines) }) : undefined,
        around.length
          ? say("elsewhere", {
              stories: around.map((other) => `- ${other.title}`).join("\n"),
            })
          : undefined,
        say(more ? "write-on" : "write", {
          paragraphs: String(
            paragraphsFor(blocks.reduce((sum, { own }) => sum + own, 0)),
          ),
        }),
        say("how-to-write"),
        say(more ? "text-only" : "title-first"),
      ),
      WRITE_TOKENS,
      (reply): ReturnType<typeof openedIn> =>
        more ? { text: accountIn(reply, account) } : openedIn(reply),
      signal,
    ),
    undefined,
  );
  // Its notes stay untold, and are told with the next that come.
  if (!written) return store.next(n, undefined);
  // Once told, it is called that for good.
  const { text, title = story.title, what = story.what } = written;
  store.told(
    n,
    { title, what },
    { date: dayOf(middleOf(fresh)), text },
    happened.map((note) => note.n),
  );
}

/**
 * Puts what was told on the story's page, which it gets with the first. The
 * telling is kept before, so one cut off here is put there again, the same.
 */
function putOnPages({ store, keepPage }: LookDeps, agentId: string): void {
  for (const story of store.waiting(agentId, "page")) {
    const { n, title, what, strength, from, to, sections, page } = story;
    const blocks = store.blocks(n);
    const id = keepPage(agentId, {
      n,
      title,
      what,
      strength: strength!,
      date: dayOf(from),
      seen: dayOf(to),
      sections,
      cast: [
        ...new Map(
          blocks.flatMap(({ cast }) => cast).map((one) => [one.id, one]),
        ).values(),
      ],
      places: [...new Set(blocks.flatMap(({ placeId }) => placeId ?? []))],
      said: blocks.map(({ said }) => said),
      ...(page ? { page } : {}),
      ...store.linked(n),
    });
    store.paged(n, id);
  }
}

/** What was said that these notes of stories were made of. */
const saidOf = (store: StoryStore, notes: readonly Unsettled[]): Said[] => {
  const inStory = new Map<number, number[]>();
  for (const { n, story } of notes)
    inStory.set(story, [...(inStory.get(story) ?? []), n]);
  return [...inStory].flatMap(([story, some]) =>
    store.blocks(story, some).map(({ said }) => said),
  );
};

/** Someone in the stories of a day, and the notes that name them, by story. */
interface Met {
  readonly person: ReturnType<
    MemoryService["people"]["namedIn"]
  >[number]["person"];
  readonly inStories: ReadonlyMap<number, readonly string[]>;
  /** What was said that those notes were made of. */
  readonly said: readonly Said[];
}

/**
 * Goes over the days gone by: what their stories, told or not, change between
 * them and the people in them, and what they learn from it.
 */
async function goOverDay(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store, people } = deps;
  const notes = store.unsettled(agentId, todayOf(deps));
  if (!notes.length) return;
  const cast = new Map(
    [...new Set(notes.map(({ story }) => story))].flatMap((story) =>
      store
        .blocks(story)
        .flatMap((block) => block.cast)
        .map((one) => [one.id, one] as const),
    ),
  );
  const stories = new Map(
    store.stories(agentId, REMEMBERED).map((story) => [story.n, story]),
  );
  const met: Met[] = people
    .namedIn(
      agentId,
      notes.map(({ what }) => what),
      [...cast.values()],
    )
    .filter(({ texts }) => texts.length >= PERSON_NOTES)
    .map(({ person, texts }) => {
      const inStories = new Map<number, string[]>();
      for (const i of texts) {
        const { story, what } = notes[i];
        inStories.set(story, [...(inStories.get(story) ?? []), what]);
      }
      const said = saidOf(
        store,
        texts.map((i) => notes[i]),
      );
      return { person, inStories, said };
    });
  const all = notes.map(({ n }) => n);
  // Cut off between the two, only the second is still to do.
  if (notes.some(({ metPeople }) => !metPeople)) {
    await goOverPeople(deps, agentId, met, stories, signal);
    store.settled(all, "people");
  }
  await learn(deps, agentId, { notes, cast, met }, stories, signal);
}

/** What a day changes on the pages of the people in it. */
async function goOverPeople(
  deps: LookDeps,
  agentId: string,
  met: readonly Met[],
  stories: ReadonlyMap<number, Story>,
  signal?: AbortSignal,
): Promise<void> {
  const { people } = deps;
  const say = promptText(deps, agentId);
  for (let from = 0; from < met.length; from += PEOPLE) {
    const some = met
      .slice(from, from + PEOPLE)
      .map((one) => ({ ...one, page: people.view(agentId, one.person) }));
    const changes = await or(
      answer(
        deps,
        paragraphs(
          say("people"),
          ...some.flatMap(({ person: { name }, inStories, page }, i) => [
            page
              ? say("person", {
                  number: `P${i + 1}`,
                  name,
                  relation: page.relation || "-",
                  lead: page.lead || "-",
                  lately: page.lately || "-",
                  open:
                    page.openThreads.map((one) => `- ${one}`).join("\n") || "-",
                  think: page.theyThinkOfMe || "-",
                })
              : say("someone-new", { number: `P${i + 1}`, name }),
            say("between", {
              name,
              stories: [...inStories]
                .map(
                  ([story, whats]) =>
                    `${stories.get(story)?.title ?? ""}\n${whats
                      .slice(0, STORY_LINES)
                      .map((what) => `- ${what}`)
                      .join("\n")}`,
                )
                .join("\n\n"),
            }),
          ]),
          say("people-questions"),
          say("person-voice"),
        ),
        PEOPLE_TOKENS,
        (reply) =>
          peopleIn(
            reply,
            some.map(({ page }) => !page?.lead),
          ),
        signal,
      ),
      [],
    );
    for (const [i, { person, said }] of some.entries())
      if (changes[i]) people.keep(agentId, person, changes[i], said);
  }
}

/**
 * What a day taught them: its stories, those they came out of and older ones
 * like them, held against what they learned before. A lesson goes on the page
 * of whom or what it is about, linked to the stories that taught it.
 */
async function learn(
  deps: LookDeps,
  agentId: string,
  {
    notes,
    cast,
    met,
  }: {
    readonly notes: readonly Unsettled[];
    readonly cast: ReadonlyMap<string, Speaker>;
    readonly met: readonly Met[];
  },
  stories: ReadonlyMap<number, Story>,
  signal?: AbortSignal,
): Promise<void> {
  const { store, learning, states } = deps;
  const say = promptText(deps, agentId);
  const today = [...new Set(notes.map(({ story }) => story))].flatMap(
    (n) => stories.get(n) ?? [],
  );
  const over = () =>
    store.settled(
      notes.map(({ n }) => n),
      "day",
    );
  if (!today.length) return over();
  const lived = new Set(today.map(({ n }) => n));
  const before = [...stories.values()].filter(({ n }) => !lived.has(n));
  const causes = new Set(today.map(({ cameFrom }) => cameFrom));
  const earlier = [
    ...new Set([
      ...before.filter(({ n }) => causes.has(n)),
      ...nearest(
        before,
        today.map(({ title, what }) => `${title} ${what}`).join(" "),
        [deps.nameOf(agentId), ...deps.namesOf(agentId)],
        OLDER,
      ),
    ]),
  ];
  const called = new Map<string, Story>([
    ...today.map((story, i) => [`S${i + 1}`, story] as const),
    ...earlier.map((story, i) => [`E${i + 1}`, story] as const),
  ]);
  const known = learning.lessons(agentId).slice(0, LESSONS_SHOWN);
  const standing = await states?.text(agentId, met.flatMap(idsOf));
  const learned = await or(
    answer(
      deps,
      paragraphs(
        say("day-over", {
          stories: today
            .map(({ n, title, what }, i) =>
              [
                `S${i + 1}. ${title}: ${what}`,
                ...notes
                  .filter(({ story }) => story === n)
                  .slice(-STORY_LINES)
                  .map((note) => `- ${note.what}`),
              ].join("\n"),
            )
            .join("\n\n"),
        }),
        earlier.length
          ? say("from-before", {
              stories: earlier
                .map(({ title, what }, i) => `E${i + 1}. ${title}: ${what}`)
                .join("\n"),
            })
          : undefined,
        known.length
          ? say("learned-before", {
              lessons: known
                .map(
                  ({ about, text }, i) => `L${i + 1}. (about ${about}) ${text}`,
                )
                .join("\n"),
            })
          : undefined,
        say("learn"),
        standing ? say("states", { states: standing }) : undefined,
        say("own-voice"),
      ),
      LEARN_TOKENS,
      learnedIn,
      signal,
    ),
    undefined,
  );
  if (!learned) return over();
  const { lessons, lately, states: moved } = learned;
  learning.learn(agentId, {
    date: dayOf(Math.max(...notes.map(({ at }) => at))),
    lately,
    cast: [...cast.values()],
    lessons: lessons.flatMap(({ about, text, stories: named, instead }) => {
      const from = named.flatMap((name) => called.get(name) ?? []);
      // One that nothing of theirs taught is made up.
      if (!from.length) return [];
      return {
        about,
        text,
        from: from.flatMap(({ page }) => page ?? []),
        said: saidOf(
          store,
          notes.filter(({ story }) => from.some(({ n }) => n === story)),
        ),
        ...(instead !== undefined && known[instead]
          ? { instead: known[instead] }
          : {}),
      };
    }),
  });
  // Before the states move, which would move twice if it were asked again.
  over();
  if (standing && moved)
    await states?.apply(agentId, met.flatMap(idsOf), {
      own: moved.own,
      // Shown as "Mara Vell `mara`": either names them, or both.
      toward: Object.fromEntries(
        Object.entries(moved.toward).flatMap(([who, values]) =>
          met
            .filter(
              ({ person }) =>
                who === person.name ||
                idsOf({ person }).some(
                  (id) => who === id || who.includes(`\`${id}\``),
                ),
            )
            .flatMap((one) => idsOf(one).map((id) => [id, values])),
        ),
      ),
    });
}

/** Every id someone may go by where states are kept. */
const idsOf = ({ person: { id, personId } }: Pick<Met, "person">): string[] => [
  ...new Set([personId ?? id, id, `user:${id}`]),
];

/**
 * One look back (memory.md §7.8), from wherever the last one was cut off: the
 * lines read into stories, and those judged again as a whole. Then strong ones
 * that have paused are told on their pages. Each step is kept before the next
 * begins, and what is to do next is only ever read from the store, so a restart
 * goes on from the last answer.
 */
export async function lookBack(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  putOnPages(deps, agentId);
  await judge(deps, agentId, signal);
  const fresh = store.fresh().get(agentId);
  // Before a story is told, what waits is read too: it may go on in it.
  const paused = store.toWrite(agentId, pauseOf(deps)).length > 0;
  if (fresh && (paused || isEnough(deps, fresh))) {
    await read(deps, agentId, signal);
    await judge(deps, agentId, signal);
  }
  for (const story of store.toWrite(agentId, pauseOf(deps))) {
    await write(deps, story, signal);
    putOnPages(deps, agentId);
  }
  if (hasReadTheDay(deps, agentId)) await goOverDay(deps, agentId, signal);
  store.letGo(agentId, deps.now() - KEEP_WORDS_MS);
}
