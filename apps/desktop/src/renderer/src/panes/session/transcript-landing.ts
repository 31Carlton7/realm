import { prefersReducedMotion } from "../../reduced-motion";

/* A landed prompt rests this far below the inner edge of the transcript's top fade band, the room
   each user turn already keeps from the one before it, so the blur never reaches its top. */
const LAND_GAP = 16;

export function landingInset(scroller: HTMLElement): number {
  return (parseFloat(getComputedStyle(scroller).getPropertyValue("--fade-top-h")) || 40) + LAND_GAP;
}

export function reserveLandingRoom(scroller: HTMLElement, tail: HTMLElement, row: HTMLElement, inset: number): number {
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  // Where the row is laid out, not where the lift it may be riding has it this frame.
  const lift = parseFloat(getComputedStyle(row).translate.split(" ")[1] ?? "") || 0;
  const target = Math.max(0, row.getBoundingClientRect().top - lift - origin - inset);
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

  const pad = parseFloat(style.paddingBottom || "0");
  const below = row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - scroller.clientHeight;
  const destination = target();
  const from = Math.min(destination, scroller.scrollTop + Math.max(0, below + pad));
  write(from);
  /* Where a scrolled landing starts the row, just above the prompter. A row the scroll cannot carry
     from there (a short transcript, an empty session's first prompt) is lifted to that line and rides
     the same clock up; one taller than the room above the prompter rises top first. */
  const top = scroller.getBoundingClientRect().top, line = top + scroller.clientHeight - pad;
  const rect = row.getBoundingClientRect();
  const lift = Math.max(0, Math.round(line - (rect.height > line - top ? rect.top : rect.bottom)));
  if (from === destination && !lift) return null;

  // Let the browser evaluate the motion token's easing for the native scroll offset and the lift.
  const effect = new KeyframeEffect(lift ? row : null, lift ? [{ translate: `0 ${lift}px` }, { translate: "0 0" }] : [],
    { duration: ms, easing: style.getPropertyValue("--ease-land").trim(), fill: "both" });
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
