// The speech tools as a checkout's code and skills word them, with the
// character's stickers and faces left as @@STICKERS@@ and @@FACES@@ for
// variant.py to fill from each recorded prompt.
// Usage: node render-tools.mjs <checkout root> [maxBubbles] > tools.json
const root = process.argv[2];
const max = Number(process.argv[3] ?? 15);
const { z } = await import(`${root}/node_modules/zod/index.js`);
const skills = await import(`${root}/apps/kazusa/plugins/kazusa/src/skill-text.ts`);
const conv = await import(
  `${root}/apps/kazusa/plugins/kazusa/src/messaging/conversations.ts`
);
const text = skills.bundledSkillText();
const made = (schema) => (typeof schema === "function" ? schema(max) : schema);
const tool = (name, schema, values) =>
  skills.describeTool(text, { name, parameters: z.toJSONSchema(made(schema)) }, values);
process.stdout.write(
  JSON.stringify([
    tool("send_message", conv.sendMessageSchema, {
      maxBubbles: max,
      stickers: "@@STICKERS@@",
    }),
    tool("speak", conv.speakSchema, { maxBubbles: max, faces: "@@FACES@@" }),
  ]),
);
