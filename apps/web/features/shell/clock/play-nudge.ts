/**
 * Whether to tell the owner time is waiting on them: the clock is paused,
 * nobody has ever pressed play, and it isn't paused because a provider stopped
 * it (that has its own notice). A new world starts paused, and an owner who
 * never presses play sees nobody move.
 */
export function waitsOnPlay({
  canManage,
  speed,
  held,
  firstPlay,
}: {
  canManage: boolean;
  speed: number;
  held: boolean;
  /** When play was first pressed; undefined while that isn't known yet. */
  firstPlay: string | null | undefined;
}): boolean {
  return canManage && speed === 0 && !held && firstPlay === null;
}
