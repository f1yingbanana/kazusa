/**
 * Follows one pointer from a press until it lets go. It listens on the window,
 * so the release still arrives if what was pressed leaves the page meanwhile (a
 * marker hidden by a zoom). `stop` hears whether it was let go (`true`) or
 * cancelled; the function returned ends it early, as Escape does.
 */
export function trackPointer(
  event: React.PointerEvent,
  {
    move,
    stop,
  }: {
    readonly move: (event: PointerEvent) => void;
    readonly stop: (keep: boolean) => void;
  },
): (keep: boolean) => void {
  const pointerId = event.pointerId;
  try {
    event.currentTarget.setPointerCapture(pointerId);
  } catch {
    // Not every pointer can be captured (a synthetic one); the window still hears it.
  }
  let done = false;
  const onMove = (moved: PointerEvent) => {
    if (moved.pointerId === pointerId) move(moved);
  };
  const onEnd = (ended: PointerEvent) => {
    if (ended.pointerId === pointerId) finish(ended.type === "pointerup");
  };
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
    stop(keep);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onEnd);
  window.addEventListener("pointercancel", onEnd);
  return finish;
}
