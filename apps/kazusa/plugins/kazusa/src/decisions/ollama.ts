import { PROVIDERS } from "@kazusa/client";
import type { OpenClawConfig } from "openclaw/plugin-sdk/core";
import { z } from "zod";

/**
 * Decision models on the player's Ollama: whatever they've installed that
 * Ollama says makes decisions, so a new one needs no change here. OpenClaw's
 * own Ollama catalog leaves these out, as they can't chat.
 */
export const OLLAMA = "ollama";

const DEFAULT_ADDRESS =
  PROVIDERS.find(({ id }) => id === OLLAMA)?.address ??
  "http://127.0.0.1:11434";

/** Where Ollama runs, as OpenClaw reads it: its root, without `/v1`. */
export const ollamaRoot = (address: string | undefined): string =>
  (address?.trim() || DEFAULT_ADDRESS)
    .replace(/\/+$/, "")
    .replace(/\/v1$/i, "");

export const ollamaAddress = (config: OpenClawConfig): string =>
  ollamaRoot(config.models?.providers?.[OLLAMA]?.baseUrl);

const TagsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string().min(1),
      capabilities: z.array(z.string()).nullish(),
    }),
  ),
});

const LIST_MS = 3_000;

/** The names of its decision models; none while it doesn't answer. */
export async function ollamaDecisionModels(
  root: string,
  key: string | undefined,
  request: typeof fetch = fetch,
): Promise<string[]> {
  try {
    const response = await request(`${root}/api/tags`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(LIST_MS),
    });
    if (!response.ok) return [];
    return TagsSchema.parse(await response.json())
      .models.filter(({ capabilities }) => capabilities?.includes("decision"))
      .map(({ name }) => name)
      .toSorted((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}
