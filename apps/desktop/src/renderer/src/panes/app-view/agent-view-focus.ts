import { isAgentViewUrl } from "@realm/contracts";

export type ViewFocusBridge = { tabbedIn(url: string): void; armed(url: string): boolean; disarm(): void };

/** What Tab or Shift+Tab moves focus to from `from`, in the order the browser walks: positive tabindex
 *  first, then document order. Close enough to say whether the next stop is a view's frame; a miss only
 *  leaves the view unarmed. Frames in `held` count though Realm made them inert. */
export function nextTabStop(doc: Document, from: Element | null, back: boolean, held: ReadonlySet<Element> = new Set()): Element | null {
  const stops = [...doc.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable='true'], [contenteditable='']")]
    .filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !(el instanceof HTMLInputElement && el.type === "hidden")
      && !(held.has(el) ? el.parentElement?.closest("[hidden], [inert]") : el.closest("[hidden], [inert]"))
      && doc.defaultView?.getComputedStyle(el).visibility !== "hidden")
    .map((el, i) => ({ el, i }))
    .sort((a, b) => (a.el.tabIndex || Infinity) - (b.el.tabIndex || Infinity) || a.i - b.i)
    .map(({ el }) => el);
  const at = from ? stops.indexOf(from as HTMLElement) : -1;
  if (at === -1) return (back ? stops.at(-1) : stops[0]) ?? null;
  return stops[back ? at - 1 : at + 1] ?? null;
}

/**
 * A view that moves focus into itself, on a timer say, would take the keys the person is typing in
 * the prompter. Chromium refuses that focus to a frame with no press in it (AGENT_VIEW_ALLOW); this is
 * Realm's own half, for the seconds after a press when Chromium would allow it. Any key or focus
 * change in Realm's page disarms every view in the window. Focus that lands in a view's frame stays
 * only when the view is armed: by a press in it (the frame preload, before focus moves), or here by the
 * person's Tab when the view's frame is that Tab's next stop. Any other time Realm takes focus back,
 * and makes the frame inert: giving focus back to the prompter does not move the keyboard out of a frame
 * of its own process, while an inert frame can neither hold focus nor take it again. The person's
 * pointer moving over the frame, or their Tab toward it, lifts that; it stays lifted while the pointer is
 * over the frame, so their click lands.
 */
export function keepFocusFromViews(win: Window, bridge: ViewFocusBridge): () => void {
  const doc = win.document;
  let last: HTMLElement | null = null;
  let tabbedTo: HTMLIFrameElement | null = null;
  let tabWait: ReturnType<typeof setTimeout> | undefined;
  const held = new Set<HTMLIFrameElement>();
  let pointerIn: HTMLIFrameElement | null = null;
  const lift = (frame: HTMLIFrameElement) => { held.delete(frame); frame.removeAttribute("inert"); };
  const viewFrame = (el: EventTarget | null): HTMLIFrameElement | null =>
    el instanceof HTMLIFrameElement && isAgentViewUrl(el.src) ? el : null;
  const notTabbed = () => {
    if (!tabbedTo) return;
    tabbedTo = null;
    clearTimeout(tabWait);
    bridge.disarm();
  };

  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted) return;
    tabbedTo = null;
    clearTimeout(tabWait);
    bridge.disarm();
    if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
    const to = viewFrame(nextTabStop(doc, doc.activeElement, e.shiftKey, held));
    if (!to) return;
    lift(to);
    tabbedTo = to;
    bridge.tabbedIn(to.src);
    // Tab into a frame of its own process lands a moment later; one that never lands is undone.
    tabWait = setTimeout(() => { if (doc.activeElement !== tabbedTo) notTabbed(); else tabbedTo = null; }, 1000);
  };
  const giveBack = (frame: HTMLIFrameElement) => {
    if (frame !== pointerIn) { held.add(frame); frame.setAttribute("inert", ""); }
    frame.blur();
    if (last?.isConnected && last !== frame) last.focus({ preventScroll: true });
  };
  const taken = () => {
    const frame = viewFrame(doc.activeElement);
    if (!frame || frame === tabbedTo) return;
    notTabbed();
    if (bridge.armed(frame.src)) return;
    giveBack(frame);
    // A frame of its own process can hold the keyboard for a moment after Realm's page took focus back.
    win.setTimeout(() => { if (doc.activeElement === frame && !bridge.armed(frame.src)) giveBack(frame); }, 0);
  };
  const onFocusIn = (e: FocusEvent) => {
    if (viewFrame(e.target)) { taken(); return; }
    if (e.target instanceof HTMLElement) last = e.target;
    pointerIn = null;
    notTabbed();
    bridge.disarm();
  };
  const onBlur = (e: FocusEvent) => { if (e.target === win) taken(); };
  const onPointer = (e: PointerEvent) => {
    if (!e.isTrusted) return;
    const over = (frame: HTMLIFrameElement) => {
      const r = frame.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
    };
    if (pointerIn && !over(pointerIn)) pointerIn = null;
    for (const frame of held) {
      if (!frame.isConnected) held.delete(frame);
      else if (over(frame)) { lift(frame); pointerIn = frame; }
    }
  };

  win.addEventListener("keydown", onKey, true);
  doc.addEventListener("focusin", onFocusIn, true);
  win.addEventListener("blur", onBlur, true);
  win.addEventListener("pointermove", onPointer, true);
  return () => {
    clearTimeout(tabWait);
    win.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("focusin", onFocusIn, true);
    win.removeEventListener("blur", onBlur, true);
    win.removeEventListener("pointermove", onPointer, true);
  };
}
