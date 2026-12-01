import { DEPTHS } from "./knowledge.ts";
import type { Entity, Signal } from "./retrieve.ts";
import { plainLinks, type Note, type Page } from "./page.ts";

export interface RenderOptions {
  /** Whole entities are kept or dropped, never cut. */
  readonly maxTokens: number;
  readonly estimate: (text: string) => number;
  /** A person's name by id, for note sources. */
  readonly nameOf: (id: string) => string | undefined;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const flatten = (text: string): string => text.replace(/\s+/g, " ").trim();

const shortDate = (date: string): string => {
  const [, month, day] = date.split("-");
  return `${MONTHS[Number(month) - 1]} ${Number(day)}`;
};

const label = (entity: Entity): string => {
  const page = (entity.personal ?? entity.world)!;
  const name = entity.world?.name ?? page.name;
  const id = page.personId ?? entity.world?.personId ?? entity.id;
  return `${name} \`${id}\``;
};

function noteLine(note: Note, nameOf: RenderOptions["nameOf"]): string {
  const told = note.source.match(/^told by (.+)$/)?.[1];
  const overheard = note.source.match(/^overheard (.+)$/)?.[1];
  const how = told
    ? `${nameOf(told) ?? told} told you`
    : overheard
      ? `you overheard ${nameOf(overheard) ?? overheard}`
      : ({
          "seen it": "you saw",
          "read it": "you read",
          "my guess": "your guess",
          "always known": "you've long known",
        }[note.source] ?? note.source);
  const hedge = note.certainty === "sure" ? "" : ` (${note.certainty})`;
  return `  · ${shortDate(note.date)}, ${how}: ${note.text}${hedge}`;
}

/**
 * What they know of one thing, as deep as `depth` lets them; with `shown`, only
 * the parts whose text is in it (`entityParts`, `inFocus`), in the same words.
 */
export function renderEntity(
  entity: Entity,
  nameOf: RenderOptions["nameOf"],
  shown?: ReadonlySet<string>,
): string {
  const keep = (text: string): boolean => !shown || shown.has(text);
  // A link reads as what it links to.
  const flat = (text: string): string =>
    flatten(plainLinks(text, (id) => nameOf(id) ?? id));
  const own: Page | undefined = entity.personal;
  const canon = entity.world;
  const relation = own?.relation ? ` (${own.relation})` : "";
  const familiar =
    DEPTHS.indexOf(entity.knowledge.depth) >= DEPTHS.indexOf("familiar");
  // The world's page as deep as they know it, then their own page on top.
  const summary = canon && keep(flat(canon.summary)) ? flat(canon.summary) : "";
  const lead =
    canon && familiar && keep(flat(canon.lead)) ? flat(canon.lead) : "";
  const world =
    lead && lead.includes(summary)
      ? lead
      : [summary, lead].filter(Boolean).join(" ");
  const ownView = own ? flat(own.lead || own.summary) : "";
  const mine = keep(ownView) ? ownView : "";
  const view = world || mine;
  // Known only through a group: who they are, not them.
  const through = entity.knowledge.through
    ? (nameOf(entity.knowledge.through) ?? entity.knowledge.through)
    : undefined;
  const thing = canon?.kind === "person" ? "them" : "it";
  const hedge = own
    ? ""
    : entity.knowledge.depth === "heard of"
      ? ` (you've only heard of ${thing}${through ? `, through ${through}` : ""})`
      : through
        ? ` (through ${through})`
        : "";
  const lines = [
    `${label(entity)}${relation}:${view ? ` ${view}` : ""}${hedge}`,
  ];
  if (entity.groups?.length && (!shown || summary))
    lines[0] += ` In: ${entity.groups.map((id) => nameOf(id) ?? id).join(", ")}.`;
  if (world && mine && mine !== world) lines[0] += ` Your view: ${mine}`;
  if (own?.theyThinkOfMe && keep(flat(own.theyThinkOfMe)))
    lines[0] += ` You guess they think: ${flat(own.theyThinkOfMe)}`;
  const threads = (own?.openThreads ?? []).map(flat).filter(keep);
  if (threads.length) lines[0] += ` Unfinished: ${threads.join("; ")}`;
  if (own) {
    const notes = [...own.notes].sort((a, b) => b.date.localeCompare(a.date));
    for (const note of notes)
      if (keep(flat(note.text)))
        lines.push(noteLine({ ...note, text: flat(note.text) }, nameOf));
  }
  for (const line of entity.history)
    if (keep(flat(line.text)))
      lines.push(
        `  · ${shortDate(line.date)}${line.news ? ", the news" : ""}: ${flat(line.text)}`,
      );
  if (entity.knowledge.depth === "intimate" && canon) {
    for (const section of canon.sections.filter(
      (section) => !section.knownBy.length,
    ))
      if (keep(`${section.title}: ${flat(section.text)}`))
        lines.push(`${section.title}: ${flat(section.text)}`);
    for (const note of canon.notes)
      if (keep(flat(note.text)))
        lines.push(noteLine({ ...note, text: flat(note.text) }, nameOf));
    const open = canon.openThreads.map(flat).filter(keep);
    if (open.length) lines.push(open.join("; "));
  }
  if (own) {
    for (const section of own.sections)
      if (keep(`${section.title}: ${flat(section.text)}`))
        lines.push(`${section.title}: ${flat(section.text)}`);
  }
  return lines.join("\n");
}

/** What one part of an entity says (chat-context-migration.md §6). */
export type PartKind =
  | "name"
  | "summary"
  | "lead"
  | "view"
  | "guess"
  | "thread"
  | "note"
  | "history"
  | "section";

/**
 * One part of what they know of an entity, as `renderEntity` words it: each
 * text appears in the whole entity verbatim, so whether a part was shown is
 * whether its text is in what was rendered, whichever renderer made it.
 * `passage` is the wiki passage it comes from (`chunksOf`), for what a cue
 * reached.
 */
export interface EntityPart {
  readonly kind: PartKind;
  readonly text: string;
  readonly passage?: string;
  /** A note's or history line's date. */
  readonly date?: string;
}

/** An entity's parts, in `renderEntity`'s order. */
export function entityParts(
  entity: Entity,
  nameOf: RenderOptions["nameOf"],
): EntityPart[] {
  const flat = (text: string): string =>
    flatten(plainLinks(text, (id) => nameOf(id) ?? id));
  const own: Page | undefined = entity.personal;
  const canon = entity.world;
  const familiar =
    DEPTHS.indexOf(entity.knowledge.depth) >= DEPTHS.indexOf("familiar");
  const parts: EntityPart[] = [
    {
      kind: "name",
      text: `${label(entity)}${own?.relation ? ` (${own.relation})` : ""}`,
    },
  ];
  const summary = canon ? flat(canon.summary) : "";
  const lead = canon && familiar ? flat(canon.lead) : "";
  const mine = own ? flat(own.lead || own.summary) : "";
  if (summary)
    parts.push({ kind: "summary", text: summary, passage: canon!.summary });
  if (lead && lead !== summary)
    parts.push({ kind: "lead", text: lead, passage: canon!.lead });
  if (mine && mine !== summary && mine !== lead)
    parts.push({
      kind: "view",
      text: mine,
      passage: own!.lead || own!.summary,
    });
  if (own?.theyThinkOfMe)
    parts.push({
      kind: "guess",
      text: flat(own.theyThinkOfMe),
      passage: own.theyThinkOfMe,
    });
  for (const thread of own?.openThreads ?? [])
    parts.push({ kind: "thread", text: flat(thread), passage: thread });
  for (const note of own?.notes ?? [])
    parts.push({
      kind: "note",
      text: flat(note.text),
      passage: note.text,
      date: note.date,
    });
  for (const line of entity.history)
    parts.push({
      kind: "history",
      text: flat(line.text),
      passage: line.text,
      date: line.date,
    });
  if (entity.knowledge.depth === "intimate" && canon) {
    for (const section of canon.sections.filter(
      (section) => !section.knownBy.length,
    ))
      parts.push({
        kind: "section",
        text: `${section.title}: ${flat(section.text)}`,
      });
    for (const note of canon.notes)
      parts.push({
        kind: "note",
        text: flat(note.text),
        passage: note.text,
        date: note.date,
      });
    for (const thread of canon.openThreads)
      parts.push({ kind: "thread", text: flat(thread), passage: thread });
  }
  for (const section of own?.sections ?? [])
    parts.push({
      kind: "section",
      text: `${section.title}: ${flat(section.text)}`,
    });
  return parts;
}

/**
 * Whether the cues reached this part (`Entity.reached`): its passage, or for a
 * summary the name-and-summary passage holding it, or for a section one of its
 * bullets.
 */
export function isReached(
  part: EntityPart,
  entity: Entity,
  nameOf: RenderOptions["nameOf"],
): boolean {
  const reached = entity.reached ?? [];
  if (!reached.length) return false;
  // Their own page's name-and-summary passage is their own view of it.
  const own = entity.personal;
  if (
    part.kind === "view" &&
    own &&
    reached.includes([own.name, ...own.aliases, own.summary].join(" · "))
  )
    return true;
  if (part.passage) {
    const passage = part.passage;
    return reached.some(
      (text) =>
        text === passage || (part.kind === "summary" && text.includes(passage)),
    );
  }
  // A section's bullet, its links read as the rendered text reads them.
  if (part.kind === "section")
    return reached.some((text) => {
      const words = flatten(
        plainLinks(text.replace(/^[^:]*:\s*/, ""), (id) => nameOf(id) ?? id),
      );
      return words.length >= 12 && part.text.includes(words);
    });
  return false;
}

/**
 * The parts of an entity that bear on the moment (chat-context-migration.md §6,
 * chosen on labelled real turns): what the cues reached; for someone or
 * something in front of them or named, who or what it is and every note and
 * unfinished thread; and anything they noted today. Leads and their own long
 * views never decided a reply there, and were most of what was shown.
 */
/**
 * In front of them or named: shown with who or what it is, every note, thread
 * and section.
 */
const FRONT: readonly Signal[] = ["seed", "mention"];

/**
 * Named in a conversation that came to mind, and nothing more: only its notes
 * and threads a cue reached. Shown whole, these pages were most of On your mind
 * and almost never needed (2026-12-01 live run, 425 labelled parts: their
 * summaries 0 of 92 needed, today's notes 0 of 27; lab pool: sections 0 of
 * 107), as only what the cue reached of a chat was.
 */
const NAMED_PARTS: readonly PartKind[] = ["note", "thread"];

export interface Focus {
  /** Sim time: what they noted today shows. */
  readonly now: number;
}

export function inFocus(
  entity: Entity,
  nameOf: RenderOptions["nameOf"],
  focus: Focus,
): Set<string> {
  const today = new Date(focus.now).toISOString().slice(0, 10);
  const front = entity.signals.some((signal) => FRONT.includes(signal));
  const named = !front && entity.signals.includes("episode");
  return new Set(
    entityParts(entity, nameOf)
      .filter((part) => {
        if (part.kind === "name") return true;
        const reached = isReached(part, entity, nameOf);
        if (named) return reached && NAMED_PARTS.includes(part.kind);
        return (
          reached ||
          (front &&
            (part.kind === "summary" ||
              part.kind === "note" ||
              part.kind === "thread" ||
              part.kind === "section")) ||
          (part.kind === "note" && part.date === today)
        );
      })
      .map((part) => part.text),
  );
}

/**
 * `On your mind`, most relevant first, each entity kept or dropped whole:
 * everything they know of it, or with `focus` what bears on the moment
 * (`inFocus`), and nothing of one where that is only its name.
 */
export function renderOnYourMind(
  entities: readonly Entity[],
  options: RenderOptions & { readonly focus?: Focus },
): { readonly text: string; readonly ids: readonly string[] } {
  const parts: string[] = [];
  const ids: string[] = [];
  let remaining = options.maxTokens;
  for (const entity of entities) {
    const shown = options.focus
      ? inFocus(entity, options.nameOf, options.focus)
      : undefined;
    if (shown && shown.size <= 1) continue;
    const text = renderEntity(entity, options.nameOf, shown);
    const tokens =
      options.estimate(text) + (parts.length ? options.estimate("\n") : 0);
    if (tokens > remaining) continue;
    parts.push(text);
    ids.push(entity.id);
    remaining -= tokens;
  }
  return { text: parts.join("\n"), ids };
}

/**
 * `People you know`: their own people pages, most familiar first (`scores`,
 * `familiarity.ts`), leaving out anyone already shown this turn (`exclude`).
 */
export function renderRoster(
  pages: Iterable<Page>,
  limit: number,
  worldName: (id: string) => string | undefined,
  scores: ReadonlyMap<string, number>,
  exclude: ReadonlySet<string>,
): string {
  const score = (page: Page): number =>
    scores.get(page.id) ?? Number.NEGATIVE_INFINITY;
  const people = [...pages]
    .filter(
      (page) =>
        page.kind === "person" &&
        !exclude.has(page.id) &&
        !(page.personId !== undefined && exclude.has(page.personId)),
    )
    .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
    .slice(0, limit);
  return people
    .map((page) => {
      const name = worldName(page.id) ?? page.name;
      const id = page.personId ?? page.id;
      return `${name} \`${id}\`${page.relation ? ` (${page.relation})` : ""}`;
    })
    .join(" · ");
}
