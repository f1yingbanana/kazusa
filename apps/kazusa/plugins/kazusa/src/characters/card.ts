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

/** Who a character is in their own eyes, read again at the end of a turn. */
export interface CharacterVoice {
  readonly name: string;
  /**
   * Every part of their card only they know (`Known by:` them alone), each
   * under its title, in the card's order; the lead when there is none.
   */
  readonly who: string;
}

/** The parts of a card only its character knows: their own-eyes layer. */
const ownParts = (page: Page) =>
  page.sections.filter(
    (section) =>
      section.knownBy.length > 0 &&
      section.knownBy.every((id) => id === page.id) &&
      section.text.trim(),
  );

/**
 * Their card's own-eyes layer, for the reminder before a turn ends. What is in
 * it is the card author's choice, by what they mark `Known by:` the character:
 * no section title is looked for.
 */
export function characterVoice(page: Page): CharacterVoice | undefined {
  const parts = ownParts(page);
  const who = parts.length
    ? parts
        .map((section) => `${section.title}\n\n${section.text.trim()}`)
        .join("\n\n")
    : page.lead.trim();
  return who ? { name: page.name, who } : undefined;
}

/**
 * What a card lacks for the reminder before a turn ends, worded for the person
 * who writes it; nothing when it has what the reminder reads.
 */
export function voiceGaps(page: Page): string[] {
  return ownParts(page).length
    ? []
    : [
        `no part \`Known by: ${page.id}\` alone, so the end-of-turn reminder repeats only the lead`,
      ];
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
