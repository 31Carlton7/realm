/**
 * In an agent view's own frame, the preload also hears the person's presses, first, in the capture
 * phase, in its isolated world where `isTrusted` cannot be forged and the page cannot reach. A press is
 * the physical act: a primary button let go in the frame it went down in, or Enter or Space going down
 * (not held) on anything but a field being typed in. Each goes to main synchronously, before the page's
 * own handlers run, so the gesture is in main's book before the page can ask to spend it
 * (main/agent-view-gestures.ts). Clicks count for nothing: one press makes several (the key's own click,
 * a label's click on its control, a form's click on its submit button), and an accessibility press or an
 * agent's is a click with no hand behind it.
 * A key press is reported as one, and main keeps it only while the view is armed: a press going down in
 * the frame arms it, as the person putting focus there themselves, and the frame losing focus disarms
 * it. Nothing a view can do arms it: its own focus() or a timer is not a press.
 * Frames inside a view (about:blank, srcdoc) report nothing.
 */
export function reportGestures(target: Pick<Window, "addEventListener">, report: (by: "pointer" | "key") => void, arm: (on: boolean) => void): void {
  let down = false;
  target.addEventListener("pointerdown", (e) => {
    down = e.isTrusted && e.isPrimary && e.button === 0;
    if (down) arm(true);
  }, true);
  target.addEventListener("blur", (e) => { if (e.target === target) arm(false); }, true);
  target.addEventListener("pointercancel", () => { down = false; }, true);
  target.addEventListener("pointerup", (e) => {
    const pressed = down && e.isTrusted && e.isPrimary && e.button === 0;
    down = false;
    if (pressed) report("pointer");
  }, true);
  target.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.repeat || e.isComposing) return;
    const typing = typingIn(e);
    if (e.key === " " ? typing === null : e.key === "Enter" && typing !== "text") report("key");
  }, true);
}

/** Input types whose Space presses them, as it does a button. Every other input takes typed text. */
const PRESSED_INPUTS = new Set(["button", "checkbox", "radio", "submit", "reset", "image", "file", "color", "range"]);

/** What the key went to, read from the innermost target so a field in an open shadow root counts too:
 *  "line" for a one-line field, where Enter submits its form, "text" for a textarea, a select or
 *  editable content, where Enter is typing, and null for anything else. */
function typingIn(e: KeyboardEvent): "line" | "text" | null {
  const el = (e.composedPath()[0] ?? e.target) as HTMLElement | null;
  if (!el?.tagName) return null;
  if (el.tagName === "INPUT") return PRESSED_INPUTS.has((el as HTMLInputElement).type) ? null : "line";
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return "text";
  return el.isContentEditable ? "text" : null;
}
