import "@fontsource/ibm-plex-mono/latin-400.css";
import { WorldLoadingGlitch } from "@/features/setup/world-loading-glitch";
import "@/features/setup/story.css";

export default function WorldLoadingPreview() {
  return (
    <main className="world-wait min-h-dvh" data-reveal-on-mount>
      <WorldLoadingGlitch />
    </main>
  );
}
