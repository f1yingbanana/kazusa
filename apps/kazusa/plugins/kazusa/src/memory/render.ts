import { DEPTHS } from "./knowledge.ts";
import type { Entity } from "./retrieve.ts";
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

/** What they know of one thing, as deep as `depth` lets them. */
export function renderEntity(
  entity: Entity,
  nameOf: RenderOptions["nameOf"],
): string {
  // A link reads as what it links to.
  const flat = (text: string): string =>
    flatten(plainLinks(text, (id) => nameOf(id) ?? id));
  const own: Page | undefined = entity.personal;
  const canon = entity.world;
  const relation = own?.relation ? ` (${own.relation})` : "";
  const familiar =
    DEPTHS.indexOf(entity.knowledge.depth) >= DEPTHS.indexOf("familiar");
  // The world's page as deep as they know it, then their own page on top.
  const summary = canon ? flat(canon.summary) : "";
  const lead = canon && familiar ? flat(canon.lead) : "";
  const world =
    lead && lead.includes(summary)
      ? lead
      : [summary, lead].filter(Boolean).join(" ");
  const mine = own ? flat(own.lead || own.summary) : "";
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
  const lines = [`${label(entity)}${relation}: ${view}${hedge}`];
  if (entity.groups?.length)
    lines[0] += ` In: ${entity.groups.map((id) => nameOf(id) ?? id).join(", ")}.`;
  if (world && mine && mine !== world) lines[0] += ` Your view: ${mine}`;
  if (own?.theyThinkOfMe)
    lines[0] += ` You guess they think: ${flat(own.theyThinkOfMe)}`;
  if (own?.openThreads.length)
    lines[0] += ` Unfinished: ${own.openThreads.map(flat).join("; ")}`;
  if (own) {
    const notes = [...own.notes].sort((a, b) => b.date.localeCompare(a.date));
    for (const note of notes)
      lines.push(noteLine({ ...note, text: flat(note.text) }, nameOf));
  }
  for (const line of entity.history)
    lines.push(
      `  · ${shortDate(line.date)}${line.news ? ", the news" : ""}: ${flat(line.text)}`,
    );
  if (entity.knowledge.depth === "intimate" && canon) {
    for (const section of canon.sections.filter(
      (section) => !section.knownBy.length,
    ))
      lines.push(`${section.title}: ${flat(section.text)}`);
    for (const note of canon.notes)
      lines.push(noteLine({ ...note, text: flat(note.text) }, nameOf));
    if (canon.openThreads.length)
      lines.push(canon.openThreads.map(flat).join("; "));
  }
  if (own) {
    for (const section of own.sections)
      lines.push(`${section.title}: ${flat(section.text)}`);
  }
  return lines.join("\n");
}

/** `On your mind`, whole entities only, most relevant first. */
export function renderOnYourMind(
  entities: readonly Entity[],
  options: RenderOptions,
): { readonly text: string; readonly ids: readonly string[] } {
  const parts: string[] = [];
  const ids: string[] = [];
  let remaining = options.maxTokens;
  for (const entity of entities) {
    const text = renderEntity(entity, options.nameOf);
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
