/**
 * Pure projection of captured character evidence into a roleplay-first request.
 * No OpenClaw imports, source mutation, inferred feelings, or tool execution.
 */
export function readableId(id) {
  if (id === "you") return "You";
  return id
    .replace(/^user:/u, "")
    .split(/[-_]/u)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function cleanText(source) {
  return source
    .replace(/^---\r?\n(?=[a-zA-Z_-]+:)[\s\S]*?\r?\n---\s*/gmu, "")
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/^Known by:.*\n?/gmu, "")
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu,
      (_all, id, label) => label ?? readableId(id),
    )
    .replace(/\[face=([^\]]+)\]/gu, "($1)")
    .replace(/\[sticker=([^\]]+)\]/gu, "(sends a $1 sticker)")
    .replace(/([^\n`]+) `([^`]+)`/gu, (_all, text) => text)
    .replace(/`([^`]+)`/gu, (_all, value) => readableId(value))
    .replace(/^#{1,6} (?:SOUL|IDENTITY|MEMORY)\.md\s*$/gmu, "")
    .replace(/^\[([^\]\n]+)\]/gmu, (_all, label) => {
      const [who, ...rest] = label.split(" ");
      if (who.includes("-") || who.startsWith("user:") || who === "you")
        return `${readableId(who)}${rest.length ? `, ${rest.join(" ")}` : ""}:`;
      return `${label}:`;
    })
    .replace(/\[HARD_BLOCK\]/gu, "Fixed commitment:")
    .replace(/\[SOFT_GOAL\]/gu, "Flexible plan:")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function between(source, start, end) {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`Capture has no ${start}`);
  const after = from + start.length;
  const to = source.indexOf(end, after);
  if (to < 0) throw new Error(`Capture has no ${end} after ${start}`);
  return source.slice(after, to).trim();
}

function situations(source) {
  const pieces = new Map();
  for (const match of source.matchAll(
    /^### ([^\n]+)\n([\s\S]*?)(?=^### |$(?![\s\S]))/gmu,
  ))
    pieces.set(match[1], match[2].trim());
  return pieces;
}

export function roleplayRequest(body, template) {
  if (!Array.isArray(body.messages) || !Array.isArray(body.tools))
    throw new Error("Expected a complete chat-completions capture with tools.");
  if (
    body.messages.some((message) => !["system", "user"].includes(message.role))
  )
    throw new Error(
      "Select an initial model call, not an in-flight tool loop.",
    );
  const system = body.messages.find(
    (message) => message.role === "system",
  )?.content;
  if (typeof system !== "string")
    throw new Error("Missing textual system prompt.");
  const soul = between(system, "## SOUL.md", "## IDENTITY.md");
  const identity = between(system, "## IDENTITY.md", "## MEMORY.md");
  const rawMemory = system.slice(
    system.indexOf("## MEMORY.md") + "## MEMORY.md".length,
  );
  const memory = rawMemory.split(
    /<!-- \/openclaw:attempt:STABLE -->|# Kazusa Character Perspective/u,
  )[0];
  const name = /^# ([^\n]+)/mu.exec(soul)?.[1];
  if (!name) throw new Error("Missing character name.");
  const userTexts = body.messages
    .filter((message) => message.role === "user")
    .map((message) => message.content);
  if (userTexts.some((text) => typeof text !== "string"))
    throw new Error("Text-only capture required.");
  const situation = userTexts.find((text) =>
    /^\[[^\]\n]+\] Current simulation time\n/u.test(text),
  );
  if (!situation) throw new Error("Missing current situation.");
  const state = situations(situation);
  const history = userTexts.find((text) =>
    text.includes("What you remember of the last while"),
  );
  const stimulus = [...userTexts].reverse().find((text) => text.trim());
  if (!stimulus || stimulus === situation)
    throw new Error("Missing incoming stimulus.");
  const stamp = /^\[([^\]]+)\]/u.exec(situation)?.[1];
  // IDs remain available for tools, but do not have to interrupt the scene text.
  const routes = [
    ...new Set(
      [
        ...[history ?? "", situation, stimulus]
          .join("\n")
          .matchAll(/chat:(?:direct|group|huddle):[a-zA-Z0-9:_-]+/gu),
        ...situation.matchAll(/`([^`\n]+)`/gu),
      ].map((match) => (match[1] ?? match[0]).replace(/:$/u, "")),
    ),
  ];
  const location = (state.get("Where you are") ?? "").split(
    /\n(?:Around you|Places you know):/u,
  )[0];
  const feeling = [state.get("How you feel"), state.get("Your state")]
    .filter(Boolean)
    .map((text) => text.split(/\n\n/u)[0])
    .join("\n");
  const current = [
    stamp && `It is ${stamp}.`,
    feeling && `Your body and mood\n${cleanText(feeling)}`,
    location && `Your surroundings\n${cleanText(location)}`,
    state.get("Current activity") &&
      `What you are doing\n${cleanText(state.get("Current activity"))}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const recollections = ["On your mind", "People you know"]
    .flatMap((key) =>
      state.has(key) ? [`${key}\n${cleanText(state.get(key))}`] : [],
    )
    .join("\n\n");
  const historyText = history
    ? cleanText(history)
        .replace(/^(?:[^\n]+: )?What you remember of the last while\s*/u, "")
        .replace(/^### (chat:[^\n]+)/gmu, "Conversation ($1)")
    : "";
  const incoming = cleanText(
    stimulus.replace(/\n\n\(Speak only[\s\S]*$/u, ""),
  ).replace(/^- \[([^\]\n]+)\] \(chat:[^)]+\):/gmu, "$1:");
  const character = `${cleanText(soul)}\n\n${cleanText(identity).replace(new RegExp(`^# ${name}\\n`, "u"), "")}`;
  const messages = [
    {
      role: "system",
      content: `${template.trim().replace("{name}", name)}\n\nYour background\n\n${character}\n\nYour lasting memories and plans\n\n${cleanText(memory)}`,
    },
    { role: "user", content: current },
    ...(recollections ? [{ role: "user", content: recollections }] : []),
    ...(historyText
      ? [{ role: "user", content: `What you remember\n\n${historyText}` }]
      : []),
    {
      role: "user",
      content: `Tool routing references\n${routes.join("\n")}\n\nKnown destinations and travel times\n${cleanText(
        (state.get("Where you are") ?? "")
          .split(/\n(?=Around you:|Places you know:)/u)
          .slice(1)
          .join("\n"),
      )}`,
    },
    { role: "user", content: `What just happened\n\n${incoming}` },
  ];
  for (const message of messages)
    if (
      /<!--|Known by:|\[\[|Current model identity|openclaw:|## (?:SOUL|IDENTITY|MEMORY)\.md/u.test(
        message.content,
      )
    )
      throw new Error("Unexpected host/source metadata in clean prompt.");
  return { name, body: { ...body, messages } };
}
