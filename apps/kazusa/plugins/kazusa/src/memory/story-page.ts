/**
 * Something that happened to a character, as a page of their own wiki
 * (memory.md §7.8): what happened as its name, how it ended as its summary, and
 * their telling, with links to who and what is in it.
 */
export interface StoryPage {
  readonly about: string;
  readonly ended: string;
  readonly telling: string;
  /** Sim date it began on. */
  readonly date: string;
  /** How strong a memory it was then, 0 to 100. */
  readonly strength: number;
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

/** The whole page. */
export function storyText(
  { about, ended, telling, date, strength }: StoryPage,
  touched: readonly Linkable[],
): string {
  return [
    "---",
    `name: ${JSON.stringify(flat(about))}`,
    `summary: ${JSON.stringify(flat(ended))}`,
    `date: ${date}`,
    `strength: ${strength}`,
    `touched: ${JSON.stringify(touched.map(({ id }) => id))}`,
    "---",
    "",
    `# ${flat(about)}`,
    "",
    withLinks(flat(telling) || flat(ended), touched),
    "",
  ].join("\n");
}
