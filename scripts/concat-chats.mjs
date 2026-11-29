#!/usr/bin/env node
/**
 * Concatenate exported Kazusa chat transcripts, pre-computed summaries, a brief
 * brain-architecture overview, and all shared skills (with per-skill injection
 * commentary and live-world overrides) into a single flat Markdown bundle
 * suitable for uploading to Gemini Web or other LLM analysis tools.
 *
 * Usage:
 *   node scripts/concat-chats.mjs \
 *     [--in exports/chats] \
 *     [--base-skills apps/kazusa/shared/skills] \
 *     [--world-skills apps/kazusa/world/shared/skills] \
 *     [--out exports/chats-bundle.md]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Verified injection metadata for each Kazusa shared skill.
 * Kept in code so every generated bundle documents exact runtime mechanics.
 */
const SKILL_INJECTION_NOTES = {
  "context-conventions": {
    target: "Main character brain (`agent:<id>:brain`) — System Prompt",
    resolution: "Whole file (`skillLoader.loadSkill`)",
    whenAndHow:
      "Injected into `systemPromptAddition` on **every brain turn** by `assembleContext()` (`src/context-engine/context-engine.ts`) before `buildMemorySystemPromptAddition()`. Because it sits at the stable start of the prompt (with no sim-time clock), providers cache it across turns.",
  },
  "task-lifecycle": {
    target: "Main character brain (`agent:<id>:brain`) — `guidance` user message",
    resolution: "Whole file (`skillLoader.loadSkill`)",
    whenAndHow:
      "Injected into the per-turn `guidance` user message (placed after short-term ledger `records` and before `situation`) **only when the character needs to choose or wrap up an activity**: `!activeTask || Date.parse(activeTask.endAt) <= simTime` (cold start, waking, or task deadline check-in). Mutually exclusive with `task-interrupt`.",
  },
  "task-interrupt": {
    target: "Main character brain (`agent:<id>:brain`) — `guidance` user message",
    resolution: "Whole file (`skillLoader.loadSkill`)",
    whenAndHow:
      "Injected into the per-turn `guidance` user message (after ledger `records` and before `situation`) **only when the character has an ongoing task** (`activeTask && Date.parse(activeTask.endAt) > simTime`), i.e. when Perception wakes or steers them mid-activity due to a chat, sighting, or mid-send interruption. Mutually exclusive with `task-lifecycle`.",
  },
  "in-person": {
    target: "Main character brain (`agent:<id>:brain`) — `guidance` user message",
    resolution: "Whole file (`skillLoader.loadSkill`)",
    whenAndHow:
      "Appended inside the per-turn `guidance` user message (after `task-lifecycle` or `task-interrupt`) **only when `inCompany === true`** (`assembleContext()`), i.e. when another character or player is physically at the same place (face-to-face huddle context).",
  },
  "kazusa-tools": {
    target: "Main character brain (`agent:<id>:brain`) — Tool JSON schemas",
    resolution: "Section-by-section (`describeTool()` via `createSkillText`, `## <tool>` and `## <tool>.<field>`)",
    whenAndHow:
      "Never loaded whole into prose. `describeTool()` (`src/skill-text.ts`) resolves each tool's description and parameter field descriptions dynamically when tools are constructed per agent in `taskman/register.ts`, `messaging/register.ts`, `memory/register.ts`, and `stats/register.ts`. The model sees these strings inside its **tool definitions on every brain turn**.",
  },
  "kazusa-results": {
    target: "Main character brain (`agent:<id>:brain`) — Tool return values & notices",
    resolution: "Section-by-section (`createSkillText` / `pluginSkillText`, `kazusa-results#<section>`)",
    whenAndHow:
      "Never loaded whole. Specific `## <section>` templates are interpolated and returned inside **tool call results** (and activity/sleep outcome notices) by `taskman/taskman.ts`, `taskman/register.ts`, `messaging/messaging.ts`, `location/register.ts`, `memory/sleep.ts`, `memory/register.ts`, and `repo-search/register.ts`.",
  },
  "kazusa-deliveries": {
    target: "Main character brain (`agent:<id>:brain`) — Context messages & stimulus deliveries",
    resolution: "Section-by-section (`createSkillText`, `kazusa-deliveries#<section>`)",
    whenAndHow:
      "Never loaded whole. Specific sections format: (1) the short-term ledger `records` user message and `toolHistory` block in `assembleContext()` + `tool-history.ts`; (2) `operator-playing` / `operator-watching` lines for the system agent (`context-engine/register.ts`); (3) Perception's `check-in`, `idle-check-in`, and `before-replying` closing reminder appended to delivered stimuli (`perception/perception.ts`); and (4) `tuned-out` notices (`messaging/register.ts`).",
  },
  "sleep-consolidation": {
    target: "Main character brain (`agent:<id>:brain`) — Sleep / look-back prompts",
    resolution: "Section-by-section (`createSkillText`, `sleep-consolidation#<section>`)",
    whenAndHow:
      "Never loaded as a prompt skill. `memory/sleep.ts` resolves `#night` (or `#looking-back`), `#played`, `#pages`, `#fading`, and `#states` when a character starts a sleep task (`start_task` with a sleep category) or performs an awake look-back consolidation, delivering the assembled prompt via the `start_task` tool result or a dedicated review turn so the character calls `remember`/`reflect`.",
  },
  perception: {
    target: "System-1 Decision Model (`kazusa/jev`, `src/decisions/direct.ts`) — NOT `:brain`",
    resolution: "Whole document frontmatter (`skillLoader.loadSkillDocument(\"perception\")`)",
    whenAndHow:
      "**Never injected into the main character brain LLM.** Instead, `createDecisionContextAssembler()` (`src/context-engine/decision-sources.ts`) loads its YAML frontmatter rubric and passes it to the fast System-1 Jev classifier before stimuli reach `:brain` — gating `WAKE` / `STEER` / `QUEUE_NEXT` / `DEFER` / `IGNORE`, reply latency, stale-huddle `TUNED_OUT`, and speaking pace/floor priority.",
  },
  "location-judgment": {
    target: "System-1 Decision Model (`kazusa/jev`, `src/location/judgment.ts`) — NOT `:brain`",
    resolution: "Whole document frontmatter (`skillLoader.loadSkillDocument(\"location-judgment\")`)",
    whenAndHow:
      "**Never injected into the main character brain LLM.** Instead, `src/location/register.ts` loads its YAML frontmatter rubric (`LIKELIHOODS`: `certain` → `no chance`) and passes it to Jev (`location/judgment.ts`) whenever physical uncertainty needs a seeded probability roll (such as whether characters arriving at or sharing a place spot/meet each other).",
  },
};

function parseArgs(argv) {
  let inDir = "exports/chats";
  let baseSkillsDir = "apps/kazusa/shared/skills";
  let worldSkillsDir = "apps/kazusa/world/shared/skills";
  let outFile = "exports/chats-bundle.md";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--in" && argv[i + 1]) {
      inDir = argv[++i];
    } else if (arg === "--base-skills" && argv[i + 1]) {
      baseSkillsDir = argv[++i];
    } else if (arg === "--world-skills" && argv[i + 1]) {
      worldSkillsDir = argv[++i];
    } else if (arg === "--no-world-skills") {
      worldSkillsDir = null;
    } else if (arg === "--out" && argv[i + 1]) {
      outFile = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/concat-chats.mjs [--in exports/chats] [--base-skills apps/kazusa/shared/skills] [--world-skills apps/kazusa/world/shared/skills | --no-world-skills] [--out exports/chats-bundle.md]",
      );
      process.exit(0);
    }
  }
  return {
    inDir: path.resolve(inDir),
    baseSkillsDir: path.resolve(baseSkillsDir),
    worldSkillsDir: worldSkillsDir ? path.resolve(worldSkillsDir) : null,
    outFile: path.resolve(outFile),
  };
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function readTextIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath, "utf8");
}

function collectCharacterProfiles(charsDir) {
  if (!existsSync(charsDir)) return [];
  const profiles = [];
  for (const entry of readdirSync(charsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const profilePath = path.join(charsDir, entry.name, "profile.json");
    const profile = readJsonIfExists(profilePath);
    if (profile) profiles.push(profile);
  }
  profiles.sort((a, b) => (b.totalSent ?? 0) - (a.totalSent ?? 0) || a.id.localeCompare(b.id));
  return profiles;
}

function collectSharedSkills(baseSkillsDir, worldSkillsDir) {
  const names = new Set();
  for (const dir of [baseSkillsDir, worldSkillsDir].filter(Boolean)) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (existsSync(path.join(dir, entry.name, "SKILL.md"))) {
        names.add(entry.name);
      }
    }
  }
  const preferredOrder = [
    "context-conventions",
    "task-lifecycle",
    "task-interrupt",
    "in-person",
    "kazusa-tools",
    "kazusa-results",
    "kazusa-deliveries",
    "sleep-consolidation",
    "perception",
    "location-judgment",
  ];
  const sortedNames = [...names].sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  return sortedNames.map((name) => {
    const baseContent = readTextIfExists(path.join(baseSkillsDir, name, "SKILL.md"));
    const worldContent = worldSkillsDir
      ? readTextIfExists(path.join(worldSkillsDir, name, "SKILL.md"))
      : null;
    const note = SKILL_INJECTION_NOTES[name] ?? {
      target: "Unknown / custom skill",
      resolution: "See skill frontmatter",
      whenAndHow: "No injection note recorded for this skill name.",
    };
    return {
      name,
      baseContent: baseContent?.trimEnd() ?? null,
      worldContent: worldContent?.trimEnd() ?? null,
      note,
    };
  });
}

function walkTxtFiles(dir, rootDir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTxtFiles(full, rootDir));
    } else if (entry.isFile() && entry.name.endsWith(".txt")) {
      results.push(path.relative(rootDir, full).split(path.sep).join("/"));
    }
  }
  return results;
}

function orderChatEntries(chatIndex, chatsDir, inDir) {
  const kindRank = { group: 0, direct: 1, huddle: 2, other: 3 };
  const ordered = [...(chatIndex || [])].sort((a, b) => {
    const ra = kindRank[a.kind] ?? 9;
    const rb = kindRank[b.kind] ?? 9;
    if (ra !== rb) return ra - rb;
    if (a.kind === "huddle") {
      return (a.start || "").localeCompare(b.start || "") || (b.messages ?? 0) - (a.messages ?? 0);
    }
    return (b.messages ?? 0) - (a.messages ?? 0) || (a.start || "").localeCompare(b.start || "");
  });

  const indexedPaths = new Set(ordered.map((c) => c.file));
  const diskFiles = walkTxtFiles(chatsDir, inDir).sort();
  for (const relPath of diskFiles) {
    if (!indexedPaths.has(relPath)) {
      ordered.push({
        chatId: null,
        kind: relPath.split("/")[1] || "other",
        label: relPath,
        placeId: null,
        messages: null,
        participants: [],
        start: null,
        end: null,
        file: relPath,
      });
    }
  }
  return ordered;
}

function escapeAttr(val) {
  return String(val ?? "").replace(/"/g, "&quot;");
}

function fenceFor(content) {
  let maxRun = 2;
  for (const m of content.matchAll(/`{3,}/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  return "`".repeat(maxRun + 1);
}

function formatSkillBlock(skill) {
  const hasWorldOverride = Boolean(skill.worldContent);
  const isSectionSkill = [
    "kazusa-tools",
    "kazusa-results",
    "kazusa-deliveries",
    "sleep-consolidation",
  ].includes(skill.name);
  const overrideBehavior = hasWorldOverride
    ? isSectionSkill
      ? "Yes — `apps/kazusa/world/shared/skills/` overrides only the `## <section>` blocks it defines; all other sections fall back to `apps/kazusa/shared/skills/`."
      : "Yes — `apps/kazusa/world/shared/skills/` replaces the base file whole at runtime."
    : "No (uses `apps/kazusa/shared/skills/` default).";

  const parts = [
    `<!-- SKILL_START name="${escapeAttr(skill.name)}" hasWorldOverride="${hasWorldOverride}" -->`,
    `### Skill: \`${skill.name}\``,
    "",
    `- **Target**: ${skill.note.target}`,
    `- **Resolution**: ${skill.note.resolution}`,
    `- **Live-world override**: ${overrideBehavior}`,
    `- **When & how injected**: ${skill.note.whenAndHow}`,
    "",
  ];

  if (skill.worldContent) {
    const fence = fenceFor(skill.worldContent);
    parts.push(
      `#### Live-World Effective / Override (\`apps/kazusa/world/shared/skills/${skill.name}/SKILL.md\`)`,
      "",
      `${fence}markdown`,
      skill.worldContent,
      fence,
      "",
    );
  }
  if (skill.baseContent) {
    const fence = fenceFor(skill.baseContent);
    parts.push(
      `#### Framework Default (\`apps/kazusa/shared/skills/${skill.name}/SKILL.md\`)`,
      "",
      `${fence}markdown`,
      skill.baseContent,
      fence,
      "",
    );
  }
  parts.push("<!-- SKILL_END -->", "");
  return parts.join("\n");
}

function main() {
  const { inDir, baseSkillsDir, worldSkillsDir, outFile } = parseArgs(process.argv.slice(2));
  if (!existsSync(inDir)) {
    console.error(`Input export directory not found: ${inDir}`);
    process.exit(1);
  }

  const manifest = readJsonIfExists(path.join(inDir, "manifest.json"));
  const reportMd = readTextIfExists(path.join(inDir, "analysis/report.md"));
  const metricsJson = readJsonIfExists(path.join(inDir, "analysis/metrics.json"));
  const chatIndex = readJsonIfExists(path.join(inDir, "chats/index.json"));
  const profiles = collectCharacterProfiles(path.join(inDir, "characters"));
  const skills = collectSharedSkills(baseSkillsDir, worldSkillsDir);
  const orderedChats = orderChatEntries(chatIndex, path.join(inDir, "chats"), inDir);

  const chunks = [];

  chunks.push(`# Kazusa Exported Chat Corpus & Brain Skills Bundle

This file concatenates Kazusa's character-brain architecture summary, all **${skills.length}** shared skills (with injection timing and live-world overrides), pre-computed analysis/metadata, **${profiles.length}** character profiles, and **${orderedChats.length}** conversation transcripts into one flat, analysis-ready Markdown file.

- **Deduplication note**: Every message from \`exports/chats/\` is included once inside \`SECTION:TRANSCRIPTS\` (grouped by chat thread, retaining global \`#seq\` numbers, UTC simulation timestamps, sender IDs, \`[face=...]\`, \`*action*\`, \`[sticker=...]\`, \`[byPlayer]\`, and \`[guest]\` tags). Redundant duplicate message views (\`world/*\`, \`characters/*/sent.txt\`, \`characters/*/by-day/\`, \`characters/*/stream.txt\`, \`messages.jsonl\`) are omitted.
- **Included sections** (delimited by \`<!-- SECTION:<NAME> -->\`):
  1. \`ARCHITECTURE\` — brief overview of how Kazusa simulates characters via the character brain architecture
  2. \`SHARED_SKILLS\` — all ${skills.length} shared skills (\`<!-- SKILL_START ... -->\` / \`<!-- SKILL_END -->\`) with when/how each is injected and both live-world overrides and framework defaults
  3. \`MANIFEST\` — corpus-wide counts, simulation time span, and daily totals (\`manifest.json\`)
  4. \`ANALYSIS_REPORT\` — pre-computed lexical & behavioral-drift report (\`analysis/report.md\`)
  5. \`ANALYSIS_METRICS\` — raw JSON metrics behind the report (\`analysis/metrics.json\`)
  6. \`CHARACTER_PROFILES\` — array of all ${profiles.length} \`characters/*/profile.json\` summaries (sorted by \`totalSent\` desc)
  7. \`CHATS_INDEX\` — metadata array of all ${orderedChats.length} chats (\`chats/index.json\`, ordered \`group\` -> \`direct\` -> \`huddle\`)
  8. \`TRANSCRIPTS\` — all ${orderedChats.length} chat transcripts, each wrapped in \`<!-- CHAT_START ... -->\` and \`<!-- CHAT_END -->\`

## Quick Python Parsing Guide

\`\`\`python
import json, re
text = open("chats-bundle.md", encoding="utf-8").read()

def get_section(name):
    m = re.search(rf"<!-- SECTION:{name} -->\\n(.*?)(?=\\n<!-- SECTION:|\\Z)", text, re.S)
    return m.group(1).strip() if m else ""

def get_json_block(section_name):
    sec = get_section(section_name)
    m = re.search(r"\`\`\`json\\n(.*?)\\n\`\`\`", sec, re.S)
    return json.loads(m.group(1)) if m else None

skills = re.findall(r"<!-- SKILL_START ([^>]+) -->\\n(.*?)\\n<!-- SKILL_END -->", text, re.S)
chats = re.findall(r"<!-- CHAT_START ([^>]+) -->\\n(.*?)\\n<!-- CHAT_END -->", text, re.S)
\`\`\`
`);

  chunks.push(`<!-- SECTION:ARCHITECTURE -->
## 1. How Kazusa Simulates Characters (Character Brain Architecture)

Kazusa runs autonomous role-play characters on top of OpenClaw using a single-threaded brain per character rather than fixed-tick polling:

1. **Single-Threaded Brain (\`agent:<id>:brain\`) & Stream Ledgers**: Each character thinks in one OpenClaw session (\`agent:<id>:brain\`). Their task log (\`agent:<id>:tasks\`) and chat transcripts (\`agent:<id>:chat:*\`) are append-only ledgers fed back into context, never separate competing brains.
2. **Variable-Horizon Task Leases (No Fixed Polling)**: A character is always in some activity (\`start_task\` with a category, description, duration, location, and desire/state effects; extended via \`delay_task\`). Code schedules a wake-up at \`startedAt + duration\` on a deterministic virtual clock unless an interrupt arrives sooner.
3. **System-1 Perception Gate (Jev Decision Model)**: Incoming stimuli (DMs, group chats, face-to-face huddles, physical sightings) coalesce briefly and are evaluated in-process by a fast non-generative classifier (\`kazusa/jev\`) against the character's card, current task, and recent chat context. It decides \`WAKE\` (with simulated reply \`response_latency\`), \`STEER\` (interrupt ongoing turn/speech), \`QUEUE_NEXT\`, \`DEFER\` (until current activity ends), or \`IGNORE\`. Approved waiting stimuli drain in one consolidated brain turn.
4. **Brain Turn Context Assembly (\`assembleContext\`)**: Before each model call, Kazusa's context engine assembles:
   - **Stable prefix (cached)**: Character card (\`shared/wiki/characters/<id>.md\` injected via \`agent:bootstrap\` in place of \`IDENTITY.md\`/\`SOUL.md\`), \`MEMORY.md\`, \`context-conventions\`, memory instructions, and tool JSON schemas (\`kazusa-tools\`).
   - **Short-term ledger records**: Recent dialogue/task lines within \`shortTermHours\` (formatted via \`kazusa-deliveries\`).
   - **Dynamic per-turn guidance**: \`task-lifecycle\` (if no task or deadline reached) OR \`task-interrupt\` (if mid-task), plus \`in-person\` if \`inCompany === true\`.
   - **Past tool history & Current situation**: \`toolHistory\`, sim clock, current activity, whereabouts, recalled Personal Wiki notes (\`workspaces/<id>/wiki/\`), known roster, desire feelings, tracked states, and chats awaiting reply, followed by the queued stimuli.
5. **Tool-Grounded State & Sleep Consolidation**: Narrative prose never mutates world state—only deterministic tools (\`start_task\`, \`delay_task\`, \`change_state\`, \`send_message\`, \`manage_chat\`, \`remember\`, \`recall\`, \`reflect\`) update SQLite state or subjective Personal Wiki memory. Going to sleep triggers \`sleep-consolidation\`.
6. **3-Tier Skill Resolution**: Every Kazusa skill resolves in order: \`<workspace>/skills/<name>/SKILL.md\` → \`<world>/shared/skills/<name>/SKILL.md\` → \`apps/kazusa/shared/skills/<name>/SKILL.md\`. Whole-skill loaders pick the first file found; sectioned skills (\`kazusa-tools\`, \`kazusa-results\`, \`kazusa-deliveries\`, \`sleep-consolidation\`) fall back section-by-section (\`## <section>\`).
`);

  chunks.push(`<!-- SECTION:SHARED_SKILLS -->
## 2. Shared Character & Decision Skills (${skills.length} skills)

Each skill below includes when and how it enters the character's brain (or System-1 Jev gate), whether the live world (\`apps/kazusa/world/shared/skills/\`) overrides it, and the skill contents.

${skills.map(formatSkillBlock).join("\n")}`);

  if (manifest) {
    chunks.push(`<!-- SECTION:MANIFEST -->
## 3. Corpus Manifest (\`manifest.json\`)

\`\`\`json
${JSON.stringify(manifest, null, 2)}
\`\`\`
`);
  }

  if (reportMd) {
    chunks.push(`<!-- SECTION:ANALYSIS_REPORT -->
## 4. Pre-Computed Lexical & Drift Report (\`analysis/report.md\`)

${reportMd.trim()}
`);
  }

  if (metricsJson) {
    chunks.push(`<!-- SECTION:ANALYSIS_METRICS -->
## 5. Pre-Computed Metrics (\`analysis/metrics.json\`)

\`\`\`json
${JSON.stringify(metricsJson, null, 2)}
\`\`\`
`);
  }

  if (profiles.length > 0) {
    chunks.push(`<!-- SECTION:CHARACTER_PROFILES -->
## 6. Per-Character Profiles (${profiles.length} characters, sorted by \`totalSent\` desc)

\`\`\`json
${JSON.stringify(profiles, null, 2)}
\`\`\`
`);
  }

  if (orderedChats.length > 0) {
    chunks.push(`<!-- SECTION:CHATS_INDEX -->
## 7. Chats Index (${orderedChats.length} chats)

\`\`\`json
${JSON.stringify(orderedChats, null, 2)}
\`\`\`
`);
  }

  chunks.push(`<!-- SECTION:TRANSCRIPTS -->
## 8. Full Chat Transcripts (${orderedChats.length} conversations)
`);

  let includedChats = 0;
  let totalTranscriptMessages = 0;
  for (const chat of orderedChats) {
    const filePath = path.join(inDir, chat.file);
    if (!existsSync(filePath)) {
      console.warn(`Warning: missing chat file referenced in index: ${chat.file}`);
      continue;
    }
    const content = readFileSync(filePath, "utf8").trimEnd();
    const attrs = [
      `path="${escapeAttr(chat.file)}"`,
      `kind="${escapeAttr(chat.kind)}"`,
      ...(chat.chatId ? [`chatId="${escapeAttr(chat.chatId)}"`] : []),
      ...(chat.placeId ? [`placeId="${escapeAttr(chat.placeId)}"`] : []),
      ...(chat.messages != null ? [`messages="${chat.messages}"`] : []),
    ].join(" ");

    chunks.push(`<!-- CHAT_START ${attrs} -->
${content}
<!-- CHAT_END -->
`);
    includedChats++;
    totalTranscriptMessages += chat.messages ?? 0;
  }

  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, chunks.join("\n"));

  const bytes = statSync(outFile).size;
  const mb = (bytes / (1024 * 1024)).toFixed(2);
  console.log(`Bundle written to ${outFile}`);
  console.log(
    JSON.stringify(
      {
        outFile,
        bytes,
        sizeMB: Number(mb),
        skillsIncluded: skills.length,
        worldSkillOverrides: skills.filter((s) => s.worldContent !== null).map((s) => s.name),
        includedChats,
        totalTranscriptMessages,
        characterProfiles: profiles.length,
        hasManifest: Boolean(manifest),
        hasAnalysisReport: Boolean(reportMd),
        hasAnalysisMetrics: Boolean(metricsJson),
      },
      null,
      2,
    ),
  );
}

main();
