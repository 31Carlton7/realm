import { prefersReducedMotion } from "../../reduced-motion";

/* A landed prompt rests this far below the inner edge of the transcript's top fade band, the room
   each user turn already keeps from the one before it, so the blur never reaches its top. */
const LAND_GAP = 16;

export function landingInset(scroller: HTMLElement): number {
  return (parseFloat(getComputedStyle(scroller).getPropertyValue("--fade-top-h")) || 40) + LAND_GAP;
}

export function reserveLandingRoom(scroller: HTMLElement, tail: HTMLElement, row: HTMLElement, inset: number): number {
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const target = Math.max(0, row.getBoundingClientRect().top - origin - inset);
  const naturalHeight = tail.getBoundingClientRect().top - origin + parseFloat(getComputedStyle(scroller).paddingBottom || "0");
  tail.style.height = `${Math.max(0, Math.ceil(target + scroller.clientHeight - naturalHeight))}px`;
  return target;
}

export function landPrompt(
  scroller: HTMLElement, row: HTMLElement, target: () => number, write: (top: number) => void, finish: () => void,
): (() => void) | null {
  const style = getComputedStyle(scroller);
  const duration = style.getPropertyValue("--dur-land").trim();
  const ms = parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000);
  if (!ms || prefersReducedMotion()) {
    write(target());
    return null;
  }

  const below = row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - scroller.clientHeight;
  const destination = target();
  const from = Math.min(destination, scroller.scrollTop + Math.max(0, below + parseFloat(style.paddingBottom || "0")));
  write(from);
  if (from === destination) return null;

  // Let the browser evaluate the motion token's easing for the native scroll offset.
  const effect = new KeyframeEffect(null, [], { duration: ms, easing: style.getPropertyValue("--ease-land").trim(), fill: "both" });
  const clock = new Animation(effect, document.timeline);
  clock.play();
  let frame = requestAnimationFrame(function step() {
    const progress = effect.getComputedTiming().progress ?? 0;
    write(target() - (destination - from) * (1 - progress));
    if (progress < 1) frame = requestAnimationFrame(step);
    else { clock.cancel(); finish(); }
  });
  return () => { cancelAnimationFrame(frame); clock.cancel(); };
}
