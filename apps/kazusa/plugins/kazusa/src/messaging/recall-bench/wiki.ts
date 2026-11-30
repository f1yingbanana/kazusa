import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NAMES, PEOPLE, type Scenario } from "./scenarios.ts";

/**
 * The benchmark's wiki (chat-context-migration.md §6): what the reader knows as
 * long-term memory beside their chats. Everyone has a world page; the reader
 * has a page of their own on everyone else, with a few dated notes, as sleep
 * writes them. Those notes are what a whole entity costs to show; a scenario's
 * own pages and notes are what it needs.
 */

/** `[date, source, text]`, the Notes line format. */
export type NoteLine = readonly [date: string, source: string, text: string];

/** What everyone has picked up about each person over the past week. */
export const BACKGROUND_NOTES: Readonly<Record<string, readonly NoteLine[]>> = {
  aoi: [
    [
      "2026-11-14",
      "seen it",
      "Labels every folder in the club room with coloured tabs.",
    ],
    [
      "2026-11-16",
      "told by chika",
      "Wants to study cartography at university.",
    ],
    [
      "2026-11-18",
      "seen it",
      "Left her green umbrella in the club room again.",
    ],
  ],
  ben: [
    [
      "2026-11-13",
      "seen it",
      "Fixed the club's projector with tape and a paperclip.",
    ],
    [
      "2026-11-15",
      "told by daichi",
      "His movie-night polls always end in a tie.",
    ],
    ["2026-11-17", "seen it", "Eats the same egg sandwich every single day."],
  ],
  chika: [
    [
      "2026-11-14",
      "seen it",
      "Opens the club room before anyone else most mornings.",
    ],
    ["2026-11-16", "told by aoi", "Is a little scared of the club advisor."],
    [
      "2026-11-19",
      "seen it",
      "Still feuding with the vending machine that eats coins.",
    ],
  ],
  daichi: [
    [
      "2026-11-13",
      "told by emi",
      "Can't watch horror films without a nightlight afterwards.",
    ],
    ["2026-11-15", "seen it", "Studies in the library until it closes."],
    [
      "2026-11-18",
      "seen it",
      "Lost two coins to the second-floor vending machine.",
    ],
  ],
  emi: [
    [
      "2026-11-14",
      "seen it",
      "Her cat knocks everything off the kitchen counter.",
    ],
    [
      "2026-11-16",
      "told by aoi",
      "Fell asleep on page twelve of the history reading.",
    ],
    ["2026-11-18", "seen it", "Organises every class vote, loudly."],
  ],
  fuyu: [
    ["2026-11-13", "seen it", "Sketches during lunch and won't show anyone."],
    ["2026-11-15", "told by chika", "Is in the Cooking Club as well as ours."],
    [
      "2026-11-17",
      "seen it",
      "Slow-clapped from the beanbag at Emi's toner story.",
    ],
  ],
  hana: [
    ["2026-11-14", "seen it", "Takes notes in a waterproof notebook."],
    ["2026-11-17", "told by kai", "Volunteers for every clean-up."],
  ],
  kai: [
    ["2026-11-15", "seen it", "Once found a whole bicycle in the river reeds."],
    [
      "2026-11-18",
      "told by hana",
      "Only volunteers when there's food involved.",
    ],
  ],
};

/** A page no reader knows (`known` by staff only): it must never show. */
export const SECRET_PAGE = {
  id: "staff_room_safe",
  summary: "A locked safe in the staff room.",
  text: "The staff room safe opens with 2-2-8-1.",
};

/** A page's markdown: front matter, a lead, sections and dated notes. */
export function pageFile(page: {
  readonly front?: readonly string[];
  readonly name: string;
  readonly lead?: string;
  readonly sections?: Readonly<Record<string, string>>;
  readonly notes?: readonly NoteLine[];
}): string {
  const front = page.front?.length
    ? `---\n${page.front.join("\n")}\n---\n\n`
    : "";
  const sections = Object.entries(page.sections ?? {}).map(
    ([title, text]) => `## ${title}\n\n${text}\n`,
  );
  const notes = page.notes?.length
    ? [
        `## Notes\n\n${page.notes
          .map(
            ([date, source, text]) => `- ${date} · ${source} · sure — ${text}`,
          )
          .join("\n")}\n`,
      ]
    : [];
  return `${front}# ${page.name}\n\n${page.lead ?? ""}\n\n${[...sections, ...notes].join("\n")}`;
}

/**
 * Writes the scenario's wiki to a new folder: `world/` and
 * `agents/<reader>/wiki/`, as `MemoryIndex` reads them. Every person has a
 * world page everyone knows and a page of the reader's own (not their own
 * card), its notes the background's and the scenario's.
 */
export function materializeWiki(scenario: Scenario): string {
  const root = mkdtempSync(path.join(tmpdir(), "kazusa-recall-bench-"));
  const write = (relative: string, content: string): void => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const mine = `agents/${scenario.reader}/wiki`;
  for (const person of PEOPLE) {
    write(
      `world/characters/${person.id}.md`,
      pageFile({
        front: ["known:", "  everyone: knows"],
        name: person.name,
        lead: person.text,
      }),
    );
    if (person.id === scenario.reader) continue;
    write(
      `${mine}/characters/${person.id}.md`,
      pageFile({
        front: [`name: ${person.name}`],
        name: person.name,
        lead: `${NAMES[person.id]} from school.`,
        notes: [
          ...(BACKGROUND_NOTES[person.id] ?? []),
          ...(scenario.wiki?.notes?.[person.id] ?? []),
        ],
      }),
    );
  }
  for (const page of scenario.pages ?? [])
    write(
      `world/concepts/${page.id}.md`,
      pageFile({
        // A page with sections is one they know closely: its sections show.
        front: [
          "known:",
          `  everyone: ${page.sections ? "close" : "knows"}`,
          ...(page.aliases?.length
            ? [`aliases: ${JSON.stringify(page.aliases)}`]
            : []),
        ],
        name: page.name,
        lead: page.text,
        ...(page.sections ? { sections: page.sections } : {}),
      }),
    );
  for (const page of scenario.wiki?.mine ?? [])
    write(
      `${mine}/concepts/${page.id}.md`,
      pageFile({
        front: page.aliases?.length
          ? [`aliases: ${JSON.stringify(page.aliases)}`]
          : [],
        name: page.name,
        lead: page.text,
        notes: page.notes ?? [],
      }),
    );
  write(
    `world/concepts/${SECRET_PAGE.id}.md`,
    pageFile({
      front: ["known:", "  staff: knows", `summary: ${SECRET_PAGE.summary}`],
      name: "Staff Room Safe",
      lead: SECRET_PAGE.text,
    }),
  );
  return root;
}
