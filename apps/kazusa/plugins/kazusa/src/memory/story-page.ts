import { shortDate } from "../context-engine/format.ts";
import { LINKED, parsePage } from "./page.ts";
import { sectionOf, withField, withSection } from "./writes.ts";

/**
 * Something that happened to a character, as a page of their own wiki
 * (memory.md §7.8): what happened as its name, how it stands as its summary,
 * and their telling, with links to who and what is in it. What came later has a
 * section each, and a last one links the stories it came out of or led to.
 */
export interface StoryPart {
  readonly about: string;
  readonly ended: string;
  /** False when it was still going. */
  readonly over: boolean;
  readonly telling: string;
  /** Sim date it began on. */
  readonly date: string;
}

/** A page a story can link to, and the names it may go by in the telling. */
export interface Linkable {
  readonly id: string;
  readonly names: readonly string[];
}

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const SLUG_CHARS = 60;

/**
 * The page's id: its date, then what it is about where Latin letters can say
 * it, else `n`.
 */
export function storyId(date: string, about: string, n: number): string {
  const slug = about
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_CHARS)
    .replace(/^-+|-+$/g, "");
  return `${date}-${slug || n}`;
}

/** A link to a page under `label`, whatever a visitor's name has in it. */
export const linkTo = (id: string, label: string): string =>
  `[[${id}|${flat(label.replace(/[[\]|]+/g, " "))}]]`;

const LETTER = /[\p{L}\p{N}_-]/u;
const LINKS = /\[\[[^\]]*\]\]/g;

/** `text` with the first mention of each page made a link to it. */
export function withLinks(text: string, pages: readonly Linkable[]): string {
  let linked = text;
  for (const { id, names } of pages) {
    const taken = [...linked.matchAll(LINKS)].map(
      ({ 0: link, index }) => [index, index + link.length] as const,
    );
    const spaced = (at: number, name: string): boolean =>
      !/^\p{Script=Latin}/u.test(name) ||
      (!LETTER.test(linked[at - 1] ?? " ") &&
        !LETTER.test(linked[at + name.length] ?? " "));
    // The longest name first: "Mara Vell" is not "Mara" and a "Vell".
    for (const name of names.toSorted((a, b) => b.length - a.length)) {
      let at = name.length > 1 ? linked.indexOf(name) : -1;
      while (
        at >= 0 &&
        (!spaced(at, name) || taken.some(([from, to]) => at >= from && at < to))
      )
        at = linked.indexOf(name, at + 1);
      if (at < 0) continue;
      linked = `${linked.slice(0, at)}${linkTo(id, name)}${linked.slice(at + name.length)}`;
      break;
    }
  }
  return linked;
}

/** The page of a story of one part so far. */
export function storyText(
  { about, ended, telling, date }: StoryPart,
  touched: readonly Linkable[],
): string {
  return [
    "---",
    `name: ${JSON.stringify(flat(about))}`,
    `summary: ${JSON.stringify(flat(ended))}`,
    `date: ${date}`,
    `touched: ${JSON.stringify(touched.map(({ id }) => id))}`,
    "---",
    "",
    `# ${flat(about)}`,
    "",
    withLinks(flat(telling) || flat(ended), touched),
    "",
  ].join("\n");
}

const AFTER_PARTS = new RegExp(`^## (?:${LINKED}|Notes)[ \\t]*$`, "m");

/** The page with what came later, under its day and how it ended. */
export function withPart(
  raw: string,
  { about, ended, over, telling, date }: StoryPart,
  touched: readonly Linkable[],
): string {
  const section = [
    `## ${shortDate(date)}: ${flat(over ? ended : about)}`,
    "",
    withLinks(flat(telling) || flat(ended), touched),
    "",
  ].join("\n");
  const at = raw.search(AFTER_PARTS);
  const next =
    at < 0
      ? `${raw.trimEnd()}\n\n${section}`
      : `${raw.slice(0, at)}${section}\n${raw.slice(at)}`;
  const all = new Set([
    ...parsePage(raw, "stories/story.md").touched,
    ...touched.map(({ id }) => id),
  ]);
  return [
    ["summary", JSON.stringify(flat(ended))],
    ["seen", date],
    ["touched", JSON.stringify([...all])],
  ].reduce((text, [field, value]) => withField(text, field, value), next);
}

/** The page with how strong a memory it is: never less than it says. */
export const withStrength = (raw: string, strength: number): string =>
  withField(
    raw,
    "strength",
    String(
      Math.max(strength, parsePage(raw, "stories/story.md").strength ?? 0),
    ),
  );

/** The page with a link to a story it came out of or led to, once. */
export function withStory(
  raw: string,
  how: "came out of" | "led to",
  other: { readonly id: string; readonly name: string },
): string {
  const links = sectionOf(raw, LINKED).trim();
  if (links.includes(`[[${other.id}|`)) return raw;
  return withSection(
    raw,
    LINKED,
    `${links}\n- ${how} ${linkTo(other.id, other.name)}`,
  );
}
