import { isAgentViewUrl } from "@realm/contracts";

export type ViewFocusBridge = { tabbedIn(url: string): void; armed(url: string): boolean };

/**
 * A view that moves focus into itself, on a timer say, would take the keys the person is typing in
 * the prompter. Focus that lands in a view's frame stays only when the person put it there: a press in
 * the view (armed by the frame preload before focus moves) or their Tab from Realm's page, which arms
 * the view here. Any other time Realm takes the focus straight back to where it was.
 * The Tab is the one Realm's page heard; it counts only for focus that moves in the same task, as that
 * key's own default action does.
 */
export function keepFocusFromViews(win: Window, bridge: ViewFocusBridge): () => void {
  const doc = win.document;
  let tabbing = false;
  let last: HTMLElement | null = null;
  const viewFrame = (el: Element | null): HTMLIFrameElement | null =>
    el instanceof HTMLIFrameElement && isAgentViewUrl(el.src) ? el : null;

  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.key !== "Tab" || tabbing) return;
    tabbing = true;
    win.setTimeout(() => { tabbing = false; }, 0);
  };
  const taken = () => {
    const frame = viewFrame(doc.activeElement);
    if (!frame) return;
    if (tabbing) { bridge.tabbedIn(frame.src); return; }
    if (bridge.armed(frame.src)) return;
    if (last?.isConnected && last !== frame) last.focus({ preventScroll: true });
    else frame.blur();
  };
  const onFocusIn = (e: FocusEvent) => {
    if (viewFrame(e.target as Element)) taken();
    else if (e.target instanceof HTMLElement) last = e.target;
  };
  const onBlur = (e: FocusEvent) => { if (e.target === win) taken(); };

  win.addEventListener("keydown", onKey, true);
  doc.addEventListener("focusin", onFocusIn, true);
  win.addEventListener("blur", onBlur, true);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("focusin", onFocusIn, true);
    win.removeEventListener("blur", onBlur, true);
  };
}
