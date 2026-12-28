/**
 * In an agent view's own frame, the preload also hears the person's presses, first, in the capture
 * phase, in its isolated world where `isTrusted` cannot be forged and the page cannot reach. A press is
 * the physical act: a primary button let go in the frame it went down in, or Enter or Space going down
 * (not held). Each goes to main synchronously, before the page's own handlers run, so the gesture is in
 * main's book before the page can ask to spend it (main/agent-view-gestures.ts). Clicks count for
 * nothing: one press makes several (the key's own click, a label's click on its control, a form's click
 * on its submit button), and an accessibility press or an agent's is a click with no hand behind it.
 * Frames inside a view (about:blank, srcdoc) report nothing.
 */
export function reportGestures(target: Pick<Window, "addEventListener">, report: () => void): void {
  let down = false;
  target.addEventListener("pointerdown", (e) => { down = e.isTrusted && e.isPrimary && e.button === 0; }, true);
  target.addEventListener("pointercancel", () => { down = false; }, true);
  target.addEventListener("pointerup", (e) => {
    const pressed = down && e.isTrusted && e.isPrimary && e.button === 0;
    down = false;
    if (pressed) report();
  }, true);
  target.addEventListener("keydown", (e) => {
    if (e.isTrusted && !e.repeat && (e.key === "Enter" || e.key === " ")) report();
  }, true);
}
