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

/** Where worlds are published to; null where nowhere takes them. */
export interface PublishRegistry {
  readonly name: string | null;
}

/** What publishing the world would send (`scripts/world.mjs publish-check`). */
export interface PublishCheck {
  /** Why it can't be published as it is, if it can't. */
  readonly problem: Exclude<PublishProblem, "no-user" | "changed"> | null;
  readonly name: string;
  readonly description: string;
  /** Whether it was started from its page there, so it may be somebody else's. */
  readonly copy: boolean;
  /** Its page at the registry, once it has been published: this is an update. */
  readonly page: string | null;
  /** The published version this world is on. */
  readonly version: number | null;
  /** The newest version there, when the registry answered. */
  readonly newest: number | null;
  readonly characters: number;
  readonly pages: number;
  readonly pictures: number;
  readonly voices: number;
  readonly bytes: number;
  /** Files of the world that can't be published. */
  readonly skipped: readonly string[];
}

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
  if (!response.ok)
    throw new Error(body.error ?? response.statusText, { cause: body.about });
  return body;
}

export const PUBLISH_KEY = "/publish";
export const PUBLISH_CHECK_KEY = "/publish?check=1";
export const PUBLISH_REGISTRY_KEY = "/publish?registry=1";

export const fetchPublish = (url: string) => ask<PublishState>(url);
export const fetchPublishCheck = (url: string) => ask<PublishCheck>(url);

export const fetchPublishRegistry = (url: string) => ask<PublishRegistry>(url);

export const startPublish = () => ask(PUBLISH_KEY, { method: "POST" });

export const sendCode = (code: string) =>
  ask(PUBLISH_KEY, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });

export const cancelPublish = () => ask(PUBLISH_KEY, { method: "DELETE" });
