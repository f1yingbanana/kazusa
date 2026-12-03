/**
 * Animations in a list that re-sorts as the world moves (`[data-steady]`)
 * survive their element being moved. A browser restarts an element's CSS
 * animations when it is moved in the document, and when one chat rose to the
 * top every row after it was moved: each presence ring and typing dot jumped
 * back to its first frame and a talk group's entrance played again, a flicker
 * on every change of order (2026-12-03). A looping animation is locked to the
 * document's clock, so a restart lands where it was; a one-off plays once per
 * element.
 */
const played = new WeakMap<Element, Set<string>>();

interface Named {
  readonly animationName?: string;
  startTime: CSSNumberish | null;
  readonly effect: AnimationEffect | null;
  finish(): void;
}

function animationsOf(event: AnimationEvent): Named[] {
  const element = event.target;
  if (!(element instanceof Element) || !element.closest("[data-steady]"))
    return [];
  if (typeof element.getAnimations !== "function") return [];
  return (element.getAnimations() as unknown as Named[]).filter(
    (animation) => animation.animationName === event.animationName,
  );
}

function started(event: AnimationEvent): void {
  const element = event.target as Element;
  for (const animation of animationsOf(event)) {
    if (animation.effect?.getTiming().iterations === Infinity)
      animation.startTime = 0;
    else if (played.get(element)?.has(event.animationName)) animation.finish();
  }
}

function ended(event: AnimationEvent): void {
  const element = event.target;
  if (!(element instanceof Element) || !element.closest("[data-steady]"))
    return;
  const names = played.get(element) ?? new Set<string>();
  names.add(event.animationName);
  played.set(element, names);
}

/** Listens for the whole document; returns how to stop. */
export function installSteadyAnimations(): () => void {
  document.addEventListener("animationstart", started, true);
  document.addEventListener("animationend", ended, true);
  return () => {
    document.removeEventListener("animationstart", started, true);
    document.removeEventListener("animationend", ended, true);
  };
}
