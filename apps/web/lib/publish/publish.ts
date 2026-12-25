import type {
  PublishError,
  PublishProblem,
} from "../../../kazusa/plugins/kazusa/src/world/publish.ts";

export type PublishTrouble = PublishError["about"];

/** Why something failed: `about`, where the page has words for it. */
export interface PublishFailure {
  readonly error: string;
  readonly about?: PublishTrouble;
}

/** What publishing the world would send (`scripts/world.mjs publish-check`). */
export interface PublishCheck {
  /** Why it can't be published as it is, if it can't. */
  readonly problem: Exclude<PublishProblem, "changed"> | null;
  readonly name: string;
  readonly description: string;
  /** Its page at the registry, once it has been published: this is an update. */
  readonly page: string | null;
  /** The published version this world is on. */
  readonly version: number | null;
  /** The newest version there, while the world is `behind` it. */
  readonly behind: {
    readonly version: number;
    readonly commit: string;
    /** How many files it changed, once it's downloaded. */
    readonly changed: number | null;
  } | null;
  readonly characters: number;
  readonly pages: number;
  readonly pictures: number;
  readonly voices: number;
  /** Files of the world that can't be published. */
  readonly skipped: readonly string[];
}

export type PublishAnswer =
  | PublishCheck
  /** Nowhere takes worlds, or it can't be reached. */
  | { readonly problem: "unavailable" };

/** How publishing is going (`GET /publish`). */
export interface PublishState {
  readonly publishing: {
    readonly stage: "starting" | "confirming" | "sending" | "checking";
    readonly percent: number;
    /** While `confirming`: the registry's page for it, which gives a code. */
    readonly url?: string;
    /** Whether the code just given was wrong. */
    readonly wrong?: boolean;
  } | null;
  /** How the last one ended, until the next starts. */
  readonly last:
    | {
        readonly ok: true;
        readonly version: number;
        /** Whether others can start it now, or a person looks at it first. */
        readonly listed: boolean;
        /** Its page there. */
        readonly page: string;
      }
    | ({ readonly ok: false } & PublishFailure)
    | null;
}

async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = (await response.json().catch(() => ({}))) as T &
    Partial<PublishFailure>;
  if (!response.ok) throw new Error(body.error ?? response.statusText);
  return body;
}

export const PUBLISH_KEY = "/publish";
export const PUBLISH_CHECK_KEY = "/publish?check=1";

export const fetchPublish = (url: string) => ask<PublishState>(url);
export const fetchPublishCheck = (url: string) => ask<PublishAnswer>(url);

const send = (method: string, body: object) =>
  ask(PUBLISH_KEY, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** `over` is the commit of a newer version, to publish without its changes. */
export const startPublish = (over?: string) => send("POST", { over });

export const sendCode = (code: string) => send("PUT", { code });

export const cancelPublish = () => ask(PUBLISH_KEY, { method: "DELETE" });
