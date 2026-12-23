/** Where worlds are published to; null where nowhere takes them. */
export interface PublishRegistry {
  readonly name: string | null;
}

/** What publishing the world would send (`scripts/world.mjs publish-check`). */
export interface PublishCheck {
  /** Why it can't be published as it is, if it can't. */
  readonly problem: "not-yours" | "unnamed" | "too-big" | null;
  readonly name: string;
  readonly description: string;
  /** Whether it has been published before, so this is an update. */
  readonly published: boolean;
  /** Everyone in it, by id. */
  readonly characters: readonly string[];
  /** How many of them have slept here, so remember more than was written. */
  readonly lived: number;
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
        /** Whether others can start it now, or a person looks at it first. */
        readonly listed: boolean;
        /** Its page there. */
        readonly page: string;
      }
    | { readonly ok: false; readonly error: string }
    | null;
}

async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) throw new Error(body.error ?? response.statusText);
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
