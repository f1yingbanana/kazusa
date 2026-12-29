import type { Linkable } from "./story-page.ts";
import { sectionOf, withSection } from "./writes.ts";

/**
 * What a character learned (memory.md §7.8): a line for each lesson on the page
 * of whom or what it is about, or in `MEMORY.md` for themselves, newest first,
 * with the stories that taught it.
 */

/** The section that holds them. */
export const LEARNED = "What I learned";
/** Lessons one page keeps, as all of them are shown: the oldest give way. */
const KEPT = 6;

export interface Lesson {
  /** Sim date. */
  readonly date: string;
  readonly text: string;
}

const LINE = /^- (\d{4}-\d{2}-\d{2}): (.+?)(?: \(from \[\[.*\]\]\))?$/;
const linesOf = (body: string): string[] =>
  body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
const lessonOf = (line: string): Lesson | undefined => {
  const [, date, text] = LINE.exec(line) ?? [];
  return text ? { date, text } : undefined;
};

/** The lessons in a section's text. */
export const lessonsIn = (body: string): Lesson[] =>
  linesOf(body).flatMap((line) => lessonOf(line) ?? []);

/** Adds a lesson, unless the page has it. */
export function withLesson(
  raw: string,
  { date, text }: Lesson,
  from: readonly Required<Pick<Linkable, "id"> & { readonly name: string }>[],
): string {
  const lines = linesOf(sectionOf(raw, LEARNED));
  if (lines.some((line) => lessonOf(line)?.text === text)) return raw;
  const links = from.map(({ id, name }) => `[[${id}|${name}]]`).join(", ");
  const line = `- ${date}: ${text}${links ? ` (from ${links})` : ""}`;
  return withSection(raw, LEARNED, [line, ...lines].slice(0, KEPT).join("\n"));
}

/** Takes one that turned out wrong off. */
export function withoutLesson(raw: string, text: string): string {
  const lines = linesOf(sectionOf(raw, LEARNED));
  const left = lines.filter((line) => lessonOf(line)?.text !== text);
  return left.length === lines.length
    ? raw
    : withSection(raw, LEARNED, left.join("\n"));
}
