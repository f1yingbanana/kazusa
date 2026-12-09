import { readFileSync } from "node:fs";
import path from "node:path";
import { characterFile } from "../wiki-layout.ts";
import type {
  OpenClawConfig,
  OpenClawPluginApi,
} from "openclaw/plugin-sdk/core";
import { currentConfig } from "../current-config.ts";
import { MEMORY_CONFIG } from "../memory/config.ts";
import { parsePage, type Page } from "../memory/page.ts";
import { sharedDir } from "../shared-dir.ts";

/*
 * A character's one card is their page in the World Wiki
 * (`entities/characters/<id>.md`): who they are, in layers others see as well
 * as they know them, and all of it for the character themselves. It takes the
 * place of `IDENTITY.md` and `SOUL.md`, which a world character's turns no
 * longer read, so the page the user edits is the one the character lives by.
 */

/** Where pages live that make up a character's card. */

/** The World Wiki's folder, as memory reads it. */
export function worldWikiDir(api: OpenClawPluginApi): string {
  const config = MEMORY_CONFIG.parse(
    (api.pluginConfig as { memory?: unknown } | undefined)?.memory ?? {},
  );
  return config.wikiDir ?? sharedDir("wiki");
}

export const characterPagePath = (wikiDir: string, id: string): string =>
  characterFile(wikiDir, id);

export interface CharacterCard {
  /** The page as written, for the character's own turns. */
  readonly text: string;
  readonly page: Page;
}

/** Their card, or nothing while the World Wiki has no page for them. */
export function readCharacterCard(
  wikiDir: string,
  id: string,
): CharacterCard | undefined {
  let text: string;
  try {
    text = readFileSync(characterPagePath(wikiDir, id), "utf8");
  } catch {
    return undefined;
  }
  return {
    text,
    page: parsePage(
      text,
      path.relative(wikiDir, characterPagePath(wikiDir, id)),
    ),
  };
}

/** Who a character is and how they sound, read again at the end of a turn. */
export interface CharacterVoice {
  readonly name: string;
  /** Their inner voice, else the lead. */
  readonly who: string;
  /**
   * How they talk: the quoted lines of their voice examples, one quote a
   * paragraph, else the card's prose on how they speak.
   */
  readonly lines: string;
}

/** Where a card quotes them: "Voice examples", "Speaking style and voice lines". */
const QUOTES = /\b(?:voice examples|voice lines)\b/i;
/** Where a card says in prose how they talk: "Voice & Mannerisms", "How I talk". */
const TALK = /\b(?:mannerisms|talks?|speaks?|speaking)\b/i;

const isSounds = (title: string): boolean =>
  QUOTES.test(title) || TALK.test(title);

/** The quoted lines of a section, one quote a paragraph, whatever their indent. */
function quotes(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith(">"))
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Their inner voice: the first part of their card only they know (`Known by:`
 * them) that isn't about how they talk, whatever the card calls it ("Inside
 * Kazusa's Head", "Being the Adult").
 */
const innerVoice = (page: Page) =>
  page.sections.find(
    (section) =>
      section.knownBy.length > 0 &&
      section.knownBy.every((id) => id === page.id) &&
      !isSounds(section.title),
  );

/**
 * Their card's own words for who they are and how they sound, for the reminder
 * before a turn ends: their inner voice, else the lead; their quoted lines,
 * else the prose on how they talk. Nothing when the card has neither.
 */
export function characterVoice(page: Page): CharacterVoice | undefined {
  const lines =
    quotes(
      page.sections
        .filter((section) => QUOTES.test(section.title))
        .map((section) => section.text)
        .join("\n\n"),
    ) ||
    (
      page.sections.find(
        (section) => TALK.test(section.title) && section.text.trim(),
      )?.text ?? ""
    ).trim();
  if (!lines) return undefined;
  const who = innerVoice(page)?.text ?? page.lead;
  return { name: page.name, who: who.trim(), lines };
}

/**
 * What a card lacks for the reminder before a turn ends, worded for the
 * person who writes it; nothing when it has both.
 */
export function voiceGaps(page: Page): string[] {
  const gaps: string[] = [];
  if (!innerVoice(page))
    gaps.push(
      `no inner voice: add a section in their own eyes, \`Known by: ${page.id}\`, for the reminder at the end of their turns`,
    );
  if (!characterVoice(page))
    gaps.push(
      'no voice lines: add "Voice examples" with quoted lines (`> …`), or "Voice & Mannerisms" on how they talk, for the reminder at the end of their turns',
    );
  return gaps;
}

/** The system agent keeps her own workspace files: she isn't in the world. */
export const systemAgentOf = (config: OpenClawConfig): string | undefined =>
  config.agents?.defaults?.systemAgent?.agentId;

/** Files OpenClaw adds to a turn that a world character's card replaces. */
const REPLACED = new Set(["IDENTITY.md", "SOUL.md"]);

interface BootstrapFile {
  name: string;
  path: string;
  content?: string;
  missing: boolean;
}

/**
 * A world character's turns read their World Wiki page where OpenClaw would add
 * `IDENTITY.md` and `SOUL.md`: whole, at the stable start of every turn, read
 * afresh so an edit counts from the next turn. `MEMORY.md` stays.
 */
export function registerCharacterCard(api: OpenClawPluginApi): void {
  const wikiDir = worldWikiDir(api);
  api.registerHook(
    "agent:bootstrap",
    (event) => {
      const context = event.context as {
        bootstrapFiles?: BootstrapFile[];
        workspaceDir?: string;
        agentId?: string;
      };
      const agentId = context.agentId;
      const files = context.bootstrapFiles;
      if (!agentId || !files || !context.workspaceDir) return;
      if (agentId === systemAgentOf(currentConfig(api))) return;
      // A world not yet updated to one page per character still has its
      // cards: they stay its character's, as they were.
      if (files.some((file) => REPLACED.has(file.name) && !file.missing))
        return;
      const kept = files.filter((file) => !REPLACED.has(file.name));
      const card = readCharacterCard(wikiDir, agentId);
      if (card)
        kept.unshift({
          name: "IDENTITY.md",
          path: path.join(context.workspaceDir, "IDENTITY.md"),
          content: card.text,
          missing: false,
        });
      context.bootstrapFiles = kept;
    },
    {
      name: "kazusa-character-card",
      description:
        "A world character's turns read their World Wiki page in place of IDENTITY.md and SOUL.md, once those are gone.",
    },
  );
}
