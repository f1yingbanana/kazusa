import { namesThem } from "../context-engine/decision-context.ts";
import { formatClock } from "../context-engine/format.ts";
import { heardAs } from "../messaging/conversations.ts";
import type { MessageStore } from "../messaging/message-database.ts";
import { mediumOf } from "../messaging/chunks.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import type { MemoryService } from "../memory/register.ts";
import type { SkillText } from "../skill-text.ts";
import type { StoriesConfig } from "./config.ts";
import type {
  NewStory,
  Reference,
  Story,
  StoryStore,
  Unrated,
} from "./story-database.ts";
import {
  answersIn,
  blocksOf,
  highest,
  type Line,
  numbered,
  OWN_PART,
  onTopic,
  paragraphsFor,
  SAME_LINES,
  sameStory,
  storiesIn,
  strengthOf,
  type Told,
  type ToldStory,
} from "./stories.ts";

/**
 * Looking back (memory.md §7.8): lines are set aside as they are said, and once
 * enough of them wait, a cheap model says which stories are in them. One that
 * is over is kept and asked about; the lines of one still going wait for the
 * next look, so it is told once, whole. What happens in it later is a part of
 * it, and another story that grew out of it is linked to it. One strong enough
 * becomes a page of their wiki, and comes to mind as the rest of it does.
 */
export interface LookDeps {
  readonly store: StoryStore;
  readonly messages: Pick<
    MessageStore,
    "since" | "lastSequence" | "chunkHolding"
  >;
  readonly config: Pick<
    StoriesConfig,
    "lookAfterChars" | "lookAfterHours" | "patience" | "pageFrom"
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
  /** Writes a story as a page of their wiki, and returns its id. */
  readonly keepPage: MemoryService["keepStory"];
  /** Sim time. */
  readonly now: () => number;
}

/** Messages read at a time, so no pass holds the main thread for long. */
const BATCH = 200;
/** What was said this recently (sim) may not have been read yet. */
const SETTLE_MS = 10 * 60_000;
/** Further behind than this (sim), the last pass was not a moment ago. */
const STALE_MS = 48 * 3_600_000;
/** A line's words at most: enough to follow, and nobody fills a look alone. */
const LINE_CHARS = 150;
const NAME_CHARS = 40;
/** A chat this big is a public square, not a talk they are part of. */
const CROWD = 20;
/** The most one look reads, waiting lines included. */
const LOOK_CHARS = 48_000;
/** Fewer lines of their own than this, and it was not their story. */
const OWN_LINES = 3;
/** Fewer new ones than this in a story mostly told already add nothing to it. */
const MORE_LINES = 5;
/** Kept stories a look is reminded of, which it can go on with. */
const REMINDERS = 12;
/** Kept parts of stories that what it tells is checked against. */
const RECENT = 50;
const LOOK_TOKENS = 4_000;
const QUESTION_TOKENS = 2_500;
const HOUR_MS = 3_600_000;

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
      looks: 0,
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

/** Who has enough new to look back on, or has waited long enough. */
export function due({ store, config, characters, now }: LookDeps): string[] {
  const kept = characters();
  const oldest = now() - config.lookAfterHours * HOUR_MS;
  return [...store.fresh()]
    .filter(
      ([agentId, { chars, since }]) =>
        kept.has(agentId) &&
        (chars >= config.lookAfterChars || since <= oldest),
    )
    .map(([agentId]) => agentId);
}

/** Sim times of the first and last of these. */
function spanOf(lines: readonly Line[]): { from: number; to: number } {
  const times = lines.map(({ at }) => at);
  return { from: Math.min(...times), to: Math.max(...times) };
}

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Kept stories (`rows`, newest first) as wholes, the latest to move first. */
function wholesOf(rows: readonly Story[]): (Told & {
  readonly n: number;
  readonly ended: string;
})[] {
  const wholes = new Map<number, Told & { n: number; ended: string }>();
  for (const row of rows) {
    const n = row.partOf ?? row.n;
    const later = wholes.get(n);
    wholes.set(n, {
      n,
      about: row.about,
      from: row.from,
      to: Math.max(row.to, later?.to ?? 0),
      ended: later?.ended ?? row.ended,
    });
  }
  return [...wholes.values()].toSorted((a, b) => b.to - a.to);
}

/** The kept story most of these lines were told in, if most were told. */
function toldIn(lines: readonly Line[]): number | undefined {
  const times = new Map<number, number>();
  for (const { told } of lines)
    if (told !== undefined) times.set(told, (times.get(told) ?? 0) + 1);
  const all = [...times.values()].reduce((sum, count) => sum + count, 0);
  if (!all || all < SAME_LINES * lines.length) return undefined;
  return [...times].toSorted(([, a], [, b]) => b - a)[0][0];
}

/** One look back over what someone has set aside. */
export async function lookBack(
  deps: LookDeps,
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const { store, config, text } = deps;
  const lines = store.lines(agentId, LOOK_CHARS);
  const at = deps.now();
  const read = lines.map(({ sequence }) => sequence);
  // They said nothing: whatever happened, it was other people's.
  if (!lines.some(({ own }) => own)) {
    store.lookedBack(agentId, { at, stories: [], read, waiting: new Set() });
    return;
  }
  const context = { agentId };
  const me = deps.nameOf(agentId);
  const blocks = blocksOf(lines);
  const rows = store.stories(agentId, RECENT);
  const wholes = wholesOf(rows);
  const known = wholes.slice(0, REMINDERS).toReversed();
  const reply = await deps.ask(
    [
      text("story-memory#look", { me }, context),
      numbered(blocks),
      ...(known.length
        ? [
            text(
              "story-memory#kept",
              {
                stories: known
                  .map(
                    ({ about, ended, to }, i) =>
                      `K${i + 1} (${formatClock(to, at)}): ${about} -> ${ended}`,
                  )
                  .join("\n"),
              },
              context,
            ),
          ]
        : []),
      text("story-memory#stories", {}, context),
    ].join("\n\n"),
    LOOK_TOKENS,
    signal,
  );
  const waiting = new Set<number>();
  let told: ToldStory[];
  try {
    told = storiesIn(reply, blocks);
  } catch (error) {
    // No answer to these lines (a refusal, say): they wait like a story still
    // going, and are let go in the end, so nothing is asked about forever.
    for (const { sequence, looks } of lines)
      if (looks + 1 < config.patience) waiting.add(sequence);
    store.lookedBack(agentId, { at, stories: [], read, waiting });
    throw error;
  }
  const earlier = rows.map((row) => ({ ...row, first: row.partOf ?? row.n }));
  /** The stories the answer can speak of, by id. */
  const called = new Map<string, Reference>(
    known.map(({ n }, i) => [`K${i + 1}`, { kept: n }]),
  );
  const stories: NewStory[] = [];
  /** What each part of a story was about, as far as told. */
  const aboutsOf = (of: Reference): string[] =>
    "kept" in of
      ? earlier.flatMap(({ first, about }) => (first === of.kept ? about : []))
      : [stories[of.told].about];
  for (const story of told) {
    const all = story.blocks
      .flatMap((i) => blocks[i].lines)
      .toSorted((a, b) => a.sequence - b.sequence);
    if (!story.over && all.every(({ looks }) => looks + 1 < config.patience)) {
      for (const { sequence } of all) waiting.add(sequence);
      continue;
    }
    const names = [
      me,
      ...deps.namesOf(agentId),
      ...all.flatMap(({ sender, senderName }) => [
        senderName,
        ...deps.namesOf(sender),
      ]),
    ];
    const again = toldIn(all.filter(({ own }) => own));
    const kept =
      again ??
      sameStory({ about: story.about, ...spanOf(all) }, earlier, names)?.first;
    const said = called.get(story.partOf ?? "");
    const goesOn =
      said && onTopic(story.about, aboutsOf(said), names)
        ? said
        : kept === undefined
          ? undefined
          : { kept };
    // Of a story they keep, only what wasn't told yet is new.
    const untold = all.filter(({ told }) => told === undefined);
    const isNew =
      untold.filter(({ own }) => own).length >=
      (again === undefined ? OWN_LINES : MORE_LINES);
    const lines = goesOn ? untold : all;
    const ownLines = lines.filter(({ own }) => own).length;
    const reference = goesOn ?? (isNew ? { told: stories.length } : undefined);
    const cameFrom = goesOn
      ? undefined
      : (called.get(story.cameFrom ?? "") ?? said);
    if (reference) for (const id of story.ids) called.set(id, reference);
    if (!reference || !isNew) continue;
    const cast = new Map(
      lines
        .filter(({ own }) => !own)
        .map(({ sender, senderName }) => [sender, senderName]),
    );
    stories.push({
      agentId,
      ...spanOf(lines),
      keptAt: at,
      about: story.about,
      ended: story.ended,
      over: story.over,
      telling: story.telling,
      ownLines,
      excerpt: numbered(blocksOf(lines, Infinity)),
      sequences: lines.map(({ sequence }) => sequence),
      cast: [...cast].map(([id, name]) => ({ id, name })),
      places: [...new Set(lines.flatMap(({ placeId }) => placeId ?? []))],
      ...(goesOn ? { partOf: goesOn } : {}),
      ...(cameFrom ? { cameFrom } : {}),
    });
  }
  store.lookedBack(agentId, { at, stories, read, waiting });
}

/**
 * Asks the plain questions about one kept story and has it told in full, now
 * that it stands alone with all its lines, and adds the answers up with those
 * about its earlier parts: a strong one becomes a page, or goes onto the page
 * it has. A story nobody would answer about is kept without a strength.
 */
export async function rate(
  { store, config, text, nameOf, ask, keepPage }: LookDeps,
  { story, excerpt }: Unrated,
  signal?: AbortSignal,
): Promise<void> {
  const context = { agentId: story.agentId };
  const me = nameOf(story.agentId);
  const { about } = story;
  const { parts, from, to } = store.whole(story.n);
  const before = parts
    .slice(0, -1)
    .map((part) => `- ${part.telling}`)
    .join("\n");
  const reply = await ask(
    [
      text("story-memory#story", { me, about }, context),
      ...(before ? [text("story-memory#before", { before }, context)] : []),
      excerpt,
      text("story-memory#questions", { me }, context),
      text(
        "story-memory#account",
        { me, paragraphs: String(paragraphsFor(story.ownLines)) },
        context,
      ),
    ].join("\n\n"),
    QUESTION_TOKENS,
    signal,
  );
  try {
    const { answers, told } = answersIn(reply);
    const rated = {
      title: told.title || about,
      telling: told.telling,
      account: told.account,
    };
    const all = highest([
      answers,
      ...parts.flatMap((part) => part.answers ?? []),
    ]);
    const strength = strengthOf(
      all,
      parts.reduce((sum, { ownLines }) => sum + ownLines, 0),
    );
    const written = parts.find((part) => part.page)?.page;
    const page =
      !written && (strength < config.pageFrom || all.part < OWN_PART)
        ? undefined
        : keepPage(story.agentId, {
            n: parts[0].n,
            strength,
            parts: parts.map(({ page: told, from: began, ...part }) => ({
              ...part,
              ...(part.n === story.n ? rated : {}),
              date: dayOf(began),
              told: told !== undefined,
            })),
            ...(written ? { page: written } : {}),
            ...(from ? { from } : {}),
            to,
          });
    store.rate(story.n, { answers, ...rated, strength, page });
  } catch (error) {
    // Counted, so that nothing is asked about forever.
    store.unanswered(story.n);
    throw error;
  }
}
