// Replays real nights offline: each character's bedtime context, their
// `start_task` call and the night offer, then a model goes over the day with
// `reflect` and `remember`, applied by the plugin's own page functions to
// copies of the pages as they were before that night. Nothing touches a world.
//
// Usage, from the repo root, with the world whose auth profiles hold the model
// key:
//   OPENCLAW_STATE_DIR=<world>/.state OPENCLAW_CONFIG_PATH=<world>/openclaw.json \
//   node tools/quality/labs/night-replay/replay.mts <nights> <out>
//     [--variant variant.json] [--only id,id] [--repeats N]
//
// <nights> holds `extract.py`'s files. A variant overrides tool and result
// texts (`tools`, `results`: section name → text) and the night offer's
// opening (`night`), to try wording before it ships. The model is
// KAZUSA_NIGHT_MODEL on KAZUSA_NIGHT_PROVIDER at KAZUSA_NIGHT_URL (an
// OpenAI-compatible endpoint; default Gemma 4 31B on Venice).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const SRC = new URL(
  "../../../../apps/kazusa/plugins/kazusa/src/",
  import.meta.url,
);
const SKILLS = new URL(
  "../../../../apps/kazusa/shared/skills/",
  import.meta.url,
);
const { withViewEdit, withSection, withField, withNote } = await import(
  new URL("memory/writes.ts", SRC).href
);
const { parsePage } = await import(new URL("memory/page.ts", SRC).href);
const { skillSections } = await import(new URL("skill-text.ts", SRC).href);
const { resolveApiKeyForProvider } =
  await import("openclaw/plugin-sdk/agent-runtime");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    variant: { type: "string" },
    only: { type: "string" },
    repeats: { type: "string", default: "1" },
  },
});
const [nightsDir, outDir] = positionals;
if (!nightsDir || !outDir) {
  console.error(
    "Usage: replay.mts <nights> <out> [--variant f.json] [--only ids] [--repeats N]",
  );
  process.exit(2);
}
const PROVIDER = process.env.KAZUSA_NIGHT_PROVIDER ?? "venice";
const URL_BASE = process.env.KAZUSA_NIGHT_URL ?? "https://api.venice.ai/api/v1";
const MODEL = process.env.KAZUSA_NIGHT_MODEL ?? "google-gemma-4-31b-it";
mkdirSync(outDir, { recursive: true });
const key = (await resolveApiKeyForProvider({ provider: PROVIDER }))?.apiKey;
if (!key) throw new Error(`No ${PROVIDER} key in this world's auth profiles.`);

const sections = (skill: string): Map<string, string> =>
  skillSections(readFileSync(new URL(`${skill}/SKILL.md`, SKILLS), "utf8"));
const tools = sections("kazusa-tools");
const results = sections("kazusa-results");
const VARIANT = values.variant
  ? JSON.parse(readFileSync(values.variant, "utf8"))
  : undefined;
const say = (name: string, vars: Record<string, string> = {}): string =>
  (VARIANT?.results?.[name] ?? results.get(name) ?? name).replace(
    /\{(\w+)\}/g,
    (_: string, k: string) => vars[k] ?? "",
  );
const desc = (name: string): string =>
  VARIANT?.tools?.[name] ?? tools.get(name) ?? "";
const str = (name: string) => ({ type: "string", description: desc(name) });
const list = (name: string) => ({
  type: "array",
  items: { type: "string" },
  description: desc(name),
});
const TOOLS = [
  {
    type: "function",
    function: {
      name: "reflect",
      description: desc("reflect"),
      parameters: {
        type: "object",
        properties: {
          about: str("reflect.about"),
          view: str("reflect.view"),
          add: str("reflect.add"),
          replace: str("reflect.replace"),
          with: str("reflect.with"),
          summary: str("reflect.summary"),
          relation: str("reflect.relation"),
          openThreads: list("reflect.openThreads"),
          theyThinkOfMe: str("reflect.theyThinkOfMe"),
          goals: list("reflect.goals"),
          dream: str("reflect.dream"),
        },
        required: ["about"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "remember",
      description: desc("remember"),
      parameters: {
        type: "object",
        properties: {
          about: str("remember.about"),
          note: str("remember.note"),
          source: str("remember.source"),
          certainty: str("remember.certainty"),
        },
        required: ["about", "note"],
        additionalProperties: false,
      },
    },
  },
];

type Json = Record<string, any>;
const text = (content: unknown): string =>
  typeof content === "string"
    ? content
    : (content as Json[]).map((part) => part.text ?? "").join("");
const norm = (s: string): string =>
  s
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim();
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

async function chat(messages: Json[]): Promise<Json> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${URL_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        tools: TOOLS,
        reasoning_effort: "low",
      }),
    });
    if (r.ok) return (await r.json()).choices[0].message;
    const body = await r.text();
    if (r.status < 500 && r.status !== 429)
      throw new Error(`${r.status} ${body.slice(0, 400)}`);
    await new Promise((done) => setTimeout(done, 3000 * (attempt + 1)));
  }
  throw new Error(`${PROVIDER} kept failing`);
}

/** The night offer, with a variant's opening in place of the shipped one. */
function offerFor(original: string): string {
  if (!VARIANT?.night) return original;
  const start = original.indexOf("Before sleep takes you");
  const pages = original.indexOf("Your existing memory entries");
  return start >= 0 && pages > start
    ? `${original.slice(0, start)}${VARIANT.night.trim()}\n\n${original.slice(pages)}`
    : original;
}

async function replay(file: string, round: number) {
  const night = JSON.parse(readFileSync(`${nightsDir}/${file}`, "utf8"));
  const pages = new Map<string, string>();
  for (const [rel, raw] of Object.entries(
    night.preimages as Record<string, string | null>,
  ))
    if (raw && rel.startsWith("wiki/") && !rel.includes("/days/"))
      pages.set(rel, raw);
  const pageOf = (rel: string, raw: string) =>
    parsePage(raw, rel.replace(/^wiki\//, ""));
  const find = (about: string): string | undefined => {
    const a = norm(about);
    for (const [rel, raw] of pages) {
      const id = rel.split("/").pop()!.replace(/\.md$/, "");
      const page = pageOf(rel, raw);
      if (
        norm(id) === a ||
        norm(id.replace(/-/g, " ")) === a ||
        norm(page.name) === a ||
        page.aliases?.some((alias: string) => norm(alias) === a) ||
        norm(page.name).split(" ")[0] === a
      )
        return rel;
    }
    return undefined;
  };
  const call = night.call.content.find(
    (part: Json) => part.type === "toolCall",
  );
  const messages: Json[] = [
    { role: "system", content: night.system },
    ...night.messages.map((m: Json) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: text(m.content),
    })),
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: call.id,
          type: "function",
          function: {
            name: "start_task",
            arguments: JSON.stringify(call.arguments),
          },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: call.id,
      content: offerFor(text(night.offer.content)),
    },
  ];
  const log: Json[] = [];
  const day = { today: "", me: [] as string[] };
  for (let step = 0; step < 6; step++) {
    const m = await chat(messages);
    messages.push({
      role: "assistant",
      content: m.content ?? "",
      ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}),
    });
    log.push({ step, text: m.content });
    if (!m.tool_calls?.length) break;
    for (const tc of m.tool_calls) {
      let args: Json = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = { _raw: tc.function.arguments };
      }
      const about = String(args.about ?? "");
      let out: string;
      if (tc.function.name === "remember") {
        const rel = find(about);
        if (rel)
          pages.set(
            rel,
            withNote(pages.get(rel)!, {
              date: "2026-01-01",
              source: args.source ?? "seen it",
              certainty: args.certainty ?? "sure",
              text: String(args.note ?? ""),
            }),
          );
        out = rel ? "Noted." : `Noted, under a new page for ${about}.`;
      } else if (tc.function.name === "reflect") {
        const a = about.toLowerCase();
        const rel = find(about);
        if (a === "today") {
          day.today = String(args.view ?? "");
          out = say("reflect-day");
        } else if (a === "me") {
          day.me.push(JSON.stringify(args));
          out = say("reflect-self");
        } else if (!rel) out = `Nothing kept under ${about} yet.`;
        else {
          let raw = pages.get(rel)!;
          const name = pageOf(rel, raw).name;
          if (args.summary)
            raw = withField(raw, "summary", JSON.stringify(args.summary));
          if (args.relation)
            raw = withField(raw, "relation", JSON.stringify(args.relation));
          let missing: string | undefined;
          if (args.add || args.replace) {
            const edited = withViewEdit(raw, {
              ...(args.add ? { add: args.add } : {}),
              ...(args.replace ? { replace: args.replace } : {}),
              ...(args.with !== undefined ? { with: args.with } : {}),
            });
            raw = edited.raw;
            missing = edited.missing;
          }
          if (args.theyThinkOfMe)
            raw = withSection(raw, "What they think of me", args.theyThinkOfMe);
          if (args.openThreads)
            raw = withSection(
              raw,
              "Open threads",
              args.openThreads.map((t: string) => `- ${t}`).join("\n"),
            );
          pages.set(rel, raw);
          out =
            missing === "thread"
              ? say("reflect-replace-thread", { name })
              : missing === "note"
                ? say("reflect-replace-note", { name })
                : missing === "line"
                  ? say("reflect-replace-missing", { name, line: args.replace })
                  : missing === "with"
                    ? say("reflect-replace-with", { name })
                    : args.view && !args.add && !args.replace
                      ? say("reflect-view-kept", { name })
                      : say("reflect-kept", { name });
        }
      } else
        out = `${tc.function.name} isn't something you do while falling asleep.`;
      log.push({ tool: tc.function.name, args, result: out });
      messages.push({ role: "tool", tool_call_id: tc.id, content: out });
    }
  }
  // Each view as it was, as the replay left it, and as the real night left it.
  const changed: Json[] = [];
  for (const [rel, before] of Object.entries(
    night.preimages as Record<string, string | null>,
  )) {
    if (!before || !pages.has(rel) || pages.get(rel) === before) continue;
    const was = pageOf(rel, before).lead.trim();
    const now = pageOf(rel, pages.get(rel)!).lead.trim();
    const live = night.postimages?.[rel]
      ? pageOf(rel, night.postimages[rel]).lead.trim()
      : undefined;
    changed.push({
      page: rel,
      before_words: words(was),
      after_words: words(now),
      live_words: live === undefined ? null : words(live),
      before: was,
      after: now,
    });
  }
  writeFileSync(
    `${outDir}/${night.agent}.r${round}.json`,
    JSON.stringify(
      { agent: night.agent, model: MODEL, log, pages: changed, ...day },
      null,
      1,
    ),
  );
  return {
    agent: night.agent,
    pages: changed.map(
      (p) =>
        `${p.page.split("/").pop()} ${p.before_words}→${p.after_words} (live ${p.live_words ?? "–"})`,
    ),
  };
}

const only = values.only?.split(",");
const files = readdirSync(nightsDir).filter(
  (f) =>
    f.endsWith(".json") && (!only || only.includes(f.replace(/\.json$/, ""))),
);
for (let round = 0; round < Number(values.repeats); round++) {
  const done = await Promise.all(
    files.map((f) =>
      replay(f, round).catch((e) => ({
        agent: f,
        error: String(e).slice(0, 300),
      })),
    ),
  );
  for (const result of done) console.log(JSON.stringify(result));
}
