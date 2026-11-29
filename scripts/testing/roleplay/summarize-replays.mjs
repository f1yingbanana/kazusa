/** Make the captured native replays readable without discarding raw evidence. */
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const source = path.resolve("exports/roleplay-v3-evaluation");
const out = path.resolve(
  process.argv[2] ?? "exports/roleplay-native-tools-replay",
);
const specs = JSON.parse(
  await readFile(path.join(source, "cases.json"), "utf8"),
);
const index = [];
for (const spec of specs) {
  const dir = path.join(out, spec.id);
  let result;
  try {
    result = JSON.parse(await readFile(path.join(dir, "result.json"), "utf8"));
  } catch {
    continue;
  }
  if (!result.nativeModelResponded) continue;
  const fixture = JSON.parse(
    await readFile(path.join(source, "fixtures", spec.id + ".json"), "utf8"),
  );
  const turns = [];
  const files = (await readdir(dir))
    .filter((n) => /^turn-\d+\.response\.sse$/u.test(n))
    .sort();
  for (const file of files) {
    const raw = await readFile(path.join(dir, file), "utf8");
    const message = { content: "", reasoning: "", toolCalls: [] };
    let usage, finishReason;
    const calls = new Map();
    for (const line of raw.split(/\r?\n/u)) {
      if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
      const event = JSON.parse(line.slice(6));
      usage = event.usage ?? usage;
      for (const choice of event.choices ?? []) {
        if (choice.index !== 0) continue;
        const delta = choice.delta ?? {};
        message.content += delta.content ?? "";
        message.reasoning += delta.reasoning_content ?? "";
        for (const tool of delta.tool_calls ?? []) {
          const c = calls.get(tool.index) ?? {
            id: "",
            name: "",
            rawArguments: "",
          };
          c.id += tool.id ?? "";
          c.name += tool.function?.name ?? "";
          c.rawArguments += tool.function?.arguments ?? "";
          calls.set(tool.index, c);
        }
        finishReason = choice.finish_reason ?? finishReason;
      }
    }
    for (const call of calls.values()) {
      let args;
      try {
        args = JSON.parse(call.rawArguments);
      } catch {
        args = call.rawArguments;
      }
      message.toolCalls.push({ id: call.id, name: call.name, arguments: args });
    }
    const request = JSON.parse(
      await readFile(
        path.join(dir, file.replace("response.sse", "request.json")),
        "utf8",
      ),
    );
    turns.push({
      number: turns.length + 1,
      ...message,
      finishReason,
      usage,
      receivedToolResults: request.messages.filter((m) => m.role === "tool"),
    });
  }
  let nativeToolEvents = [];
  try {
    nativeToolEvents = (
      await readFile(path.join(dir, "tool-events.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(JSON.parse);
  } catch {}
  const firstRequest = JSON.parse(
    await readFile(path.join(dir, "turn-01.request.json"), "utf8"),
  );
  const sizes = firstRequest.messages.map((m, i) => ({
    index: i,
    role: m.role,
    chars:
      typeof m.content === "string"
        ? m.content.length
        : JSON.stringify(m.content).length,
    starts: (typeof m.content === "string"
      ? m.content
      : JSON.stringify(m.content)
    ).slice(0, 120),
  }));
  const runtimeLog = await readFile(path.join(dir, "runtime.log"), "utf8");
  const nativeStop = /Brain run [^\n]+ stopped: ([^\n]+)/u.exec(
    runtimeLog,
  )?.[1];
  const termination = nativeStop
    ? `native budget stop: ${nativeStop}`
    : turns.at(-1)?.content.trim() === "NO_REPLY"
      ? "NO_REPLY"
      : "host returned without a captured NO_REPLY";
  const summary = {
    id: spec.id,
    kind: spec.kind,
    source: fixture.source,
    result,
    termination,
    promptParts: sizes,
    turns,
    nativeToolEvents,
    baseline: fixture.baseline,
  };
  await writeFile(
    path.join(dir, "turns.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  let md = `# ${spec.id}\n\nActual DeepSeek output through the native host; raw requests and SSE remain alongside this file.\n\n`;
  for (const turn of turns) {
    md += `## Model call ${turn.number}\n\n`;
    if (turn.receivedToolResults.length)
      md += `Tool results visible on this call:\n\n\`\`\`json\n${JSON.stringify(turn.receivedToolResults, null, 2)}\n\`\`\`\n\n`;
    if (turn.reasoning)
      md += `Provider-returned reasoning:\n\n${turn.reasoning}\n\n`;
    if (turn.toolCalls.length)
      md += `Requested tools:\n\n\`\`\`json\n${JSON.stringify(turn.toolCalls, null, 2)}\n\`\`\`\n\n`;
    if (turn.content) md += `Final text: ${turn.content}\n\n`;
  }
  md += `## Native executed tool results\n\n\`\`\`json\n${JSON.stringify(nativeToolEvents, null, 2)}\n\`\`\`\n\n## Original v2 tool trace\n\n\`\`\`json\n${JSON.stringify(fixture.baseline, null, 2)}\n\`\`\`\n`;
  await writeFile(path.join(dir, "turns.md"), md);
  index.push({
    id: spec.id,
    calls: turns.length,
    termination,
    promptParts: sizes,
    historyChars:
      sizes.find((part) => part.starts.startsWith("What you remember"))
        ?.chars ?? 0,
    totalMessageChars: sizes.reduce((n, part) => n + part.chars, 0),
    actions: turns.map((t) => ({
      number: t.number,
      toolCalls: t.toolCalls,
      content: t.content,
    })),
    nativeToolEvents,
  });
  console.log(
    spec.id,
    `${turns.length} model calls; ${nativeToolEvents.length} tool executions; ${nativeToolEvents.filter((e) => e.error).length} errors`,
  );
}
await writeFile(
  path.join(out, "results-summary.json"),
  JSON.stringify(index, null, 2) + "\n",
);
