/** Export the exact production-assembler inputs before provider approval. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assembleContext } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/context-engine.ts";
import { CONTEXT_ENGINE_CONFIG } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/config.ts";
import { createSkillLoader } from "../../../apps/kazusa/plugins/kazusa/src/context-engine/skill-loader.ts";
import { bundledSkillText } from "../../../apps/kazusa/plugins/kazusa/src/skill-text.ts";
const repo = path.resolve(import.meta.dirname, "../../.."),
  source = path.join(repo, "exports/roleplay-v3-evaluation"),
  out = path.join(repo, "exports/roleplay-native-tools-replay");
const specs = JSON.parse(
  await readFile(path.join(source, "cases.json"), "utf8"),
);
const example = JSON.parse(
  await readFile(
    path.join(out, "hibiki-idle.fake/turn-01.request.json"),
    "utf8",
  ),
);
const text = bundledSkillText();
const loader = createSkillLoader({ worldDir: path.join(out, "no-overrides") });
const index = [];
for (const s of specs) {
  const f = JSON.parse(
    await readFile(path.join(source, "fixtures", s.id + ".json"), "utf8"),
  );
  const target = path.join(out, s.id);
  await mkdir(target, { recursive: true });
  const name = (id) => f.names[id] ?? f.names[id?.replace(/^user:/u, "")];
  const prompt =
    f.prompt +
    (f.prompt.includes("(chat:")
      ? "\n\n" + text("kazusa-deliveries#before-replying")
      : "");
  const context = await assembleContext({
    ...f,
    agentId: f.agent,
    run: {
      sessionId: f.id,
      sessionKey: `agent:${f.agent}:brain`,
      messages: [],
      prompt,
      tokenBudget: 120000,
      availableTools: new Set(example.tools.map((tool) => tool.function.name)),
    },
    pageName: name,
    config: CONTEXT_ENGINE_CONFIG.parse({}),
    skillLoader: loader,
  });
  const request = {
    ...example,
    messages: [
      { role: "system", content: context.systemPrompt },
      ...context.messages.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: prompt },
    ],
  };
  await writeFile(
    path.join(target, "prepared.request.json"),
    JSON.stringify(request, null, 2) + "\n",
  );
  await writeFile(
    path.join(target, "prepared.prompt.md"),
    `# ${s.id}: prepared full prompt\n\nProduction assembler output for the frozen v2 case. This is a local preparation, not evidence of a model run. Tool schemas were captured from the native host.\n\n` +
      request.messages
        .map((m) => `===== ${m.role.toUpperCase()} =====\n${m.content}`)
        .join("\n\n") +
      "\n\n===== TOOLS =====\n" +
      JSON.stringify(request.tools, null, 2) +
      "\n",
  );
  const counts = request.messages.map((m) => ({
    role: m.role,
    chars: m.content.length,
  }));
  index.push({
    id: s.id,
    kind: s.kind,
    character: name(f.agent),
    simTime: f.source.simTime,
    source: f.source,
    parts: counts,
    totalMessageChars: counts.reduce((n, m) => n + m.chars, 0),
  });
  console.log(s.id, index.at(-1).totalMessageChars, "characters");
}
await writeFile(
  path.join(out, "prepared-manifest.json"),
  JSON.stringify(
    {
      provider: "https://api.isoquant.ai/v1/chat/completions",
      model: example.model,
      inference: {
        reasoning_effort: example.reasoning_effort,
        max_completion_tokens: example.max_completion_tokens,
      },
      status:
        "prepared locally; this preview does not record authorization or model completion",
      cases: index,
    },
    null,
    2,
  ) + "\n",
);
