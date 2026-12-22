import path from "node:path";
import {
  MUSIC_MAX_BYTES,
  MusicEditPayloadSchema,
  MusicLineQuerySchema,
  MusicTrackQuerySchema,
  MusicUploadQuerySchema,
  type MusicLibraryResponse,
  type MusicMisreadResponse,
  type MusicMoodResponse,
  type MusicResponse,
  type Role,
} from "@kazusa/client";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import type {
  DecisionEntry,
  DecisionRuntimeV1,
} from "openclaw/plugin-sdk/decisions";
import { z } from "zod";
import {
  pluginSkillLoader,
  type SkillLoader,
} from "../context-engine/skill-loader.ts";
import {
  readBytes,
  readJsonBody,
  sendFile,
  sendJson,
  watchesOnly,
  type RouteRegistrar,
} from "../http/helpers.ts";
import { LOCATION_CONFIG } from "../location/config.ts";
import type { MessageDelivery } from "../messaging/messaging.ts";
import type { ModelSelectionStore } from "../models/selection.ts";
import {
  addTrack,
  describeMood,
  playable,
  readMusic,
  removeMood,
  removeTrack,
  type Track,
  type TrackSets,
} from "./library.ts";

/** How much of a talk its mood is judged from. */
const TALK_LINES = 12;
/** A misreading less likely than this isn't one anybody would get. */
const CLEAR_MISREAD = 0.5;
/** The misreading that is none, among the misreads the model chooses from. */
const ORDINARY = "ordinary";
const JUDGE_MS = 5_000;
/** Lines whose answers are kept: many viewers of a talk ask about the same. */
const KEPT_LINES = 500;

/** `shared/skills/scene-music/SKILL.md` frontmatter. */
const RUBRIC = z.object({
  metadata: z.object({ rubricVersion: z.string() }),
  rubric: z.object({
    mood: z.string().min(1),
    misread: z.string().min(1),
    ordinary: z.string().min(1),
  }),
});

type Probabilities = Readonly<Record<string, number>>;

const queryOf = (url: string | undefined): Record<string, string> =>
  Object.fromEntries(new URL(url ?? "/", "http://localhost").searchParams);

const whenOf = (sets: TrackSets): Record<string, string> =>
  Object.fromEntries([...sets].map(([name, { when }]) => [name, when]));

/** A line as a script has it. */
const scripted = ({ senderName, params }: MessageDelivery): string =>
  params.type === "action"
    ? `${senderName} *${params.text}*`
    : `${senderName}: ${params.text}`;

type Answer = Promise<Probabilities | undefined>;

/**
 * Answers kept by line, the oldest dropped; a failed one is asked again.
 * Without `ask`, only one already given.
 */
function keptByLine() {
  const kept = new Map<string, Answer>();
  return (line: string, ask?: () => Answer): Answer => {
    const known = kept.get(line);
    if (known || !ask) return known ?? Promise.resolve(undefined);
    const answer = ask();
    kept.set(line, answer);
    const [oldest] = kept.keys();
    if (kept.size > KEPT_LINES && oldest !== undefined) kept.delete(oldest);
    const forget = () => {
      if (kept.get(line) === answer) kept.delete(line);
    };
    answer.then((value) => {
      if (!value) forget();
    }, forget);
    return answer;
  };
}

export interface MusicDeps {
  readonly selection: Pick<ModelSelectionStore, "read" | "update">;
  readonly evaluate: DecisionRuntimeV1["evaluate"];
  /** A line said face to face and those before it (`Messaging.talkUpTo`). */
  readonly talkUpTo: (
    messageId: string,
    limit: number,
  ) => Promise<readonly MessageDelivery[]>;
  readonly skills?: Pick<SkillLoader, "loadSkillDocument">;
}

/**
 * The music under a scene: the world's tracks, how its owner changes them, and
 * the decision model's judgment of a talk's mood and of what one line sounds
 * like on its own. Each line is judged once however many watch, and for
 * visitors only where the owner said so: else they hear what was judged for
 * someone who plays (`auth.md`). What plays, and when it changes, is the
 * client's (`lib/music/`).
 */
export function registerMusic(
  api: OpenClawPluginApi,
  route: RouteRegistrar,
  deps: MusicDeps,
): void {
  const { wikiDir } = LOCATION_CONFIG.parse(api.pluginConfig?.location ?? {});
  const dir = path.join(path.dirname(wikiDir), "music");
  const settings = async () => {
    const { musicOff, musicForVisitors } = await deps.selection.read();
    return { on: !musicOff, visitors: Boolean(musicForVisitors) };
  };
  /** Whether a line may be judged for this viewer, or only an answer reused. */
  const asksFor = async (role: Role): Promise<boolean> =>
    !watchesOnly(role) || (await settings()).visitors;
  const skills = deps.skills ?? pluginSkillLoader(api);

  const judge = async (
    question: "mood" | "misread",
    state: DecisionEntry,
    choices: Readonly<Record<string, string>>,
  ): Promise<Probabilities | undefined> => {
    const { metadata, rubric } = RUBRIC.parse(
      (await skills.loadSkillDocument("scene-music")).frontmatter,
    );
    const outcome = await deps.evaluate(
      {
        state,
        questions: {
          [question]: {
            type: "choice",
            instructions: rubric[question],
            criteria:
              question === "misread"
                ? { ...choices, [ORDINARY]: rubric.ordinary }
                : choices,
          },
        },
      },
      {
        purpose: `music.${question}`,
        rubricVersion: metadata.rubricVersion,
        timeoutMs: JUDGE_MS,
        signal: AbortSignal.timeout(JUDGE_MS),
      },
    );
    if (outcome.status !== "ok") return undefined;
    const answer = outcome.result.answers[question];
    return answer?.type === "choice" ? answer.probabilities : undefined;
  };
  let moodAt = keptByLine();
  let misreadOf = keptByLine();

  const trackUrl = (mood: string, { name, version }: Track) =>
    `/kazusa/music/track?${new URLSearchParams({ mood, name, v: version })}`;

  const libraryNow = async (): Promise<MusicLibraryResponse> => {
    const { moods, misreads } = readMusic(dir);
    const listed = (sets: TrackSets) =>
      [...sets].map(([name, { when, tracks }]) => ({
        name,
        when,
        tracks: tracks.map((track) => ({
          name: track.name,
          url: trackUrl(name, track),
          bytes: track.bytes,
        })),
      }));
    return {
      ...(await settings()),
      moods: listed(moods),
      misreads: listed(misreads),
    };
  };
  /** Answers given before a change were chosen from other descriptions. */
  const changed = async (): Promise<MusicLibraryResponse> => {
    moodAt = keptByLine();
    misreadOf = keptByLine();
    return await libraryNow();
  };

  // `GET /kazusa/music`: every track that can play, by mood.
  route("music", "GET", async (_req, res) => {
    const { moods, misreads } = readMusic(dir);
    const { on } = await settings();
    const urls = (sets: TrackSets) =>
      Object.fromEntries(
        on
          ? [...playable(sets)].map(([mood, { tracks }]) => [
              mood,
              tracks.map((track) => trackUrl(mood, track)),
            ])
          : [],
      );
    sendJson(res, 200, {
      moods: urls(moods),
      misreads: urls(misreads),
    } satisfies MusicResponse);
  });

  route("music/library", "GET", async (_req, res) => {
    sendJson(res, 200, await libraryNow());
  });

  route("music/edit", "POST", async (req, res) => {
    const edit = MusicEditPayloadSchema.parse(await readJsonBody(req));
    switch (edit.action) {
      case "settings":
        await deps.selection.update({
          ...(edit.on === undefined ? {} : { musicOff: !edit.on }),
          ...(edit.visitors === undefined
            ? {}
            : { musicForVisitors: edit.visitors }),
        });
        break;
      case "describe":
        if (edit.name === ORDINARY)
          throw new Error(`"${ORDINARY}" is taken. Use another name.`);
        describeMood(dir, edit.kind, edit.name, edit.when);
        break;
      case "remove":
        removeMood(dir, edit.name);
        break;
      case "remove-track":
        removeTrack(dir, edit.name, edit.track);
        break;
    }
    sendJson(res, 200, await changed());
  });

  // `POST /kazusa/music/upload?mood=&track=`: a track's bytes.
  route("music/upload", "POST", async (req, res) => {
    const { mood, track } = MusicUploadQuerySchema.parse(queryOf(req.url));
    let bytes: Buffer;
    try {
      bytes = await readBytes(req, MUSIC_MAX_BYTES);
    } catch {
      throw new Error("That track is larger than 20 MB.");
    }
    addTrack(dir, mood, track, bytes);
    sendJson(res, 200, await changed());
  });

  // `GET /kazusa/music/track?mood=&name=&v=`: one track.
  route("music/track", "GET", async (req, res) => {
    const query = MusicTrackQuerySchema.parse(queryOf(req.url));
    const { moods, misreads } = readMusic(dir);
    // Only names the library lists reach the filesystem.
    const track = (
      moods.get(query.mood) ?? misreads.get(query.mood)
    )?.tracks.find(({ name }) => name === query.name);
    if (!track) {
      sendJson(res, 404, {
        error: `Track not found: ${query.mood}/${query.name}`,
      });
      return;
    }
    res.writeHead(200, {
      "Content-Type": track.contentType,
      "Content-Length": track.bytes,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    await sendFile(res, track.file);
  });

  // `GET /kazusa/music/mood?message=`: a talk's mood as of a line.
  route("music/mood", "GET", async (req, res, role) => {
    const { message } = MusicLineQuerySchema.parse(queryOf(req.url));
    const ask = async (): Promise<Probabilities | undefined> => {
      const choices = whenOf(playable(readMusic(dir).moods));
      const [first, ...others] = Object.keys(choices);
      const talk = await deps.talkUpTo(message, TALK_LINES);
      const last = talk.at(-1);
      if (!last || first === undefined) return undefined;
      if (!others.length) return { [first]: 1 };
      const time = new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }).format(last.timestamp);
      return await judge(
        "mood",
        { time, recentLines: talk.map(scripted) },
        choices,
      );
    };
    const { on } = await settings();
    const moods = on
      ? await moodAt(message, (await asksFor(role)) ? ask : undefined)
      : undefined;
    sendJson(res, 200, { moods: moods ?? {} } satisfies MusicMoodResponse);
  });

  // `GET /kazusa/music/misread?message=`: the line, with the talk left out.
  route("music/misread", "GET", async (req, res, role) => {
    const { message } = MusicLineQuerySchema.parse(queryOf(req.url));
    const misreads = playable(readMusic(dir).misreads);
    const ask = async () => {
      const [line] = await deps.talkUpTo(message, 1);
      if (!line || !misreads.size) return undefined;
      return await judge(
        "misread",
        { line: line.params.text },
        whenOf(misreads),
      );
    };
    const { on } = await settings();
    const taken = on
      ? await misreadOf(message, (await asksFor(role)) ? ask : undefined)
      : undefined;
    const [misread] =
      Object.entries(taken ?? {}).find(
        ([name, likely]) => misreads.has(name) && likely >= CLEAR_MISREAD,
      ) ?? [];
    sendJson(res, 200, {
      ...(misread === undefined ? {} : { misread }),
    } satisfies MusicMisreadResponse);
  });
}
