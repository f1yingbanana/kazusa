import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import {
  forgetRegistration,
  hostShare,
  inBackground,
  runtimeGone,
} from "../background.ts";
import { formatSimTime } from "../context-engine/format.ts";
import { isOutsider } from "../identity.ts";
import type { MemoryService } from "../memory/register.ts";
import { heardAs } from "../messaging/conversations.ts";
import {
  type MessageStore,
  openMessageDatabase,
} from "../messaging/message-database.ts";
import type { Messaging } from "../messaging/messaging.ts";
import { pluginSkillText, type SkillText } from "../skill-text.ts";
import { resolveStateDir } from "../state-dir.ts";
import { askModel } from "../stories/register.ts";

/**
 * A talk in person between minor characters only is told, not played out
 * (perception.md §12.3): once whoever began it is done speaking, the world's
 * chat model says in a few sentences how it went, as no character, and that
 * goes into the talk as one line. Everyone there has the same line, so they
 * agree on what happened.
 */
export interface OffscreenDeps {
  readonly messages: Pick<MessageStore, "page">;
  readonly text: SkillText;
  /** Their own address of a talk they are still in. */
  readonly addressOf: (
    id: string,
    chatId: string,
  ) => Promise<string | undefined>;
  /** Whether they are minor now, with nobody playing them. */
  readonly isMinor: (id: string) => Promise<boolean>;
  /** Who they are, for someone who never met them. */
  readonly about: (id: string, others: readonly string[]) => Promise<string>;
  readonly placeOf: (id: string) => Promise<string | undefined>;
  readonly ask: (prompt: string) => Promise<string>;
  /** Whether someone spoke again since this began. */
  readonly movedOn: (chatId: string) => boolean;
  readonly post: (note: {
    readonly sender: string;
    readonly senderName: string;
    readonly sessionKey: string;
    readonly text: string;
    readonly requestId: string;
  }) => Promise<unknown>;
}

/** Real time: whoever speaks may still have more to say. */
const SETTLE_MS = 20_000;
/** The last lines shown, a note on what came before among them. */
const LINES = 12;
const NOTE_TOKENS = 300;

/** Tells how this talk went, if only minor characters are in it. */
export async function tellTalk(
  deps: OffscreenDeps,
  chatId: string,
): Promise<boolean> {
  const lines = deps.messages
    .page(chatId, { limit: LINES })
    .messages.map(({ value }) => value);
  const last = lines.at(-1);
  if (!last) return false;
  const here = new Map<string, string>();
  for (const id of last.audience) {
    const address = await deps.addressOf(id, chatId);
    if (address) here.set(id, address);
  }
  const people = [...here.keys()];
  const offscreen = async (): Promise<boolean> => {
    for (const id of people)
      if (isOutsider(id) || !(await deps.isMinor(id))) return false;
    return people.length > 1;
  };
  if (!(await offscreen())) return false;
  const speaker = lines.findLast(({ sender }) => here.has(sender));
  if (!speaker) return false;
  const about = await Promise.all(
    people.map((id) =>
      deps.about(
        id,
        people.filter((other) => other !== id),
      ),
    ),
  );
  const reply = await deps.ask(
    deps.text("offscreen-talk#ask", {
      people: about.join("\n\n"),
      when: formatSimTime(last.timestamp),
      where: (await deps.placeOf(speaker.sender)) ?? "on the way",
      lines: lines
        .map((line) => `${line.senderName}: ${heardAs(line.params)}`)
        .join("\n"),
    }),
  );
  const text = reply.replace(/\*/gu, "").replace(/\s+/gu, " ").trim();
  // Someone who matters may have joined, or the talk gone on, meanwhile.
  if (!text || deps.movedOn(chatId) || !(await offscreen())) return false;
  const sessionKey = await deps.addressOf(speaker.sender, chatId);
  if (!sessionKey) return false;
  await deps.post({
    sender: speaker.sender,
    senderName: speaker.senderName,
    sessionKey,
    text,
    requestId: `told:${last.id}`,
  });
  return true;
}

const TELL = Symbol.for("kazusa.offscreen");
const WAITING = Symbol.for("kazusa.offscreen.waiting");

/** Talks someone just spoke in, for the process. */
function talks(): Map<string, NodeJS.Timeout> {
  const holder = globalThis as unknown as Record<
    symbol,
    Map<string, NodeJS.Timeout> | undefined
  >;
  const waiting = holder[WAITING] ?? new Map<string, NodeJS.Timeout>();
  holder[WAITING] = waiting;
  return waiting;
}

/** Calls `settled` once nobody has spoken in a talk in person for a while. */
export function followTalks(
  messaging: Pick<Messaging, "onEvent">,
  settled: (chatId: string) => void,
): () => void {
  const waiting = talks();
  return messaging.onEvent((event) => {
    if (event.type !== "message") return;
    const { chatId, params, byPlayer } = event.delivery;
    // What they do, a note like this and someone leaving among it, begins no
    // talk.
    if (!chatId.startsWith("huddle:") || byPlayer || params.type === "action")
      return;
    clearTimeout(waiting.get(chatId));
    const timer = setTimeout(() => {
      waiting.delete(chatId);
      settled(chatId);
    }, SETTLE_MS);
    timer.unref();
    waiting.set(chatId, timer);
  });
}

export function registerOffscreenTalks(
  api: OpenClawPluginApi,
  deps: {
    readonly messaging: Pick<Messaging, "onEvent" | "huddles" | "speak">;
    readonly memory: Pick<MemoryService, "life" | "pageName">;
    readonly worldModel: () => Promise<string | undefined>;
    readonly isMinor: OffscreenDeps["isMinor"];
    readonly placeOf: OffscreenDeps["placeOf"];
    readonly activityOf: (id: string) => Promise<string | undefined>;
  },
): void {
  const { messaging, memory } = deps;
  const text = pluginSkillText(api);
  const nameOf = (id: string): string => memory.pageName(id) ?? id;
  const offscreen: OffscreenDeps = {
    messages: openMessageDatabase({
      path: path.join(resolveStateDir(), "kazusa", "messages.sqlite"),
    }),
    text,
    isMinor: deps.isMinor,
    placeOf: deps.placeOf,
    addressOf: async (id, chatId) =>
      isOutsider(id)
        ? chatId
        : (await messaging.huddles(id)).find((key) =>
            key.endsWith(`:chat:${chatId}`),
          ),
    about: async (id, others) => {
      const { card, lately } = memory.life.self(id);
      const known = memory.life
        .wiki(
          id,
          others.map((other) => ({ id: other, name: nameOf(other) })),
          "",
        )
        .pages.filter((page) => others.includes(page.id));
      return text("offscreen-talk#person", {
        name: nameOf(id),
        card,
        lately: lately ?? "Nothing much.",
        others: known.map((page) => page.text).join("\n") || "Nothing yet.",
        activity: (await deps.activityOf(id)) ?? "Nothing in particular.",
      });
    },
    ask: async (prompt) => {
      const model = await deps.worldModel();
      return await askModel((call) => api.runtime.llm.complete(call), {
        ...(model ? { model } : {}),
        prompt,
        maxTokens: NOTE_TOKENS,
        purpose: "Tell how a talk went",
      });
    },
    movedOn: (chatId) => talks().has(chatId),
    post: ({ sender, senderName, sessionKey, text: told, requestId }) =>
      messaging.speak(
        sender,
        senderName,
        { sessionKey, messages: [{ type: "action", text: told }], requestId },
        undefined,
        undefined,
        true,
      ),
  };
  // A turn's registration may be gone once its talk has settled.
  const share = hostShare<(chatId: string) => Promise<void>>(TELL);
  const tell = async (chatId: string): Promise<void> => {
    try {
      if (await tellTalk(offscreen, chatId))
        api.logger.info(`Offscreen: told how ${chatId} went.`);
    } catch (error) {
      if (!runtimeGone(error)) throw error;
      forgetRegistration(api);
      await share.current()?.(chatId);
    }
  };
  share.offer(api, tell);
  api.lifecycle.onDispose?.(
    followTalks(messaging, (chatId) =>
      inBackground(
        undefined,
        async () => await share.current()?.(chatId),
        (error) =>
          api.logger.warn(
            `Offscreen: can't tell how ${chatId} went: ${String(error)}`,
          ),
      ),
    ),
  );
}
