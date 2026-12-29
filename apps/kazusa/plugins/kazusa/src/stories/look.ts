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
import type { MemoryService } from "../memory/register.ts";
import type { SkillText } from "../skill-text.ts";
import type { StoriesConfig } from "./config.ts";
import { judgedIn, questionsAbout, together } from "./judgment.ts";
import type { Fresh, Section, Story, StoryStore } from "./story-database.ts";
import {
  accountIn,
  blocksOf,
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
  turnsOf,
} from "./stories.ts";

/**
 * Looking back (memory.md §7.8): lines are set aside as they are said, and once
 * enough of them wait, a cheap model makes short notes of them and says which
 * stories the notes belong to, those they have or new ones. The decision model
 * then judges every story that got notes again as a whole, all in one call, so
 * one that began dull can become strong, and a strong one is told on a page of
 * their wiki. What the stories change between them and others goes on those
 * people's pages.
 */
export interface LookDeps {
  readonly store: StoryStore;
  readonly messages: Pick<
    MessageStore,
    "since" | "lastSequence" | "chunkHolding"
  >;
  readonly config: Pick<
    StoriesConfig,
    "lookAfterChars" | "lookAfterHours" | "pageFrom"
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
/** The most one look reads. */
const LOOK_CHARS = 24_000;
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
/** Times one thing is asked before it is let be. */
const ASKS = 3;
const NOTES_TOKENS = 2_800;
const PLACE_TOKENS = 2_400;
const WRITE_TOKENS = 2_800;
const PEOPLE_TOKENS = 3_600;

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
): boolean =>
  chars >= config.lookAfterChars ||
  since <= now() - config.lookAfterHours * HOUR_MS;

/** Who has something to look back on. */
export function due(deps: LookDeps): string[] {
  const { store } = deps;
  const kept = deps.characters();
  const ready = [...store.fresh()]
    .filter(([, fresh]) => isEnough(deps, fresh))
    .map(([agentId]) => agentId);
  // Whoever was cut off in the middle goes on first.
  return [...new Set([...store.unfinished(), ...ready])].filter((id) =>
    kept.has(id),
  );
}

/** No usable answer, asked `ASKS` times: as against a model out of reach. */
class Unreadable extends Error {}

/** Asks until the reply can be read. */
async function answer<T>(
  { ask }: LookDeps,
  prompt: string,
  maxTokens: number,
  read: (reply: string) => T,
  signal?: AbortSignal,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < ASKS; i += 1) {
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

/** Notes of their oldest lines, which are then let go. */
async function takeNotes(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const lines = store.lines(agentId, LOOK_CHARS);
  const read = lines.map(({ sequence }) => sequence);
  const blocks = blocksOf(lines);
  const { stays, last } = staysOf(blocks, store.stay(agentId));
  const say = promptText(deps, agentId);
  /**
   * Notes of the blocks from `from` to `to`. Where no answer can be used (a
   * refusal, say) each half is asked about alone, so one line loses little.
   */
  const notesOf = async (from: number, to: number): Promise<NewNote[]> => {
    const some = blocks.slice(from, to);
    const notes = await or(
      answer(
        deps,
        paragraphs(say("day"), numbered(some), say("notes")),
        NOTES_TOKENS,
        (reply) => notesIn(reply, some.length),
        signal,
      ),
      undefined,
    );
    if (notes)
      return notes.map(({ blocks, what }) => ({
        blocks: blocks.map((i) => i + from),
        what,
      }));
    if (some.length < 2) return [];
    const middle = from + Math.ceil(some.length / 2);
    return [...(await notesOf(from, middle)), ...(await notesOf(middle, to))];
  };
  // They said nothing: whatever happened, it was other people's.
  const notes = lines.some(({ own }) => own)
    ? await notesOf(0, blocks.length)
    : [];
  store.noted(agentId, {
    read,
    blocks,
    notes: notes.map((note) => {
      const [first] = note.blocks;
      const { at, where } = blocks[first];
      const stay = stays[first];
      return { ...note, at, where, ...(stay === undefined ? {} : { stay }) };
    }),
    ...(last ? { stay: last } : {}),
  });
}

/** Puts new notes in the stories they have, in new ones, or in none yet. */
async function place(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const fresh = store.unplaced(agentId);
  const say = promptText(deps, agentId);
  const before = store.loose(agentId, LOOSE);
  const all = store.stories(agentId, REMEMBERED);
  const latest = all.slice(0, LATEST);
  const shown = [
    ...latest,
    ...nearest(
      all.slice(LATEST),
      fresh.map(({ what }) => what).join(" "),
      [deps.nameOf(agentId), ...deps.namesOf(agentId)],
      OLDER,
    ),
  ].toSorted((a, b) => a.n - b.n);
  const stories = await or(
    answer(
      deps,
      paragraphs(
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
        before.length ? say("loose", { notes: noteLines(before) }) : undefined,
        say("new", { notes: noteLines(fresh, before.length + 1) }),
        say("place"),
      ),
      PLACE_TOKENS,
      (reply) =>
        placedIn(
          reply,
          shown.map(({ n }) => ({ n, notes: store.notes(n) })),
          [...before, ...fresh],
        ),
      signal,
    ),
    [],
  );
  store.placed(agentId, stories);
}

/** What notes come to, without asking: how it began, and how it came out. */
const inShort = (notes: readonly Note[]): string =>
  [...new Set([notes[0].what, notes[notes.length - 1].what])].join(" ");

/**
 * Judges every story that got notes, as a whole. One in which they set out for
 * something else is made two, which are then judged too.
 */
async function judge(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store, config } = deps;
  const stories = store.waiting(agentId, "judge").map((story) => {
    const notes = store.notes(story.n);
    // What its page tells stays there.
    const told = notes.findLastIndex((note) => note.told) + 1;
    const turns = store.wasCut(story.n) ? [] : turnsOf(notes, told);
    return { story, notes, turns };
  });
  const rubric = await deps.rubric(agentId);
  for (const some of together(stories)) {
    const { batch, version } = questionsAbout(
      some,
      deps.nameOf(agentId),
      rubric,
    );
    const said = await deps.decide(agentId, batch, version, signal);
    const judged = said ? judgedIn(said, some) : [];
    for (const [i, { story, notes }] of some.entries()) {
      if (!judged[i]) {
        store.next(story.n, undefined);
        continue;
      }
      const { answers, turn } = judged[i];
      const own = store
        .blocks(story.n)
        .reduce((sum, block) => sum + block.own, 0);
      // Never weaker than it was: a dull end takes nothing away.
      const strength = Math.max(story.strength ?? 0, strengthOf(answers, own));
      const strong = strength >= config.pageFrom && answers.part >= OWN_PART;
      if (strong && turn !== undefined) {
        const second = notes.slice(turn);
        store.cut(story.n, {
          from: second[0].n,
          what: inShort(notes.slice(0, turn)),
          second: { title: second[0].what, what: inShort(second) },
        });
      } else
        store.judged(
          story.n,
          { answers, strength },
          strong ? "write" : undefined,
        );
    }
  }
}

/** Tells what is new of a story on its page, which it gets with the first. */
async function write(
  deps: LookDeps,
  story: Story,
  signal?: AbortSignal,
): Promise<void> {
  const { store, config } = deps;
  const { n, agentId, sections } = story;
  const fresh = store.notes(n).filter(({ told }) => !told);
  const others = new Map(
    store.stories(agentId, REMEMBERED).map((other) => [other.n, other]),
  );
  // A moment of two stories is told once: in the one that has a page, else in
  // the first that gets one.
  const tellsIt = (other: number): boolean => {
    const { page, strength = 0 } = others.get(other) ?? {};
    if (other === n) return false;
    return story.page
      ? page !== undefined && other < n
      : page !== undefined || (strength >= config.pageFrom && other < n);
  };
  const blocks = store
    .blocks(
      n,
      fresh.map((note) => note.n),
    )
    .filter((block) => !store.storiesOf(block.n).some(tellsIt));
  if (!blocks.length) return store.next(n, undefined);
  const lines = blocks.flatMap(({ text }) => (text ? [{ text }] : []));
  const around = [...others.values()].filter(
    (other) =>
      other.n !== n &&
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
        say(more ? "since" : "in-short", {
          notes: fresh.map((note) => `- ${note.what}`).join("\n"),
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
  const section: Section = { date: dayOf(fresh[0].at), text };
  const all = store.blocks(n);
  const page = deps.keepPage(agentId, {
    n,
    title,
    what,
    strength: story.strength!,
    date: dayOf(story.from),
    seen: dayOf(story.to),
    sections: [...sections, section],
    cast: [
      ...new Map(
        all.flatMap(({ cast }) => cast).map((one) => [one.id, one]),
      ).values(),
    ],
    places: [...new Set(all.flatMap(({ placeId }) => placeId ?? []))],
    ...(story.page ? { page: story.page } : {}),
    ...store.linked(n),
  });
  store.told(
    n,
    { page, title, what },
    section,
    fresh.map((note) => note.n),
  );
}

/**
 * What the stories of days gone by, told or not, change between them and the
 * people in them.
 */
async function goOverPeople(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store, people } = deps;
  const today = Date.parse(`${dayOf(deps.now())}T00:00:00Z`);
  const notes = store.unsettled(agentId, today);
  if (!notes.length) return;
  const cast = new Map(
    [...new Set(notes.map(({ story }) => story))].flatMap((story) =>
      store
        .blocks(story)
        .flatMap((block) => block.cast)
        .map((one) => [one.id, one] as const),
    ),
  );
  const titles = new Map(
    store.stories(agentId, REMEMBERED).map(({ n, title }) => [n, title]),
  );
  const say = promptText(deps, agentId);
  const met = people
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
      return { person, inStories, page: people.view(agentId, person) };
    });
  for (let from = 0; from < met.length; from += PEOPLE) {
    const some = met.slice(from, from + PEOPLE);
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
                    `${titles.get(story) ?? ""}\n${whats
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
    for (const [i, { person }] of some.entries())
      if (changes[i]) people.keep(agentId, person, changes[i]);
  }
  store.settled(notes.map(({ n }) => n));
}

/**
 * One look back (memory.md §7.8), from wherever the last one was cut off: notes
 * of the lines, the notes into stories, and the stories they touched judged
 * again as a whole, cut where one is two, and told on their pages if they are
 * strong enough. Each step is kept before the next begins.
 */
export async function lookBack(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store } = deps;
  const finish = async (): Promise<void> => {
    if (store.unplaced(agentId).length) await place(deps, agentId, signal);
    // Again for the two that one was cut into.
    while (store.waiting(agentId, "judge").length)
      await judge(deps, agentId, signal);
    for (const story of store.waiting(agentId, "write"))
      await write(deps, story, signal);
  };
  await finish();
  const fresh = store.fresh().get(agentId);
  if (fresh && isEnough(deps, fresh)) {
    await takeNotes(deps, agentId, signal);
    await finish();
  }
  await goOverPeople(deps, agentId, signal);
  store.letGo(agentId, deps.now() - KEEP_WORDS_MS);
}
