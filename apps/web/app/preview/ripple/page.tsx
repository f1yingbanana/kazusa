import { LoadingRipple } from "@/features/setup/loading-ripple";
import "@/features/setup/story.css";

export default function RipplePreview() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#081521] text-white">
      <div role="status" aria-label="Loading">
        <LoadingRipple className="size-24" />
      </div>
    </main>
  );
}
