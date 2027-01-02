import { isGuest, isOutsider } from "../identity.ts";
import { personLabel } from "../person-label.ts";
import { formatClock } from "../context-engine/format.ts";
import { castOf, createConsole } from "../console.ts";
import { currentConfig } from "../current-config.ts";
import { forgetRegistration, inBackground, standing } from "../background.ts";
import path from "node:path";
import { listAgentIds } from "openclaw/plugin-sdk/agent-scope-runtime";
import {
  generateSecureUuid,
  type OpenClawConfig,
  type OpenClawPluginApi,
  type OpenClawPluginToolContext,
} from "openclaw/plugin-sdk/core";
import { publishSessionTranscriptUpdateByIdentity } from "openclaw/plugin-sdk/session-transcript-runtime";
import type { VoiceMoments } from "../voices/moment.ts";
import type { Agent } from "@kazusa/client";
import { registerMessagingHttp } from "./http.ts";
import type { SentPictures } from "../sent-pictures/register.ts";
import type { Players } from "../player.ts";
import type { Absence } from "../stage/absence.ts";
import { characterName, personName } from "../identity.ts";
import { localAvatarUrl } from "../characters/avatar.ts";
import { z } from "zod";
import { untilRunning, type Clock } from "../clock/clock.ts";
import { shutdownSignal } from "../shutdown.ts";
import { meansToLeave } from "../turn.ts";
import { resolveStateDir } from "../state-dir.ts";
import { startChunkIndex, type ChunkIndexDeps } from "./chunk-index.ts";
import { openMessageDatabase, type MessageStore } from "./message-database.ts";
import { describeTool, pluginSkillText } from "../skill-text.ts";
import {
  readStickers,
  stickerText,
  wornStickers,
} from "../stickers/stickers.ts";
import { readPortraits } from "../scene/portraits.ts";
import { faceMoods, knownMoods, sayFaces } from "./faces.ts";
import type { Perception } from "../perception/perception.ts";
import {
  Messaging,
  createMessagingState,
  messageJournal,
  type MessagingState,
  type MessagingDeps,
  type OpenedChat,
  type OutboxPlan,
  type Roster,
  type SpeechResult,
} from "./messaging.ts";
import {
  AGENT_ID,
  CREATE_GROUP,
  LIST_CHATS,
  chatAddress,
  MANAGE_CHAT,
  MANAGE_FRIEND,
  heardAs,
  lines,
  sendMessageSchema,
  speakSchema,
  written,
  spokenWords,
  tidyBubbles,
  type ChatConversation,
  type ChatSummary,
} from "./conversations.ts";
import { COMPOSING_RATES } from "./composing.ts";
import { Friends, type Friendship, type StartingFriends } from "./friends.ts";
import { appendLedgerEntry } from "../ledger.ts";
import { appendToLedger } from "../ledger-reads.ts";

/** `plugins.entries.kazusa.config.messaging`. */
const MESSAGING_CONFIG = z.strictObject({
  /**
   * Lines, each a bubble (said or done), one `send_message` or `speak` may
   * carry.
   */
  maxBubbles: z.number().int().min(1).max(32).default(15),
  /**
   * What each writing system's characters take per second, typed into a chat or
   * said face to face.
   */
  rates: z
    .strictObject({
      typing: z
        .strictObject({
          letters: z
            .number()
            .min(0.1)
            .max(20)
            .default(COMPOSING_RATES.typing.letters),
          han: z.number().min(0.1).max(20).default(COMPOSING_RATES.typing.han),
          kana: z
            .number()
            .min(0.1)
            .max(20)
            .default(COMPOSING_RATES.typing.kana),
          hangul: z
            .number()
            .min(0.1)
            .max(20)
            .default(COMPOSING_RATES.typing.hangul),
        })
        .prefault({}),
      speaking: z
        .strictObject({
          letters: z
            .number()
            .min(1)
            .max(50)
            .default(COMPOSING_RATES.speaking.letters),
          han: z.number().min(1).max(50).default(COMPOSING_RATES.speaking.han),
          kana: z
            .number()
            .min(1)
            .max(50)
            .default(COMPOSING_RATES.speaking.kana),
          hangul: z
            .number()
            .min(1)
            .max(50)
            .default(COMPOSING_RATES.speaking.hangul),
        })
        .prefault({}),
    })
    .prefault({}),
});

/**
 * One world per process: every registration's Messaging shares conversations,
 * active deliveries and their queue (like the clock cell).
 */
const SHARED_MESSAGING_STATE = Symbol.for("kazusa.messaging.state");

/**
 * A tool's arguments, or an error a model can read: Zod's own message is a JSON
 * dump of every issue (characters got the ID pattern back as a regex).
 */
function parseArguments<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  return parsed.data;
}

function sharedMessagingState(): MessagingState {
  const scope = globalThis as { [SHARED_MESSAGING_STATE]?: MessagingState };
  const state = (scope[SHARED_MESSAGING_STATE] ??= createMessagingState());
  // Left by an older version of this code in the same process: fill in what
  // it didn't have, keeping what it holds.
  const fresh = createMessagingState();
  for (const key of Object.keys(fresh) as (keyof MessagingState)[])
    if (!(key in state)) Object.assign(state, { [key]: fresh[key] });
  return state;
}

/**
 * What a character reads back from `send_message` or `speak`: that it went out
 * or, when cut off, after how many lines and at which words. What they said is
 * in their own call already; repeating it costs tokens.
 */
export function speechReply(
  result: SpeechResult,
  medium: "said" | "sent",
  text: (section: string, values: Readonly<Record<string, string>>) => string,
): string {
  if (result.status !== "interrupted") return text(`speech-${medium}`, {});
  const said = result.said.length - (result.heard === undefined ? 0 : 1);
  return text(result.heard === undefined ? "speech-cut" : "speech-cut-at", {
    said: String(said),
    of: String(said + result.unsaid.length),
    heard: result.heard ?? "",
  });
}

/** A chat `create_group` opened, as its starter reads it. */
function opened(chat: ChatSummary) {
  const reply = {
    sessionKey: chatAddress(chat.sessionKey),
    title: chat.title,
    members: chat.members,
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(reply) }],
    details: chat,
  };
}

/** Read optional roster presentation without changing canonical authorship. */
async function rosterAgent(
  api: OpenClawPluginApi,
  agentId: string,
  config: OpenClawConfig,
): Promise<Agent> {
  const agent: Agent = {
    id: agentId,
    name: await characterName(api, config, agentId),
  };
  // Their face is the avatar picture in their workspace, nothing else.
  agent.avatarUrl = await localAvatarUrl(api, agentId, config);
  return agent;
}

/**
 * Bind conversation policy to the installed OpenClaw SDK: retained state owns
 * canonical messages and membership, native sessions hold private projections,
 * and Perception receives committed messages. Register discovery, sending and
 * group management together so agents never need to reconstruct membership.
 */
import type { CharacterStatus } from "@kazusa/client";
import { withJournalSeq, type KazusaRealtimeBroadcaster } from "../realtime.ts";

export function registerMessaging(
  api: OpenClawPluginApi,
  deps: {
    readonly clock: Pick<Clock, "init" | "time" | "now">;
    readonly perception: Pick<Perception, "receive"> &
      Partial<
        Pick<
          Perception,
          | "onRead"
          | "attachSpeech"
          | "attachConversations"
          | "judgeSpeech"
          | "speaking"
          | "readElsewhere"
        >
      >;
    readonly broadcaster?: KazusaRealtimeBroadcaster;
    readonly getStatuses?: () => Promise<Record<string, CharacterStatus>>;
    /** Everyone who plays, and the character each does. */
    readonly players: Players;
    /** Told when someone invited opens a page, and when it closes. */
    readonly absence?: Pick<Absence, "here">;
    /** Let people read chats they aren't in (`observer.enabled`). */
    readonly observer?: boolean;
    /** Lets people send pictures, described by the world's picture model. */
    readonly pictures?: SentPictures;
    /** The operator sent something. */
    readonly onSent?: () => Promise<void>;
    /** The outfit word a character wears, or nothing in the usual clothes. */
    readonly wearing?: (agentId: string) => string | undefined;
    /** The voice messages turns are offered (`voices/moment.ts`). */
    readonly voice?: Pick<VoiceMoments, "offered" | "use">;
    /** Where a participant stands, for speaking aloud. */
    readonly placeOf?: MessagingDeps["placeOf"];
    /** The trip someone is on, for what they say to themselves on the way. */
    readonly wayOf?: MessagingDeps["wayOf"];
    /** Who someone saw go just now, for a line that comes too late. */
    readonly justLeft?: MessagingDeps["justLeft"];
    /** Who starts as friends (`Friends`); absent, no lists. */
    readonly startingFriends?: StartingFriends;
    /** Lets go of anything frozen on a paused clock; the process's shutdown. */
    readonly release?: AbortSignal;
    /**
     * Where messages are kept; Kazusa's database in the state folder by
     * default.
     */
    readonly messages?: MessageStore;
    /**
     * The embedding model saved chat chunks embed with (`memory.embedder`):
     * with it, the chunk index runs in the background.
     */
    readonly embedder?: ChunkIndexDeps["embedder"];
    readonly modelsReady?: ChunkIndexDeps["modelsReady"];
    /** A line in a character's own records; `appendLedgerEntry` by default. */
    readonly appendLedger?: (
      entry: Parameters<typeof appendLedgerEntry>[1],
    ) => Promise<void>;
  },
): Messaging {
  const getConfig = () => currentConfig(api);
  const release = deps.release ?? shutdownSignal();
  const messagingConfig = MESSAGING_CONFIG.parse(
    api.pluginConfig?.messaging ?? {},
  );
  const text = pluginSkillText(api);
  /** A chat opened with `list_chats`, as its reader sees it. */
  const readChatText = (
    opened: OpenedChat | undefined,
    agentId: string,
  ): string => {
    if (!opened)
      return text("kazusa-results#chat-unavailable", {}, { agentId });
    const chat = chatAddress(opened.sessionKey);
    if (opened.kind === "huddle")
      return text("kazusa-results#chat-read-aloud", { chat }, { agentId });
    if (!opened.lines.length)
      return text("kazusa-results#chat-read-empty", { chat }, { agentId });
    const now = deps.clock.time();
    const you = text("kazusa-results#chat-read-you", {}, { agentId });
    const rows = opened.lines.map((line) =>
      text(
        "kazusa-results#chat-read-row",
        {
          who:
            line.sender === agentId
              ? you
              : isGuest(line.sender)
                ? personLabel(line.senderName, line.sender)
                : line.sender,
          time: formatClock(line.timestamp, now),
          text: line.text,
        },
        { agentId },
      ),
    );
    const heading = text(
      !opened.unread
        ? "kazusa-results#chat-read-nothing-new"
        : opened.unread > opened.lines.length
          ? "kazusa-results#chat-read-newest"
          : "kazusa-results#chat-read",
      {
        chat,
        count: String(opened.unread),
        shown: String(opened.lines.length),
      },
      { agentId },
    );
    return `${heading}\n\n${rows.join("\n")}`;
  };
  const appendLedger =
    deps.appendLedger ?? ((entry) => appendLedgerEntry(api, entry));
  const store =
    deps.messages ??
    openMessageDatabase({
      path: path.join(resolveStateDir(), "kazusa", "messages.sqlite"),
    });
  if (deps.embedder)
    startChunkIndex(
      {
        store,
        embedder: deps.embedder,
        now: () => deps.clock.time(),
        warn: (message) => api.logger.warn(message),
        ...(deps.modelsReady ? { modelsReady: deps.modelsReady } : {}),
        live: () => standing(api),
        forget: () => forgetRegistration(api),
      },
      release,
    );
  const systemConsole = createConsole(api);
  const messaging = new Messaging({
    consoleMember: () => systemConsole.member(),
    api,
    text,
    state: sharedMessagingState(),
    store,
    conversations: api.runtime.state.openKeyedStore<ChatConversation>({
      namespace: "chats",
      retention: "retained",
    }),
    outbox: api.runtime.state.openKeyedStore<OutboxPlan>({
      namespace: "outbox",
      retention: "retained",
    }),
    ...(deps.startingFriends
      ? {
          friends: new Friends(
            api.runtime.state.openKeyedStore<Friendship>({
              namespace: "friends",
              retention: "retained",
            }),
            deps.startingFriends,
          ),
          friendsChanged: (pair: readonly string[]) =>
            deps.broadcaster?.broadcast({ type: "friends", pair: [...pair] }),
        }
      : {}),
    clock: deps.clock,
    release,
    nameOf: (id) => personName(api, id, getConfig()),
    /** Create or label a passive ledger; this never starts an agent turn. */
    ensureSession: async (copy, title) => {
      messaging.assertCurrent();
      const now = Date.now();
      // OpenClaw 2026.10.5 exposes only this guarded entry-patch API. On an SDK
      // upgrade, use prepareSessionEntryPatch (prepare + authority); the rolling
      // migration guide deprecates this method, but neither replacement ships
      // in the installed runtime or declarations yet.
      const entry = await api.runtime.agent.session.patchSessionEntry({
        agentId: copy.agentId,
        sessionKey: copy.sessionKey,
        assertCommitAllowed: messaging.assertCurrent,
        fallbackEntry: { sessionId: "", updatedAt: now },
        preserveActivity: true,
        update: (current) => {
          messaging.assertCurrent();
          if (!current.sessionId?.trim())
            return {
              sessionId: generateSecureUuid(),
              updatedAt: now,
              displayName: title,
            };
          return current.displayName === title ? null : { displayName: title };
        },
      });
      const sessionId = entry?.sessionId?.trim();
      if (!sessionId)
        throw new Error(`Could not initialize chat ledger ${copy.sessionKey}.`);
      return sessionId;
    },
    /** Commit one attributed private copy with its original simulation time. */
    append: async (delivery, copy) => {
      messaging.assertCurrent();
      if (!copy.sessionId)
        throw new Error("Chat ledger has no session identity.");
      const appended = await appendToLedger({
        agentId: copy.agentId,
        sessionKey: copy.sessionKey,
        sessionId: copy.sessionId,
        preparation: { source: messaging.assertCurrent },
        message: {
          // Every chat line is an observation attributed by senderIdentity, the
          // character's own included: the native catalog projects sender
          // identity only for user-role rows, so assistant rows read back as
          // unattributed.
          role: "user",
          content: [{ type: "text", text: heardAs(delivery.params) }],
          timestamp: delivery.timestamp,
          idempotencyKey: `kazusa:message:${delivery.id}:${copy.agentId}`,
          __openclaw: {
            senderId: delivery.sender,
            senderName: delivery.senderName,
            senderIdentity: {
              type: "observation",
              id: delivery.sender,
              pluginId: "kazusa",
              accountId: null,
              senderKind: isOutsider(delivery.sender) ? "human" : "bot",
            },
          },
        },
      });
      if (appended.kind !== "result")
        throw new Error(
          `Chat ledger append ${appended.kind}: ${copy.sessionKey}.`,
        );
      return appended.result.messageId;
    },
    /**
     * Publish only a native committed receipt; Perception is notified
     * separately.
     */
    publish: async (copy) => {
      messaging.assertCurrent();
      if (!copy.sessionId || !copy.messageId)
        throw new Error("Cannot publish an uncommitted chat message.");
      await publishSessionTranscriptUpdateByIdentity({
        agentId: copy.agentId,
        sessionKey: copy.sessionKey,
        sessionId: copy.sessionId,
        update: { messageId: copy.messageId },
      });
    },
    // The console's chat reaches the console's brain; every other line the
    // character it wears hears reaches their own.
    receive: (agentId, stimulus) =>
      deps.perception.receive(
        systemConsole.brainFor(agentId, stimulus.sessionKey),
        stimulus,
      ),
    awaiting: (agentId, silence) => deps.perception.receive(agentId, silence),
    ...(deps.perception.judgeSpeech
      ? {
          judgeSpeech: deps.perception.judgeSpeech.bind(deps.perception),
        }
      : {}),
    rates: messagingConfig.rates,
    ...(deps.perception.speaking
      ? {
          speaking: (agentId: string) =>
            inBackground(
              api,
              async () => {
                await deps.perception.speaking?.(agentId);
              },
              (error) => api.logger.warn(`Perception: ${String(error)}`),
            ),
        }
      : {}),
    warn: (message) => api.logger.warn(message),
    ...(deps.placeOf ? { placeOf: deps.placeOf } : {}),
    ...(deps.wayOf ? { wayOf: deps.wayOf } : {}),
    ...(deps.justLeft ? { justLeft: deps.justLeft } : {}),
  });
  api.lifecycle.onDispose?.(() => messaging.dispose());
  // Steering lands at the next tool boundary; an open send_message is that
  // boundary, so Perception cuts the speaker off and hands what stopped them
  // back with its result.
  deps.perception.attachSpeech?.({
    current: (agentId) => messaging.currentSpeech(agentId),
    interrupt: (agentId, handoff) => messaging.interrupt(agentId, handoff),
    peerTyping: (agentId, sessionKey) =>
      messaging.isPeerTyping(agentId, sessionKey),
  });
  // Attention decides someone stopped following a conversation in person: out
  // of it, and a note in their own records so their next turn knows.
  deps.perception.attachConversations?.({
    tuneOut: async (agentId, conversation) => {
      const left = await messaging.tuneOut(agentId, conversation);
      if (!left) return false;
      const others = left.members.filter((member) => member !== agentId);
      const names = await Promise.all(
        others.map((id) => personName(api, id, getConfig())),
      );
      const who =
        names.length <= 1
          ? (names[0] ?? "")
          : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
      // They are out of it whether or not the note to themselves is kept.
      await appendLedger({
        agentId,
        stream: "tasks",
        text: text(
          "kazusa-deliveries#tuned-out",
          { people: who, address: conversation },
          { agentId },
        ),
        timestamp: deps.clock.time(),
      }).catch((error: unknown) =>
        api.logger.warn(`Messaging: ${agentId} tuned out: ${String(error)}`),
      );
      return true;
    },
  });
  if (deps.broadcaster) {
    const unsubscribeJournal = messaging.onEvent((event) => {
      if (event.type === "message") {
        deps.broadcaster?.broadcast({
          type: "journal",
          event: withJournalSeq(messageJournal(event.delivery)),
        });
      }
    });
    api.lifecycle.onDispose?.(unsubscribeJournal);
  }
  api.registerService({
    id: "kazusa-messaging",
    start: () => messaging.resume(),
    stop: () => messaging.dispose(),
  });
  /**
   * Capture the runtime's caller and roster, never model-supplied authorship.
   * The console acts as who it wears (`agentId`), its brain (`brain`) apart.
   */
  const caller = (
    context: OpenClawPluginToolContext<2>,
  ): {
    agentId: string;
    brain: string;
    /** The console's turn: in its chat only, outside the world's time. */
    console: boolean;
    config: OpenClawConfig;
    agents: Roster;
  } => {
    context.assertInvocationCurrent();
    const brain = AGENT_ID.parse(context.agentId);
    if (context.sessionKey !== `agent:${brain}:brain`)
      throw new Error(
        "Messaging tools require the caller's brain execution context.",
      );
    const current = () =>
      context.getRuntimeConfig?.() ??
      context.runtimeConfig ??
      context.config ??
      getConfig();
    const config = current();
    const agents = () => new Set(listAgentIds(current()));
    if (!agents().has(brain))
      throw new Error(`Unknown character agent: ${brain}.`);
    const agentId = systemConsole.speaksAs(brain);
    return {
      agentId,
      brain,
      console: brain === config.agents?.defaults?.systemAgent?.agentId,
      config,
      agents,
    };
  };
  /** The console's chat, as its member's ledger has it; refused elsewhere. */
  const consoleChat = async (agentId: string): Promise<string> => {
    const chat = (await messaging.listChats(agentId)).find((one) =>
      systemConsole.isChat(one.members),
    );
    if (!chat) throw new Error("You have no chat with the operator yet.");
    return chat.sessionKey;
  };

  // What the brain was shown is read: the sender sees a read receipt.
  deps.perception.onRead?.(async (delivery) => {
    try {
      await messaging.markRead(
        systemConsole.speaksAs(delivery.agentId),
        delivery.keys,
        delivery.sessionKeys ?? [],
      );
    } catch (err: unknown) {
      api.logger.warn(`Messaging read receipts error: ${String(err)}`);
    }
  });

  /** A character's own stickers, read again for each turn's tools. */
  const stickersOf = (agentId: string | undefined) =>
    agentId
      ? readStickers(
          api.runtime.agent.resolveAgentWorkspaceDir(getConfig(), agentId),
        )
      : undefined;
  const portraitsOf = (agentId: string) =>
    readPortraits(
      api.runtime.agent.resolveAgentWorkspaceDir(getConfig(), agentId),
    );
  /** The faces a character is offered for a line: their moods as dressed. */
  const moodsOf = (agentId: string | undefined) =>
    agentId ? faceMoods(portraitsOf(agentId), deps.wearing?.(agentId)) : [];

  api.registerTool(
    {
      contextVersion: 2,
      create: (context) => {
        const skillContext = context.agentId
          ? { agentId: context.agentId }
          : {};
        // Their wording is the `kazusa-tools` skill's.
        const worded = <P>(
          name: string,
          parameters: P,
          values: Readonly<Record<string, string | number>> = {},
          after: Readonly<Record<string, string>> = {},
        ) =>
          describeTool(text, { name, parameters }, values, skillContext, after);
        // Bubbles are plain text. What this character can write into one, a
        // face or a sticker of theirs, is the `{data}` of its wording.
        // Only in what they are wearing: a change of outfit changes both. The
        // console's are those of who it wears.
        const self = context.agentId
          ? systemConsole.speaksAs(context.agentId)
          : undefined;
        const stickers = stickersOf(self);
        const names = stickers
          ? wornStickers(stickers, self ? deps.wearing?.(self) : undefined).map(
              ({ name }) => name,
            )
          : [];
        const offered = moodsOf(self);
        const offer = self ? deps.voice?.offered(self) : undefined;
        /**
         * The lines of what was said or texted, at most `maxBubbles`: more is a
         * speech, refused so it is said in parts (with one string, 3% of calls
         * ran over, 2026-12-09).
         */
        const linesOf = (said: string, agentId: string): string[] => {
          const all = lines(said);
          if (all.length > messagingConfig.maxBubbles)
            throw new Error(
              text(
                "kazusa-results#speech-lines",
                { maxBubbles: messagingConfig.maxBubbles },
                { agentId },
              ),
            );
          return all;
        };
        /** What a call to `send_message` or `speak` returns. */
        const replied = (
          details: SpeechResult,
          medium: "said" | "sent",
          agentId: string,
        ) => ({
          content: [
            {
              type: "text" as const,
              text: speechReply(details, medium, (section, values) =>
                text(`kazusa-results#${section}`, values, { agentId }),
              ),
            },
            // What stopped them, read as any delivery is.
            ...(details.meanwhile === undefined
              ? []
              : [{ type: "text" as const, text: details.meanwhile }]),
            // Named but not reached: in another conversation.
            ...(details.unheard === undefined
              ? []
              : [{ type: "text" as const, text: details.unheard }]),
            // Who went before they finished.
            ...(details.ended === undefined
              ? []
              : [{ type: "text" as const, text: details.ended }]),
          ],
          details,
        });
        /**
         * Says something where they are, as `speak` does: in the talk at
         * `sessionKey`, or to `members`.
         */
        const sayAloud = async (
          agentId: string,
          said: string,
          to: { sessionKey: string } | { members?: string[] },
          signal: AbortSignal | undefined,
        ) => {
          const { agents, config } = caller(context);
          const senderName = await characterName(api, config, agentId);
          // What each line means, then its face as everyone sees it, only
          // as it changes. Any mood of theirs is taken, offered or not.
          const moods = knownMoods(portraitsOf(agentId));
          const [here] = await messaging.huddles(agentId);
          const bubbles = sayFaces(
            tidyBubbles(linesOf(said, agentId), true).map((line) =>
              written(line, moods, true),
            ),
            here ? messaging.shownFace(agentId, here) : undefined,
          );
          // Stickers are a phone thing: one written here isn't shown.
          const messages = bubbles.filter(
            (bubble): bubble is Exclude<typeof bubble, { sticker: string }> =>
              !("sticker" in bubble),
          );
          if (!messages.length)
            throw new Error(
              text(
                // Only a face, or nothing, left: nothing said (Gemma 4
                // sends a lone broken `[face=` tag).
                bubbles.length
                  ? "kazusa-results#speak-sticker"
                  : "kazusa-results#speak-empty",
                {},
                { agentId },
              ),
            );
          // To whoever they turn to; else the conversation they are in
          // here, or, in none, to themselves (`startHuddle`).
          return replied(
            await messaging.speak(
              agentId,
              senderName,
              {
                ...("sessionKey" in to ? to : { aloud: true, ...to }),
                messages,
                requestId: generateSecureUuid(),
              },
              context.assertInvocationCurrent,
              agents,
              false,
              signal,
            ),
            "said",
            agentId,
          );
        };
        return [
          {
            ...worded(
              "send_message",
              z.toJSONSchema(sendMessageSchema),
              {
                maxBubbles: messagingConfig.maxBubbles,
                stickers: names.join(", ") || "none",
              },
              offer
                ? { text: text("kazusa-tools#voice", { who: offer.to }) }
                : {},
            ),
            label: "Send Message",
            // Speech is how characters act on most turns; keep its schema
            // visible instead of behind Tool Search.
            catalogMode: "direct-only",
            async execute(_toolCallId, input: unknown, signal?: AbortSignal) {
              const { agentId, agents, config, console } = caller(context);
              const params = parseArguments(sendMessageSchema, input);
              // A chat with a person is the console's alone: who it wears
              // remembers it, but never writes there from the world.
              if (
                !console &&
                /(?:^|:)chat:direct:user:/.test(params.sessionKey)
              )
                throw new Error(
                  text("kazusa-results#persons-chat", {}, { agentId }),
                );
              // The console speaks as who it wears in its chat alone.
              if (
                console &&
                chatAddress(params.sessionKey) !==
                  chatAddress(await consoleChat(agentId))
              )
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              if (!console)
                await untilRunning(
                  deps.clock,
                  signal ? AbortSignal.any([release, signal]) : release,
                );
              // Before a group is started for it: too long a text goes nowhere.
              const lines = linesOf(params.text, agentId);
              // To a talk in person: said there while they're in it, else a text
              // to the people from it.
              const sessionKey = /(?:^|:)chat:huddle:/.test(params.sessionKey)
                ? await messaging.chatAfterTalk(
                    agentId,
                    params.sessionKey,
                    context.assertInvocationCurrent,
                    agents,
                  )
                : params.sessionKey;
              if (sessionKey === undefined)
                return await sayAloud(
                  agentId,
                  params.text,
                  { sessionKey: params.sessionKey },
                  signal,
                );
              const senderName = await characterName(api, config, agentId);
              // A sticker is sent as its description, frozen now. Any of theirs
              // is taken: the tool lists those of what they are wearing, and
              // one of other clothes is not refused. Nothing else in a text is
              // read: `*sighs*` goes as typed.
              const own = stickersOf(agentId);
              const messages = tidyBubbles(lines, false)
                .map((line) => {
                  const bubble = written(line, [], false);
                  if (!("sticker" in bubble)) return bubble;
                  const sticker = own?.stickers.get(bubble.sticker);
                  if (!sticker)
                    throw new Error(`You have no sticker "${bubble.sticker}".`);
                  return {
                    text: stickerText(senderName, sticker),
                    type: "sticker" as const,
                    sticker: { name: sticker.name, v: sticker.version },
                  };
                })
                // After every sticker is known: a refused call keeps the offer.
                .map((bubble) => {
                  if ("sticker" in bubble) return bubble;
                  if (!("voice" in bubble)) return bubble.text;
                  // Nothing said, not offered this turn, or to someone else:
                  // a text.
                  const said = spokenWords(bubble.text);
                  return said && deps.voice?.use(agentId, sessionKey)
                    ? { ...bubble, text: said }
                    : bubble.text;
                });
              // Provider call IDs can repeat within one brain session. Each
              // execution accepts a new send; retained delivery/outbox records
              // own retries without another model call.
              const requestId = generateSecureUuid();
              return replied(
                await messaging.speak(
                  agentId,
                  senderName,
                  { sessionKey, messages, requestId },
                  context.assertInvocationCurrent,
                  agents,
                  console,
                  signal,
                ),
                "sent",
                agentId,
              );
            },
          },
          {
            ...worded("speak", z.toJSONSchema(speakSchema), {
              maxBubbles: messagingConfig.maxBubbles,
              faces: offered.join(", ") || "none",
            }),
            label: "Speak",
            // Talking where they are is most turns' action, as texting is.
            catalogMode: "direct-only",
            async execute(_toolCallId, input: unknown, signal?: AbortSignal) {
              const { agentId, console } = caller(context);
              if (console)
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              await untilRunning(
                deps.clock,
                signal ? AbortSignal.any([release, signal]) : release,
              );
              const { text: said, to } = parseArguments(speakSchema, input);
              return await sayAloud(
                agentId,
                said,
                to?.length ? { members: to } : {},
                signal,
              );
            },
          },
          {
            ...worded("create_group", z.toJSONSchema(CREATE_GROUP)),
            label: "Create Group Chat",
            async execute(_id, input: unknown) {
              const { agentId, agents, console } = caller(context);
              if (console)
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              await untilRunning(deps.clock, release);
              const { members, title } = CREATE_GROUP.parse(input);
              return opened(
                await messaging.createGroup(
                  agentId,
                  members,
                  title ?? null,
                  context.assertInvocationCurrent,
                  agents,
                ),
              );
            },
          },
          {
            ...worded("list_chats", z.toJSONSchema(LIST_CHATS)),
            label: "List Chats",
            async execute(_id, input: unknown) {
              const { agentId, brain, console } = caller(context);
              const { sessionKey, query } = LIST_CHATS.parse(input);
              const own = console ? await consoleChat(agentId) : undefined;
              if (
                own &&
                sessionKey &&
                chatAddress(sessionKey) !== chatAddress(own)
              )
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              if (
                !own &&
                sessionKey &&
                /(?:^|:)chat:direct:user:/.test(sessionKey)
              )
                throw new Error(
                  text("kazusa-results#persons-chat", {}, { agentId }),
                );
              if (sessionKey) {
                const opened = await messaging.readChat(
                  agentId,
                  sessionKey,
                  context.assertInvocationCurrent,
                );
                // What they read is no longer waiting to come up. Never holds
                // the tool up behind a decision being made for them.
                if (opened?.keys.length)
                  void deps.perception
                    .readElsewhere?.(brain, opened.keys)
                    ?.catch((error: unknown) =>
                      api.logger.warn(
                        `Messaging: ${agentId} read a chat: ${String(error)}`,
                      ),
                    );
                return {
                  content: [
                    {
                      type: "text",
                      text: readChatText(opened, agentId),
                    },
                  ],
                  details: { chat: opened ?? null },
                };
              }
              const result = (
                await messaging.listChats(
                  agentId,
                  query ? { query } : {},
                  context.assertInvocationCurrent,
                )
              ).filter((chat) =>
                own
                  ? chat.sessionKey === own
                  : !chat.members.some((id) => id.startsWith("user:")),
              );
              const chats = result.map((chat) => ({
                ...chat,
                sessionKey: chatAddress(chat.sessionKey),
              }));
              // Nothing found: texting several people one by one was what
              // came next (2026-12-03), so say how to reach them together.
              return {
                content: [
                  {
                    type: "text",
                    text: chats.length
                      ? JSON.stringify(chats)
                      : text("kazusa-results#chats-none", {}, { agentId }),
                  },
                ],
                details: { chats: result },
              };
            },
          },
          {
            ...worded("manage_chat", {
              type: "object",
              properties: {
                action: {
                  type: "string",
                  enum: [
                    "rename",
                    "add_members",
                    "remove_members",
                    "leave",
                    "join",
                  ],
                },
                sessionKey: { type: "string" },
                members: {
                  type: "array",
                  items: { type: "string" },
                  minItems: 1,
                  maxItems: 99,
                  uniqueItems: true,
                },
                title: { type: "string", minLength: 1, maxLength: 160 },
              },
              required: ["action", "sessionKey"],
              additionalProperties: false,
            }),
            label: "Manage Group Chat",
            // A goodbye written before leaving is sent before leaving: in
            // parallel the leave could win and the goodbye was refused.
            executionMode: "sequential",
            async execute(_id, input: unknown) {
              const { agentId, agents, console } = caller(context);
              if (console)
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              await untilRunning(deps.clock, release);
              const params = MANAGE_CHAT.parse(input);
              if (params.action === "leave") {
                const chat = await messaging.chatOf(agentId, params.sessionKey);
                if (chat.kind === "group" && !meansToLeave(agentId, chat.id))
                  return {
                    content: [
                      {
                        type: "text",
                        text: text(
                          chat.joinable
                            ? "kazusa-results#chat-leave-open"
                            : "kazusa-results#chat-leave",
                          {},
                          { agentId },
                        ),
                      },
                    ],
                    details: { left: false },
                  };
              }
              const result = await messaging.manageChat(
                agentId,
                params,
                context.assertInvocationCurrent,
                agents,
              );
              const chat = {
                ...result,
                sessionKey: chatAddress(result.sessionKey),
              };
              return {
                content: [{ type: "text", text: JSON.stringify(chat) }],
                details: result,
              };
            },
          },
          {
            ...worded("manage_friend", z.toJSONSchema(MANAGE_FRIEND)),
            label: "Manage Friends",
            // Before a text in the same turn: adding someone who asked lets
            // the text go.
            executionMode: "sequential",
            async execute(_id, input: unknown) {
              const { agentId, console } = caller(context);
              if (console)
                throw new Error(
                  text("kazusa-results#console-elsewhere", {}, { agentId }),
                );
              await untilRunning(deps.clock, release);
              const params = parseArguments(MANAGE_FRIEND, input);
              const change = await messaging.manageFriend(
                agentId,
                params,
                context.assertInvocationCurrent,
                () => new Set(castOf(getConfig())),
              );
              return {
                content: [
                  {
                    type: "text",
                    text: text(
                      `kazusa-results#friend-${change}`,
                      {
                        who: await personName(api, params.who, getConfig()),
                        id: params.who,
                      },
                      { agentId },
                    ),
                  },
                ],
                details: { change },
              };
            },
          },
        ];
      },
    },
    {
      names: [
        "send_message",
        "speak",
        "create_group",
        "list_chats",
        "manage_chat",
        "manage_friend",
      ],
    },
  );

  registerMessagingHttp(
    api,
    messaging,
    (id) => rosterAgent(api, id, getConfig()),
    deps.players,
    {
      broadcaster: deps.broadcaster,
      getStatuses: deps.getStatuses,
      ...(deps.observer ? { observer: true } : {}),
      ...(deps.pictures ? { pictures: deps.pictures } : {}),
      ...(deps.onSent ? { onSent: deps.onSent } : {}),
      ...(deps.absence ? { absence: deps.absence } : {}),
    },
  );
  return messaging;
}
