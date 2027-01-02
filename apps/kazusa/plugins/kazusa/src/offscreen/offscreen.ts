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
import type { Perception } from "../perception/perception.ts";
import { pluginSkillText, type SkillText } from "../skill-text.ts";
import { resolveStateDir } from "../state-dir.ts";
import { stimulusKey } from "../stimulus.ts";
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
  /** Who is in this talk now. */
  readonly inTalk: (chatId: string) => Promise<readonly string[]>;
  /** Whether they are minor now, with nobody playing them. */
  readonly isMinor: (id: string) => Promise<boolean>;
  /** Who they are, for someone who never met them. */
  readonly about: (id: string, others: readonly string[]) => Promise<string>;
  readonly placeOf: (id: string) => Promise<string | undefined>;
  readonly ask: (prompt: string) => Promise<string>;
  /** Whether someone spoke since, or is speaking now. */
  readonly movedOn: () => Promise<boolean>;
  /** The note's id once it is in the talk. */
  readonly post: (note: {
    readonly sender: string;
    readonly senderName: string;
    readonly sessionKey: string;
    readonly text: string;
    readonly requestId: string;
  }) => Promise<string | undefined>;
  /** They took these messages in: nothing of the talk waits for an answer. */
  readonly heard: (
    id: string,
    sessionKey: string,
    messageIds: readonly string[],
  ) => Promise<void>;
}

/** Real time: whoever speaks may still have more to say. */
const SETTLE_MS = 20_000;
/** The last lines shown, a note on what came before among them. */
const LINES = 12;
const NOTE_TOKENS = 300;

const addressOf = (id: string, chatId: string): string =>
  `agent:${id}:chat:${chatId}`;

/** Tells how this talk went, if only minor characters are in it. */
export async function tellTalk(
  deps: OffscreenDeps,
  chatId: string,
): Promise<boolean> {
  const lines = deps.messages
    .page(chatId, { limit: LINES })
    .messages.map(({ value }) => value);
  const people = await deps.inTalk(chatId);
  const offscreen = async (): Promise<boolean> => {
    for (const id of people)
      if (isOutsider(id) || !(await deps.isMinor(id))) return false;
    return people.length > 1;
  };
  const speaker = lines.findLast(({ sender }) => people.includes(sender));
  if (!speaker || !(await offscreen())) return false;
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
      when: formatSimTime(speaker.timestamp),
      where: (await deps.placeOf(speaker.sender)) ?? "on the way",
      lines: lines
        .map((line) => `${line.senderName}: ${heardAs(line.params)}`)
        .join("\n"),
    }),
  );
  const text = reply.replace(/\*/gu, "").replace(/\s+/gu, " ").trim();
  // Someone may have joined or left, or the talk gone on, meanwhile.
  if (
    !text ||
    (await deps.movedOn()) ||
    (await deps.inTalk(chatId)).join() !== people.join() ||
    !(await offscreen())
  )
    return false;
  const note = await deps.post({
    sender: speaker.sender,
    senderName: speaker.senderName,
    sessionKey: addressOf(speaker.sender, chatId),
    text,
    requestId: `told:${lines.at(-1)?.id ?? speaker.id}`,
  });
  if (!note) return false;
  // Left for a slowed turn of theirs, the note would come too late for their
  // stories, and what it settled would be answered again.
  for (const id of people)
    if (id !== speaker.sender)
      await deps.heard(id, addressOf(id, chatId), [
        ...lines
          .filter(({ audience }) => audience.includes(id))
          .map((line) => line.id),
        note,
      ]);
  return true;
}

const TELL = Symbol.for("kazusa.offscreen");
const WAITING = Symbol.for("kazusa.offscreen.waiting");

/** A talk someone spoke in: their last line, and when it has settled. */
interface Talk {
  readonly said: string;
  readonly timer: NodeJS.Timeout;
}

/** Talks still to be told, for the process. */
function talks(): Map<string, Talk> {
  const holder = globalThis as unknown as Record<
    symbol,
    Map<string, Talk> | undefined
  >;
  const waiting = holder[WAITING] ?? new Map<string, Talk>();
  holder[WAITING] = waiting;
  return waiting;
}

function forget(chatId: string): void {
  clearTimeout(talks().get(chatId)?.timer);
  talks().delete(chatId);
}

/**
 * Calls `settled` once nobody has spoken in a talk in person for a while, and
 * again when it answers that someone is speaking.
 */
export function followTalks(
  messaging: Pick<Messaging, "onEvent">,
  settled: (chatId: string, said: string) => Promise<"wait" | undefined>,
): () => void {
  const wait = (chatId: string, said: string): void => {
    forget(chatId);
    const timer = setTimeout(() => {
      void settled(chatId, said).then((answer) => {
        // Someone spoke meanwhile: theirs to wait for now.
        if (talks().get(chatId)?.said !== said) return;
        if (answer === "wait") wait(chatId, said);
        else forget(chatId);
      });
    }, SETTLE_MS);
    timer.unref();
    talks().set(chatId, { said, timer });
  };
  return messaging.onEvent((event) => {
    if (event.type !== "message") return;
    const { id, chatId, params, byPlayer } = event.delivery;
    if (!chatId.startsWith("huddle:")) return;
    if (byPlayer) forget(chatId);
    // What they do, a note like this and someone leaving among it, begins no
    // talk.
    else if (params.type !== "action") wait(chatId, id);
  });
}

export function registerOffscreenTalks(
  api: OpenClawPluginApi,
  deps: {
    readonly messaging: Pick<
      Messaging,
      "onEvent" | "inTalk" | "getTyping" | "speak" | "markRead"
    >;
    readonly perception: Pick<Perception, "isMinor" | "readElsewhere">;
    readonly memory: Pick<MemoryService, "life" | "pageName">;
    readonly worldModel: () => Promise<string | undefined>;
    readonly placeOf: OffscreenDeps["placeOf"];
    readonly activityOf: (id: string) => Promise<string | undefined>;
  },
): void {
  const { messaging, memory, perception } = deps;
  const text = pluginSkillText(api);
  const nameOf = (id: string): string => memory.pageName(id) ?? id;
  const speaking = async (chatId: string): Promise<boolean> =>
    (await messaging.getTyping()).some((line) => line.chatId === chatId);
  const offscreen: Omit<OffscreenDeps, "movedOn"> = {
    messages: openMessageDatabase({
      path: path.join(resolveStateDir(), "kazusa", "messages.sqlite"),
    }),
    text,
    isMinor: (id) => perception.isMinor(id),
    placeOf: deps.placeOf,
    inTalk: (chatId) => messaging.inTalk(chatId),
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
    post: async ({ sender, senderName, sessionKey, text: told, requestId }) => {
      const { messageIds } = await messaging.speak(
        sender,
        senderName,
        { sessionKey, messages: [{ type: "action", text: told }], requestId },
        undefined,
        undefined,
        true,
      );
      return messageIds.at(-1);
    },
    heard: async (id, sessionKey, messageIds) => {
      const keys = messageIds.map((message) =>
        stimulusKey({ id: message, sessionKey }),
      );
      await messaging.markRead(id, keys, [sessionKey]);
      await perception.readElsewhere(id, keys);
    },
  };
  // A turn's registration may be gone once its talk has settled.
  type Tell = (chatId: string, said: string) => Promise<"wait" | undefined>;
  const share = hostShare<Tell>(TELL);
  const tell: Tell = async (chatId, said) => {
    try {
      if (await speaking(chatId)) return "wait";
      const movedOn = async (): Promise<boolean> =>
        talks().get(chatId)?.said !== said || (await speaking(chatId));
      if (await tellTalk({ ...offscreen, movedOn }, chatId))
        api.logger.info(`Offscreen: told how ${chatId} went.`);
      return undefined;
    } catch (error) {
      if (!runtimeGone(error)) throw error;
      forgetRegistration(api);
      return await share.current()?.(chatId, said);
    }
  };
  share.offer(api, tell);
  api.lifecycle.onDispose?.(
    followTalks(
      messaging,
      (chatId, said) =>
        new Promise((resolve) => {
          inBackground(
            undefined,
            async () => resolve(await share.current()?.(chatId, said)),
            (error) => {
              api.logger.warn(
                `Offscreen: can't tell how ${chatId} went: ${String(error)}`,
              );
              resolve(undefined);
            },
          );
        }),
    ),
  );
}
