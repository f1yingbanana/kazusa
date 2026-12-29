import { z } from "zod";

/** `plugins.entries.kazusa.config.stories`. */
export const STORIES_CONFIG = z.strictObject({
  /** Whose stories are kept: agent ids, or `everyone`, the default. */
  characters: z
    .union([z.literal("everyone"), z.array(z.string().min(1))])
    .default("everyone"),
  /** `provider/model` that reads the lines; unset, the world's chat model. */
  model: z.string().min(1).optional(),
  /** They look back once this many characters of new lines are set aside. */
  lookAfterChars: z.number().int().min(1_000).max(60_000).default(20_000),
  /** But not again before their oldest new line is this old (sim hours). */
  restHours: z.number().nonnegative().default(3),
  /** And at least this often (sim hours), when there is anything new. */
  lookAfterHours: z.number().positive().default(24),
  /** A story this strong (0 to 100) gets a page of its own in their wiki. */
  pageFrom: z.number().min(0).max(100).default(70),
});
export type StoriesConfig = z.infer<typeof STORIES_CONFIG>;
