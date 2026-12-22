import { sceneVoiceKey, type SceneLine } from "../scene/state";
import { playVoice } from "../voice/player";
import { applySceneEvent, useSceneStore } from "./scene-state";

export function isCurrentSceneVoice(chatId: string, line: SceneLine): boolean {
  const key = sceneVoiceKey(line);
  return (
    key !== undefined &&
    key === sceneVoiceKey(useSceneStore.getState().scenes[chatId]?.line)
  );
}

/** Keep the matching caption while the clip is audible and stop on a jump. */
export async function playSceneVoice(
  chatId: string,
  line: SceneLine,
  clip: Blob,
  session?: AbortSignal,
): Promise<boolean | undefined> {
  const key = sceneVoiceKey(line);
  if (!key || !isCurrentSceneVoice(chatId, line) || session?.aborted)
    return undefined;

  const controller = new AbortController();
  const token = Symbol();
  const cancel = () => controller.abort();
  const unsubscribe = useSceneStore.subscribe(() => {
    if (!isCurrentSceneVoice(chatId, line)) cancel();
  });
  session?.addEventListener("abort", cancel, { once: true });
  try {
    const played = await playVoice(clip, {
      signal: controller.signal,
      onPlaying: () =>
        applySceneEvent(chatId, { type: "voice-start", token, key }),
    });
    return controller.signal.aborted ? undefined : played;
  } finally {
    unsubscribe();
    session?.removeEventListener("abort", cancel);
    applySceneEvent(chatId, { type: "voice-end", token, at: Date.now() });
  }
}
