import path from "node:path";
import { resolveStateDir } from "../state-dir.ts";

/**
 * Where sent pictures are kept, relative to the world with `/`: under `.state`
 * with the chats that show them, so a game save takes them too (`saves.ts`).
 */
export const SENT_PICTURES = ".state/kazusa/sent-pictures";

export const sentPicturesDir = (stateDir: string = resolveStateDir()): string =>
  path.join(stateDir, "kazusa", "sent-pictures");
