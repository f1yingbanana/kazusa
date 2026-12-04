import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { PlaceEdit } from "@kazusa/client";
import { newPlaceDir } from "../wiki-layout.ts";
import type { Place, WorldMap } from "./map.ts";
import { placeFile } from "./pages.ts";

/*
 * The map editor's save, written into place pages. Only the keys it changes
 * are rewritten, line by line: the rest of the front matter and the body stay
 * as a person or a world's author wrote them.
 */

const OPENING = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** A save that can't be applied, with the HTTP status that says why. */
export class PlaceEditError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

type Parsed = {
  readonly [K in keyof PlaceEdit]-?: NonNullable<PlaceEdit[K]>;
};

/** A string as YAML writes it: quoted when bare it would read as anything else. */
const scalar = (value: string): string =>
  YAML.stringify(value, { lineWidth: 0 }).trimEnd();

/**
 * The page with one top-level front matter key set to `lines` (its whole block,
 * key included), or taken out when `lines` is undefined. A block value runs on
 * over indented lines and a top-level list's `- ` items.
 */
export function withKey(
  text: string,
  key: string,
  lines: readonly string[] | undefined,
): string {
  const opening = OPENING.exec(text);
  if (!opening)
    throw new PlaceEditError(409, "A place page has no front matter.");
  const newline = opening[0].includes("\r\n") ? "\r\n" : "\n";
  const front = opening[1].split(/\r?\n/u);
  const start = front.findIndex((line) =>
    new RegExp(`^${key}:(\\s|$)`, "u").test(line),
  );
  if (start === -1) {
    if (lines) front.push(...lines);
  } else {
    let end = start + 1;
    while (end < front.length && /^(\s+\S|-(\s|$))/u.test(front[end])) end += 1;
    front.splice(start, end - start, ...(lines ?? []));
  }
  const next = `---${newline}${front.join(newline)}${newline}---${newline}${text.slice(opening[0].length)}`;
  // Written in a shape the line scan misreads (a flow list over several
  // lines, a blank line inside a list): refused, not written broken.
  const before = parsed(opening[1]);
  const after = parsed(front.join("\n"));
  const wanted = lines ? parsed(lines.join("\n"))?.[key] : undefined;
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  if (
    !before ||
    !after ||
    !same(after[key], wanted) ||
    Object.keys({ ...before, ...after }).some(
      (other) => other !== key && !same(before[other], after[other]),
    )
  )
    throw new PlaceEditError(
      409,
      `A place page's \`${key}\` is written in a way the map editor can't change safely; edit it in the Wiki.`,
    );
  return next;
}

function parsed(yaml: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = YAML.parse(yaml);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A key's block as YAML writes it. */
const block = (key: string, value: unknown): string[] =>
  YAML.stringify({ [key]: value }, { lineWidth: 0 })
    .trimEnd()
    .split("\n");

/** The front matter as data; broken front matter is refused, not guessed at. */
function frontOf(text: string, id: string): Record<string, unknown> {
  const opening = OPENING.exec(text);
  let parsed: unknown;
  try {
    parsed = opening ? YAML.parse(opening[1]) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new PlaceEditError(
      409,
      `${id}'s page has front matter that doesn't read; fix it in the Wiki first.`,
    );
  return parsed as Record<string, unknown>;
}

/**
 * Sets where a place is drawn on one line. `plane` left out keeps the page's
 * own; `null` takes it off.
 */
export function withPosition(
  text: string,
  position: {
    readonly x: number;
    readonly y: number;
    readonly plane?: string | null;
  },
): string {
  const map = frontOf(text, "This place").map as
    { plane?: unknown } | undefined;
  const kept = typeof map?.plane === "string" ? map.plane : undefined;
  const plane = position.plane === undefined ? kept : position.plane;
  const planePart = plane ? `plane: ${scalar(plane)}, ` : "";
  return withKey(text, "map", [
    `map: { ${planePart}x: ${position.x}, y: ${position.y} }`,
  ]);
}

/**
 * A place called something new. The old name stays on as an alias, so what
 * calls it that still finds it, and the heading follows when it said the old
 * name.
 */
export function withName(text: string, id: string, name: string): string {
  const front = frontOf(text, id);
  const old = typeof front.name === "string" ? front.name.trim() : "";
  if (old === name) return text;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const listed = Array.isArray(front.aliases)
    ? front.aliases.map(String)
    : typeof front.aliases === "string"
      ? [front.aliases]
      : [];
  const aliases = listed.filter((alias) => !same(alias, name));
  if (old && !same(old, name) && !aliases.some((alias) => same(alias, old)))
    aliases.push(old);
  let next = withKey(text, "name", [`name: ${JSON.stringify(name)}`]);
  next = withKey(
    next,
    "aliases",
    aliases.length ? block("aliases", aliases) : undefined,
  );
  const opening = OPENING.exec(next)!;
  const body = next.slice(opening[0].length);
  const heading = /^(\s*# +)(.+?)(\s*)$/mu.exec(
    body.split(/\r?\n## /u)[0] ?? "",
  );
  if (!heading || heading[2] !== old) return next;
  // A function, so `$` in a name is written as it is.
  return `${opening[0]}${body.replace(heading[0], () => `${heading[1]}${name}${heading[3]}`)}`;
}

/** The page's `connections` with `keep` applied to its raw items. */
function withConnections(
  text: string,
  id: string,
  keep: (items: Record<string, unknown>[]) => Record<string, unknown>[],
): string {
  const front = frontOf(text, id);
  const items = (
    Array.isArray(front.connections) ? front.connections : []
  ).filter(
    (item): item is Record<string, unknown> =>
      !!item && typeof item === "object" && !Array.isArray(item),
  );
  const next = keep(items);
  if (
    next.length === items.length &&
    next.every((item, at) => item === items[at])
  )
    return text;
  return withKey(
    text,
    "connections",
    next.length ? block("connections", next) : undefined,
  );
}

/** A new place's page: its name, where it is and nothing else yet. */
function newPlaceText(place: Parsed["create"][number]): string {
  const front = YAML.stringify(
    {
      name: place.name,
      place_id: place.id,
      ...(place.parent === undefined ? {} : { parent: place.parent }),
      entry_minutes: place.entryMinutes ?? 1,
    },
    { lineWidth: 0 },
  );
  const plane = place.plane ? `plane: ${scalar(place.plane)}, ` : "";
  return `---\n${front}map: { ${plane}x: ${place.x}, y: ${place.y} }\n---\n\n# ${place.name}\n`;
}

/** Every Markdown file's id (its name) under a wiki, hidden folders skipped. */
function pageIds(root: string): Set<string> {
  const ids = new Set<string>();
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name.endsWith(".md")) ids.add(entry.name.slice(0, -3));
    }
  };
  walk(root);
  return ids;
}

function writeAtomic(file: string, text: string, fresh = false): void {
  mkdirSync(path.dirname(file), { recursive: true });
  if (fresh && existsSync(file))
    throw new PlaceEditError(409, `${path.basename(file)} already exists.`);
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomUUID()}.tmp`,
  );
  writeFileSync(temporary, text, { flag: "wx" });
  renameSync(temporary, file);
}

/**
 * Writes everything but the removals, which go through the map's own removal so
 * people and homes there are looked after. Checks the whole save before writing
 * anything: a refused save leaves every page as it was.
 */
export function applyPlaceEdit(params: {
  readonly wikiDir: string;
  readonly map: WorldMap | undefined;
  readonly edit: Parsed;
  /** What `changed` is relative to. */
  readonly cwd: string;
}): {
  readonly changed: string[];
  /** Places called something new, for characters' cards to follow. */
  readonly renamed: { readonly id: string; readonly name: string }[];
  readonly skipped: string[];
  /** Removals of places still on the map. */
  readonly remove: string[];
} {
  const { wikiDir, edit } = params;
  const places: ReadonlyMap<string, Place> = params.map?.places ?? new Map();
  const created = new Map(edit.create.map((place) => [place.id, place]));
  if (created.size < edit.create.length)
    throw new PlaceEditError(400, "Two new places have the same id.");
  const taken = pageIds(wikiDir);
  for (const id of created.keys())
    if (places.has(id) || taken.has(id))
      throw new PlaceEditError(
        409,
        `There is already a page called ${id}. Give the new place another name.`,
      );
  const exists = (id: string) => places.has(id) || created.has(id);
  const skipped = new Set<string>();

  // What each place will be inside, to refuse a loop before anything is written.
  const parents = new Map<string, string | undefined>();
  for (const [id, place] of places) parents.set(id, place.parent);
  for (const [id, place] of created) {
    if (place.parent !== undefined && !exists(place.parent))
      throw new PlaceEditError(
        409,
        `${place.parent} isn't on the map anymore.`,
      );
    parents.set(id, place.parent);
  }
  const updates = Object.entries(edit.update).filter(([id, update]) => {
    if (!exists(id)) {
      skipped.add(id);
      return false;
    }
    if (update.parent && !exists(update.parent)) {
      skipped.add(update.parent);
      return false;
    }
    if (update.parent !== undefined)
      parents.set(id, update.parent ?? undefined);
    return true;
  });
  for (const id of parents.keys()) {
    const seen = new Set([id]);
    for (let up = parents.get(id); up !== undefined; up = parents.get(up)) {
      if (seen.has(up))
        throw new PlaceEditError(
          400,
          `${id} would end up inside itself. Move it somewhere else first.`,
        );
      seen.add(up);
    }
  }

  for (const road of edit.roads)
    if (road.a === road.b || (road.on !== road.a && road.on !== road.b))
      throw new PlaceEditError(
        400,
        `A road joins two places and is written on one of them: ${road.a}, ${road.b}, on ${road.on}.`,
      );

  const fileOf = new Map<string, string>();
  const texts = new Map<string, string>();
  const page = (id: string): { file: string; text: string } => {
    let file = fileOf.get(id);
    if (!file) {
      file = placeFile(wikiDir, id);
      if (!file)
        throw new PlaceEditError(409, `${id}'s page isn't in the wiki.`);
      fileOf.set(id, file);
    }
    return { file, text: texts.get(file) ?? readFileSync(file, "utf8") };
  };
  const change = (id: string, edit: (text: string) => string) => {
    const { file, text } = page(id);
    texts.set(file, edit(text));
  };

  const dir = newPlaceDir(wikiDir);
  const fresh = new Map<string, string>();
  for (const place of created.values()) {
    const file = path.join(dir, `${place.id}.md`);
    fileOf.set(place.id, file);
    fresh.set(file, newPlaceText(place));
    texts.set(file, fresh.get(file)!);
  }

  const renamed: { id: string; name: string }[] = [];
  for (const [id, update] of updates) {
    if (update.name !== undefined) {
      const before = page(id).text;
      change(id, (text) => withName(text, id, update.name!));
      if (page(id).text !== before && !created.has(id))
        renamed.push({ id, name: update.name });
    }
    if (update.parent !== undefined)
      change(id, (text) =>
        withKey(
          text,
          "parent",
          update.parent ? [`parent: ${scalar(update.parent)}`] : undefined,
        ),
      );
    if (update.entryMinutes !== undefined)
      change(id, (text) =>
        withKey(text, "entry_minutes", [
          `entry_minutes: ${update.entryMinutes}`,
        ]),
      );
    if (update.map !== undefined)
      change(id, (text) => withPosition(text, update.map!));
  }

  for (const road of edit.roads) {
    const gone = [road.a, road.b, road.on].filter((id) => !exists(id));
    if (gone.length) {
      gone.forEach((id) => skipped.add(id));
      continue;
    }
    const not = (other: string) => (items: Record<string, unknown>[]) =>
      items.filter((item) => item.to !== other);
    change(road.a, (text) => withConnections(text, road.a, not(road.b)));
    change(road.b, (text) => withConnections(text, road.b, not(road.a)));
    if (road.ways.length === 0) continue;
    const to = road.on === road.a ? road.b : road.a;
    change(road.on, (text) =>
      withConnections(text, road.on, (items) => [
        ...items,
        {
          to,
          ways: road.ways.map(({ by, minutes }) => ({ by, minutes })),
          ...(road.note ? { note: road.note } : {}),
        },
      ]),
    );
  }

  const changed: string[] = [];
  for (const [file, text] of texts) {
    const isNew = fresh.has(file);
    if (!isNew && text === readFileSync(file, "utf8")) continue;
    writeAtomic(file, text, isNew);
    changed.push(path.relative(params.cwd, file).split(path.sep).join("/"));
  }
  const remove = edit.remove.filter((id) => {
    if (places.has(id)) return true;
    skipped.add(id);
    return false;
  });
  return { changed, renamed, skipped: [...skipped], remove };
}
