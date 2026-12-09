import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { isOutsider } from "../identity.ts";
import { PICTURE_NAME } from "../pictures.ts";

export const AGENT_ID = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]*$/)
  .max(128);

export const PARTICIPANT_ID = z
  .string()
  .regex(/^(?:user:|guest:)?[a-z0-9][a-z0-9_-]*$/, {
    // A model reads this back: say what an ID looks like, not the pattern.
    message:
      "Not someone's ID. Use the ID in backticks next to their name, like `aru-rikuhachima`.",
  })
  .max(128);

export const CHAT_SESSION = z
  .string()
  .max(512)
  .regex(
    /^(?:agent:(?:user:)?[a-z0-9][a-z0-9_-]*:)?chat:(?:direct|group|huddle):(?:user:)?[a-z0-9][a-z0-9_-]*$/,
    {
      message:
        "Not a chat's address. Use one as shown, like `chat:group:abc123` or `chat:direct:aru-rikuhachima`.",
    },
  );
export const TYPING = z.strictObject({
  sessionKey: CHAT_SESSION,
  isTyping: z.boolean(),
});
const MEMBERS = z
  .array(PARTICIPANT_ID)
  .min(1)
  .max(99)
  .refine(
    (members) => new Set(members).size === members.length,
    "Members must be distinct.",
  );
const TITLE = z.string().trim().min(1).max(160);

const CHAT_TARGET = z.strictObject({
  aloud: z.boolean().optional(),
  sessionKey: CHAT_SESSION.optional(),
  members: MEMBERS.optional(),
  title: TITLE.nullable().optional(),
});
const HAS_TARGET = [
  // Said aloud with no one named: in the conversation they're in here, or to
  // themselves.
  (params: z.infer<typeof CHAT_TARGET>) =>
    Boolean(params.sessionKey) ||
    Boolean(params.members) ||
    params.aloud === true,
  { message: "Supply either a sessionKey or members for a chat." },
] as const;
const TEXT = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => text.trim().length > 0);

/** What a message is: words, or something done where others can see it. */
export const MESSAGE_TYPE = z.enum(["speech", "action"]);
/** ...or, sent by a character, a sticker from its own set. */
const DELIVERED_TYPE = z.enum(["speech", "action", "sticker"]);
export type MessageType = z.infer<typeof DELIVERED_TYPE>;

/** A sent sticker: its name in the sender's set and that file's version. */
export const STICKER_REF = z.strictObject({
  name: PICTURE_NAME,
  v: z
    .string()
    .regex(/^[a-z0-9]+$/)
    .max(16),
});
export type StickerRef = z.infer<typeof STICKER_REF>;

/**
 * The face a line was said with, face to face only (§6.3): the picture's name
 * in the speaker's portrait set, and what everyone reads of it (`faceTag`), set
 * only when it changed from that speaker's previous face.
 */
export const FACE_REF = z.strictObject({
  name: PICTURE_NAME,
  seen: z.string().trim().min(1).max(4_000).optional(),
});
export type FaceRef = z.infer<typeof FACE_REF>;

const TEXT_BUBBLE = z.strictObject({
  text: TEXT(4_000),
  type: MESSAGE_TYPE.optional(),
});
/** A bubble as the speaker sends it, its face (if any) already resolved. */
const SAID_BUBBLE = TEXT_BUBBLE.extend({ face: FACE_REF.optional() });
/** A sticker as delivered: what everyone reads, frozen when it is sent. */
const STICKER_BUBBLE = z.strictObject({
  text: TEXT(4_000),
  type: z.literal("sticker"),
  sticker: STICKER_REF,
});
/**
 * One bubble as a plain string (speech), with its type, or a sticker resolved
 * from the sender's set.
 */
export type Bubble =
  | string
  | z.infer<typeof TEXT_BUBBLE>
  | z.infer<typeof SAID_BUBBLE>
  | z.infer<typeof STICKER_BUBBLE>;

/** Absolute ceiling; the tool offers `messaging.maxBubbles`. */
const MAX_BUBBLES = 32;

/**
 * The `send_message` tool's arguments, with at most `maxBubbles` bubbles, each
 * plain text. There is nothing else to fill in: a sticker is written into the
 * text the way every character reads it (`written`, `readAs`), and the field's
 * wording lists which stickers this character has. A field beside the text was
 * filled as well as the text (2026-11-13). It only ever writes into a chat: one
 * is started by `create_group`, so the address is always required (an optional
 * one was left out on 41% of follow-up sends, 2026-11-05). What is said in
 * person is `speak`'s.
 */
export const sendMessageSchema = (maxBubbles: number) =>
  z.strictObject({
    sessionKey: CHAT_SESSION,
    messages: z.array(TEXT(4_000)).min(1).max(maxBubbles),
  });

/** Gemma's own quote token, leaked into an argument by the provider's parser. */
const LEAKED_QUOTE = '<|"|>';

/**
 * Speech arguments as a model meant them. Gemma 4 on Venice sometimes emits a
 * line's leading `[face=angry]` as a nested array (`[["face=angry"], "Line"]`)
 * and leaks its quote token into the text; the call then failed validation and
 * the character resent it until the turn ran out (v6 run, 2026-12-05). The tag
 * goes back onto the line it starts. Anything else is left for validation.
 */
export function repairSpeechArguments(args: unknown): unknown {
  if (!args || typeof args !== "object") return args;
  const { messages } = args as { messages?: unknown };
  if (
    !Array.isArray(messages) ||
    !messages.some(
      (item) =>
        Array.isArray(item) ||
        (typeof item === "string" &&
          (item.includes(LEAKED_QUOTE) ||
            item.includes("`") ||
            JSON_LIST_LINE.test(item))),
    ) &&
    !BACKTICKED.test(String((args as { sessionKey?: unknown }).sessionKey ?? ""))
  )
    return args;
  const repaired: unknown[] = [];
  let tag = "";
  for (const item of messages) {
    if (
      Array.isArray(item) &&
      item.length > 0 &&
      item.every((part) => typeof part === "string")
    ) {
      tag += `[${item.join(" ").trim()}] `;
      continue;
    }
    if (typeof item === "string") {
      repaired.push(tag + item.replaceAll(LEAKED_QUOTE, ""));
      tag = "";
      continue;
    }
    repaired.push(item);
  }
  if (tag) repaired.push(tag.trim());
  const lines = (unquoteBackticks(repaired) ?? repaired).flatMap((line) =>
    typeof line === "string" ? (unwrapJsonList(line) ?? [closeFaceTag(line)]) : [line],
  );
  const { sessionKey } = args as { sessionKey?: unknown };
  return {
    ...args,
    messages: lines,
    ...(typeof sessionKey === "string" && BACKTICKED.test(sessionKey)
      ? { sessionKey: sessionKey.replace(/^[\s`"']+|[\s`"']+$/g, "") }
      : {}),
  };
}

/** A chat address the model wrapped in backticks. */
const BACKTICKED = /^\s*`|`\s*$/;

/**
 * A line that is a JSON list of lines (`["Hi!"] ["Bye."]`): Gemma's whole
 * messages array written into one string. Delivered as typed, it rose from
 * 0.3% of lines on day 1 to 6% on day 5 of the v6 run, copied from the
 * history by more and more characters.
 */
const JSON_LIST_LINE = /^\s*\[\s*"|"\s*\]\s*,?\s*\[\s*"/;

/** The lines inside a JSON-list line, or undefined when it isn't one. */
function unwrapJsonList(line: string): string[] | undefined {
  if (!JSON_LIST_LINE.test(line)) return undefined;
  const parts = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
    .map(([, inner]) => {
      try {
        return JSON.parse(`"${inner}"`) as string;
      } catch {
        return inner;
      }
    })
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : undefined;
}

/** `[face=excited` with its bracket lost: closed again. */
function closeFaceTag(line: string): string {
  return line.replace(/^(\s*\[face=[\w-]+)(?!\])(\s|$)/, "$1]$2");
}

/**
 * Lines still wrapped after repair: refused, so the model learns the shape
 * instead of delivering markup that others then copy.
 */
export function stillWrapped(lines: readonly unknown[]): boolean {
  return lines.some(
    (line) =>
      typeof line === "string" &&
      (JSON_LIST_LINE.test(line) || /^\s*`|`\s*$/.test(line)),
  );
}

/**
 * Lines Gemma quoted with backticks instead of JSON quotes. The provider's
 * parser then splits each line at its commas and leaves the backticks in, so
 * characters' texts arrived as `"`@aru Ugh"`, `"here she goes again!!` `NO"`
 * (3.4% of lines on day 1 of the v6 run, 6.8% by day 3). The pieces go back
 * together and split again where one backtick-quoted line ends and the next
 * begins. Only when a line starts or ends with a backtick, or two meet: a
 * backtick inside a sentence is left alone.
 */
function unquoteBackticks(messages: readonly unknown[]): string[] | undefined {
  if (!messages.every((item) => typeof item === "string")) return undefined;
  const lines = messages;
  if (
    !lines.some(
      (line) =>
        /^\s*`/.test(line) || /`\s*$/.test(line) || BACKTICK_SEAM.test(line),
    )
  )
    return undefined;
  const parts = lines
    .join(", ")
    // A swallowed argument after the last line: `...`],sessionKey:"
    .replace(/`?\]\s*,\s*[A-Za-z]+\s*:\s*"?\s*$/, "")
    .split(BACKTICK_SEAM)
    .map((part) => part.replace(/^\s*`+|`+\s*$/g, "").trim())
    .filter(Boolean);
  return parts.length ? parts : undefined;
}

/** Where one backtick-quoted line ends and the next begins. */
const BACKTICK_SEAM = /`\s*,?\s*`/;

/**
 * The `speak` tool's arguments: lines said aloud where the speaker is, an
 * action or a face written into a line as `send_message`'s sticker is, and who
 * they turn to. Nobody named: the conversation they are in, or none. One person
 * talks in one conversation at a time, so there is no address: texting and
 * talking shared `send_message` and its addresses, and characters wrote
 * in-person scenes into their group texts (2026-12-02, 7-11% of chat lines).
 */
export const speakSchema = (maxBubbles: number) =>
  z.strictObject({
    messages: z.array(TEXT(4_000)).min(1).max(maxBubbles),
    // An empty list is no `to`: models send `[]` for "nobody in particular".
    to: z
      .array(PARTICIPANT_ID)
      .max(99)
      .refine(
        (members) => new Set(members).size === members.length,
        "Members must be distinct.",
      )
      .optional(),
  });
/** A paced multi-bubble send; the host adapter supplies its identity. */
export const SPEECH_REQUEST = CHAT_TARGET.extend({
  messages: z
    .array(z.union([TEXT(4_000), SAID_BUBBLE, STICKER_BUBBLE]))
    .min(1)
    .max(MAX_BUBBLES),
  requestId: z.string().trim().min(1).max(128),
}).refine(...HAS_TARGET);

/** A bubble's words and type, its sticker if it is one, and its face. */
export function bubbleOf(bubble: Bubble): {
  readonly text: string;
  readonly type: MessageType;
  readonly sticker?: StickerRef;
  readonly face?: FaceRef;
} {
  if (typeof bubble === "string") return { text: bubble, type: "speech" };
  if (bubble.type === "sticker") return bubble;
  return {
    text: bubble.text,
    type: bubble.type ?? "speech",
    ...("face" in bubble && bubble.face ? { face: bubble.face } : {}),
  };
}

/**
 * A bubble that opens and closes with one asterisk: `*sets the bag down*`.
 * Asterisks inside are part of what is done; `**bold**` is not an action.
 */
const ACTION = /^\*(?![\s*])(.+)(?<![\s*])\*$/s;
/** `[face=annoyed]` at the start of a bubble. */
const FACE = /^\[face=([^\][]+)\]\s*/;
/** A bubble that is only `[sticker=maid-happy]`. */
const STICKER = /^\[sticker=([^\][]+)\]$/;

/** A whole tag wrapped in backticks, as if it were code. */
const TICKED_TAG = /`\[(face|sticker)=([^\]`[]+)\]`/g;
/**
 * A tag as Gemma 4 sometimes writes it: unclosed, perhaps in a backtick. Only a
 * one-word name with no `]` after it: `[face=wide eyed]` is whole already.
 */
const LOOSE_TAG = /`?\[(face|sticker)=([^\s\]`[]+)`?(?=\s|$)(?![^[\]]*\])/g;
/** A line that opens with a tag of ours, not words in brackets. */
const OWN_TAG = /^\[(?:face|sticker)=/;

/**
 * A bubble as it was meant: a `[face=…]` or `[sticker=…]` tag written loose
 * (``[face=calm` from a broken tool call) made whole, and quote marks around
 * the whole bubble, with none inside, taken off (`"Good morning, Sensei."`):
 * models wrap lines in quotes as if writing dialogue.
 */
export function tidyBubble(line: string): string {
  const tag = (_whole: string, kind: string, name: string) =>
    `[${kind}=${name.trim()}]`;
  const tagged = line.replace(TICKED_TAG, tag).replace(LOOSE_TAG, tag);
  const quoted = /^\s*["“]([^"“”]+)["”]\s*$/.exec(tagged);
  return quoted ? quoted[1] : tagged;
}

/** A bubble that is only `[face=<mood>]`. */
const FACE_ONLY = /^\[face=[^\][]+\]$/;

/**
 * The bubbles as meant: each tidied (`tidyBubble`), a sticker at a line's start
 * or end in a bubble of its own (`stickerBubbles`), and a face written as a
 * bubble of its own put on the bubble after it (`aloud`) or left out (a text
 * shows no face).
 */
export function tidyBubbles(
  lines: readonly string[],
  aloud: boolean,
): string[] {
  const out: string[] = [];
  let face: string | undefined;
  for (const line of lines.map(tidyBubble).flatMap(stickerBubbles)) {
    const whole = line.trim();
    if (FACE_ONLY.test(whole)) {
      if (aloud) face = whole;
      continue;
    }
    if (!whole) continue;
    out.push(face && !OWN_TAG.test(whole) ? `${face} ${whole}` : line);
    face = undefined;
  }
  return out;
}

/** `[sticker=<name>]` opening or closing a line with words beside it. */
const STICKER_EDGE =
  /^(\[sticker=[^\][]+\])\s*(\S[\s\S]*)$|^([\s\S]*\S)\s*(\[sticker=[^\][]+\])$/;

/**
 * A line with a sticker at its start or end, as the two bubbles it means: the
 * sticker on its own, and the words. Characters often write `Thanks!!
 * [sticker=happy]` in one line (Gemma 4, 2026-12-03). One inside the words
 * stays as typed.
 */
export function stickerBubbles(line: string): string[] {
  const edge = STICKER_EDGE.exec(line.trim());
  if (!edge) return [line];
  return edge[1] !== undefined
    ? [edge[1], ...stickerBubbles(edge[2])]
    : [...stickerBubbles(edge[3]), edge[4]];
}

/** A bubble as a character wrote it: something said or done, or a sticker. */
export type Written =
  | {
      readonly text: string;
      readonly type?: "action";
      /** One of the writer's moods. */
      readonly face?: string;
    }
  | { readonly sticker: string };

/**
 * What a character meant by one bubble of text, the inverse of `readAs` and
 * `heardAs`, so whatever they read they can write:
 *
 * - A bubble that is only `[sticker=<name>]` is a sticker;
 * - `[face=<mood>]` opening a bubble is the face the line is said with when it is
 *   one of `moods`, and is not said either way;
 * - `aloud`, what then opens and closes with an asterisk is an action, whole.
 *
 * Only these exact forms, which the skills ask for. Anything else is speech as
 * typed: a bubble that mixes them is the writer's to get right, not ours to
 * guess at. A name may be written with spaces or `_` for `-`.
 */
export function written(
  line: string,
  moods: readonly string[] = [],
  aloud = true,
): Written {
  const name = (value: string): string =>
    value
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-");
  const whole = line.trim();
  const sticker = STICKER.exec(whole)?.[1];
  if (sticker !== undefined) return { sticker: name(sticker) };
  const tag = FACE.exec(whole);
  const text = tag ? whole.slice(tag[0].length) : line;
  // A face with nothing said or done is not a face shown: as typed.
  if (!text) return { text: line };
  const mood = tag?.[1] === undefined ? undefined : name(tag[1]);
  const action = aloud ? ACTION.exec(text.trim())?.[1] : undefined;
  return {
    ...(action === undefined ? { text } : { text: action, type: "action" }),
    ...(mood !== undefined && moods.includes(mood) ? { face: mood } : {}),
  };
}

/**
 * A line as characters read it, which is exactly how they write one: an action
 * as `*text*`, a sticker as `[sticker=<name>]`. Characters copy what they read,
 * so nothing is shown that `written` would not take back as the same thing.
 */
export function readAs(params: {
  readonly text: string;
  readonly type?: MessageType;
  readonly sticker?: StickerRef;
}): string {
  if (params.type === "action") return `*${params.text}*`;
  if (params.type === "sticker")
    return `[sticker=${params.sticker?.name ?? params.text}]`;
  return params.text;
}
/** A face as it is read and written, before the line it is shown with. */
export const faceTag = (mood: string): string => `[face=${mood}]`;
/**
 * A line as its listeners read it: the speaker's face when it changed, then
 * `readAs`. The face stays outside an action's asterisks.
 */
export function heardAs(params: {
  readonly text: string;
  readonly type?: MessageType;
  readonly sticker?: StickerRef;
  readonly face?: FaceRef;
}): string {
  const seen = params.face?.seen;
  const line = readAs(params);
  return seen === undefined ? line : `${seen} ${line}`;
}
export type SpeechParams = z.infer<typeof SPEECH_REQUEST>;

const MESSAGE = CHAT_TARGET.extend({
  text: TEXT(32_000),
  /** Absent: speech. */
  type: MESSAGE_TYPE.optional(),
  requestId: z.string().trim().min(1).max(128),
});
/**
 * One message as a person sends it. Delivery identity is supplied by the host
 * adapter, never the model.
 */
export const DELIVERY_REQUEST = MESSAGE.refine(...HAS_TARGET);
/** One canonical message, which may also be a character's sticker. */
export const DELIVERY = MESSAGE.extend({
  type: DELIVERED_TYPE.optional(),
  sticker: STICKER_REF.optional(),
  face: FACE_REF.optional(),
})
  .refine(...HAS_TARGET)
  .refine((params) => (params.type === "sticker") === Boolean(params.sticker), {
    message: "A sticker message carries its sticker, and only it does.",
  })
  .refine((params) => params.type !== "sticker" || !params.face, {
    message: "A sticker has no face of its own.",
  });
export type SendMessageParams = z.infer<typeof DELIVERY>;

/** `create_group`: a text chat with others; one other is your direct chat. */
export const CREATE_GROUP = z.strictObject({
  members: MEMBERS,
  title: TITLE.optional(),
});
export const LIST_CHATS = z.strictObject({
  query: z.string().trim().min(1).max(256).optional(),
  /** Open this chat and read what is new there. */
  sessionKey: CHAT_SESSION.optional(),
});
export const MANAGE_CHAT = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("rename"),
    sessionKey: CHAT_SESSION,
    title: TITLE,
    members: z.unknown().optional(),
  }),
  z.strictObject({
    action: z.literal("add_members"),
    sessionKey: CHAT_SESSION,
    members: MEMBERS,
    title: z.unknown().optional(),
  }),
  z.strictObject({
    action: z.literal("remove_members"),
    sessionKey: CHAT_SESSION,
    members: MEMBERS,
    title: z.unknown().optional(),
  }),
  z.strictObject({
    action: z.literal("leave"),
    sessionKey: CHAT_SESSION,
    title: z.unknown().optional(),
    members: z.unknown().optional(),
  }),
  z.strictObject({
    action: z.literal("join"),
    sessionKey: CHAT_SESSION,
    title: z.unknown().optional(),
    members: z.unknown().optional(),
  }),
]);
export type ManageChatParams = z.infer<typeof MANAGE_CHAT>;

/**
 * `huddle`: a face-to-face conversation among people at one place. It forms
 * when someone speaks aloud, people join by speaking into it, walking away
 * leaves it, and it dissolves when the last one goes.
 */
export type ChatKind = "direct" | "group" | "huddle";

/** Shared routing metadata only; every member's transcript remains private. */
export interface ChatConversation {
  readonly id: string;
  readonly kind: ChatKind;
  readonly members: readonly string[];
  readonly title: string | null;
  /** A huddle's place. */
  readonly placeId?: string;
  /** A huddle merged into another (by speaking aloud across groups). */
  readonly mergedInto?: string;
  /**
   * A huddle's members, by when they last joined it (sim time): someone's
   * silence there counts from joining, not from before they left and came
   * back.
   */
  readonly joinedAt?: Readonly<Record<string, number>>;
  /**
   * A group anyone can join by its address (`manage_chat` `join`), like a
   * server channel; the owner sets it. Empty, it is still open.
   */
  readonly joinable?: true;
  readonly needsProjection: boolean;
}

/** A caller's address and current membership, without anyone else's history. */
export interface ChatSummary {
  readonly sessionKey: string;
  readonly kind: ChatKind;
  /** Null for an untitled group: it is shown by who is in it. */
  readonly title: string | null;
  readonly members: readonly string[];
  /** A huddle's place. */
  readonly placeId?: string;
  /** A group anyone can join by its address. */
  readonly joinable?: true;
}

/** Stable identities scope send retries and canonical direct conversations. */
export function messagingId(parts: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

const CHAT_ID_CHARS = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * A new group's or huddle's id. Characters copy it into every reply, so it is
 * short: a 64-character hash cost tokens and was miscopied (2026-11-05).
 */
export function newChatId(): string {
  return Array.from(
    { length: 10 },
    () => CHAT_ID_CHARS[randomInt(CHAT_ID_CHARS.length)],
  ).join("");
}

export interface ParsedChatSession {
  readonly owner?: string;
  readonly kind: ChatKind;
  readonly peerOrGroupId: string;
}

export function parseChatSession(sessionKey: string): ParsedChatSession {
  CHAT_SESSION.parse(sessionKey);
  const match = sessionKey.match(
    /^(?:agent:((?:user:)?[a-z0-9][a-z0-9_-]*):)?chat:(direct|group|huddle):((?:user:)?[a-z0-9][a-z0-9_-]*)$/,
  );
  if (!match) throw new Error("Invalid chat session key.");
  return {
    owner: match[1],
    kind: match[2] as ChatKind,
    peerOrGroupId: match[3],
  };
}

/** Resolve context-header shorthand while rejecting another owner's ledger. */
export function ownChatSession(
  participantId: string,
  sessionKey: string,
): string {
  const parsed = parseChatSession(sessionKey);
  if (parsed.owner && parsed.owner !== participantId)
    throw new Error("Use your own chat session key.");
  return isOutsider(participantId)
    ? `chat:${parsed.kind}:${parsed.peerOrGroupId}`
    : `agent:${participantId}:chat:${parsed.kind}:${parsed.peerOrGroupId}`;
}

/** Direct pairs share one registry entry; groups and huddles keep their own. */
export function conversationId(
  participantId: string,
  sessionKey: string,
): string {
  const parsed = parseChatSession(sessionKey);
  if (parsed.owner && parsed.owner !== participantId)
    throw new Error("Use your own chat session key.");
  return parsed.kind === "direct"
    ? `direct:${messagingId([participantId, parsed.peerOrGroupId].sort())}`
    : `${parsed.kind}:${parsed.peerOrGroupId}`;
}

/**
 * The address a character writes: their ledger key without `agent:<id>:`, which
 * only costs tokens (the tools accept either).
 */
export function chatAddress(sessionKey: string): string {
  return sessionKey.replace(
    /^agent:(?:user:)?[a-z0-9][a-z0-9_-]*:(?=chat:)/,
    "",
  );
}

/** The shorthand address of a huddle, the same for everyone. */
export function huddleAddress(chatId: string): string {
  return `chat:huddle:${chatId.slice("huddle:".length)}`;
}

/** Project shared routing metadata into this participant's private ledger key. */
export function chatSummary(
  chat: ChatConversation,
  participantId: string,
): ChatSummary {
  const peer = chat.members.find((member) => member !== participantId);
  const suffix =
    chat.kind === "direct" ? peer : chat.id.slice(`${chat.kind}:`.length);
  if (!suffix) throw new Error("Direct chat is missing its peer.");
  return {
    sessionKey: isOutsider(participantId)
      ? `chat:${chat.kind}:${suffix}`
      : `agent:${participantId}:chat:${chat.kind}:${suffix}`,
    kind: chat.kind,
    title: chat.title ?? (chat.kind === "group" ? null : (peer ?? null)),
    members: [...chat.members],
    ...(chat.placeId ? { placeId: chat.placeId } : {}),
    ...(chat.joinable ? { joinable: true as const } : {}),
  };
}
