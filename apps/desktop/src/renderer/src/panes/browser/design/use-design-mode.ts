import { useCallback, useEffect, useRef, useState } from "react";
import type { StoreApi } from "zustand";
import type { BrowserPickedElement, DesignAsk, DesignEdit, DesignElement, DesignTheme } from "@realm/contracts";
import type { IconName } from "@realm/ui";
import { modelLabel } from "@realm/view";
import type { AppState } from "../../../state/store";
import { getBrowserBridges } from "../browser-client";
import { sessionForPick } from "../pick-target";

export interface DesignSelection { sessionId: string; element: DesignElement; picked: BrowserPickedElement }

/** One inspector edit kept for the change request: what the field read before, and what it says now. */
export interface DesignChange { label: string; from: string; to: string; edits: DesignEdit[] }

/** One element's pending edits, keyed by field. `element` and `picked` are from the pick that made the
 *  first edit, so they describe the page as it was before any of them. */
export interface DesignGroup { element: DesignElement; picked: BrowserPickedElement; changes: Record<string, DesignChange> }

/** What puts the page's own value back: an empty value restores the element's inline style as it was
 *  (`designEditScript`), and the text goes back to what the pick read. */
function revertEdits(group: DesignGroup, key: string): DesignEdit[] {
  const reverts = (group.changes[key]?.edits ?? []).map((e): DesignEdit => ({ prop: e.prop, value: e.prop === "text" ? group.element.text ?? "" : "" }));
  // Two fields can set one property (direction and alignment both write `display`), so what is left re-applies after.
  const kept = Object.entries(group.changes).filter(([k]) => k !== key).flatMap(([, c]) => c.edits);
  return [...reverts, ...kept];
}

/** The accent as the window shows it now, for the marks on the page: the same read `ThemeBridge` makes, taken at each pick. */
function readAccent(): string | undefined {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || undefined;
}

/** The window's own colours, resolved, for what the page draws (see `designSelectionScript`). */
function readTheme(): DesignTheme {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  // Opaque, in the prompter's own colour (no see-through surfaces, 12-05): the path bar and the Ask box sit on the page.
  const ground = read("--prompter-ground");
  return {
    canvas: read("--canvas"), bar: ground, ink: read("--ink"), ink2: read("--ink-2"), ink3: read("--ink-3"), fill2: read("--fill-2"), line: read("--line"),
    accent: read("--accent-fill"), accentTint: read("--accent-tint"), accentInk: read("--accent-ink"), onAccent: read("--on-accent"),
    askFill: ground, raised: read("--shadow-raised"),
    radius: `${(parseFloat(read("--r-lg")) || 12) * 1.6}px`,
  };
}

/**
 * Design mode as a mode: on, every hover outlines and every click selects, and the picker re-arms for
 * the next one until Escape, the toggle, or a navigation ends it. Option-click, and anything inside
 * the page's Ask box, reaches the page instead. The selection stays drawn on the page with its Ask box
 * under it (main owns both); what is typed there comes back through `onAsk`. Inspector edits apply to
 * the live page as they are made and are kept per element, across picks, until they are sent, dropped,
 * or the page goes to another address (the pane also clears them when a load starts).
 */
export function useDesignMode(browserId: string, url: string, store: StoreApi<AppState> | null, say: (text: string, icon?: IconName) => void,
  onAsk: (ask: DesignAsk, selection: DesignSelection) => void) {
  const [on, setOn] = useState(false);
  const [selection, setSelection] = useState<DesignSelection | null>(null);
  const [kept, setKept] = useState<{ url: string; groups: Record<string, DesignGroup> }>({ url, groups: {} });
  const groups = kept.url === url ? kept.groups : {};
  const run = useRef(0);

  useEffect(() => { setKept((prev) => (prev.url === url ? prev : { url, groups: {} })); }, [url]);

  const end = useCallback(() => {
    run.current++;
    setOn(false);
    setSelection(null);
    void getBrowserBridges().host.cancelPick(browserId).catch(() => {});
  }, [browserId]);

  const onRef = useRef(false);
  onRef.current = on;
  useEffect(() => {
    const { host } = getBrowserBridges();
    return () => { if (onRef.current) void host.cancelPick(browserId).catch(() => {}); };
  }, [browserId]);

  const toggle = useCallback(async () => {
    if (onRef.current) { end(); return; }
    const id = ++run.current;
    setOn(true);
    while (run.current === id) {
      const state = store?.getState();
      const target = state ? sessionForPick(state.items, state.layout, state.focusedLeafId) : null;
      const session = target && state ? state.sessions[target.refId] : undefined;
      const model = session && state ? modelLabel(session.agentKind, session.model ?? null, state.agentProbe ?? []) : undefined;
      let picked = null;
      try { picked = await getBrowserBridges().host.pickElement(browserId, readAccent(), readTheme(), model || undefined); }
      catch { say("Realm could not take control of this page.", "alert"); break; }
      if (run.current !== id || !picked) break;
      if (!target) { say("Open a session pane in this group first."); break; }
      if (!picked.inspection || !picked.selector || picked.device) { say("Realm could not inspect this element.", "alert"); continue; }
      const { selector, text, rect, url } = picked;
      setSelection({ sessionId: target.refId, element: { ...picked.inspection, selector, text, rect, url, tag: picked.tag.toLowerCase() || undefined }, picked });
    }
    if (run.current === id) end();
  }, [browserId, store, say, end]);

  // The page's Ask box, for as long as this selection is drawn.
  const onAskRef = useRef(onAsk);
  onAskRef.current = onAsk;
  useEffect(() => {
    if (!selection) return;
    let live = true;
    const { host } = getBrowserBridges();
    void (async () => {
      while (live) {
        const ask = await host.waitDesignAsk(browserId).catch(() => null);
        if (!live || !ask) return;
        onAskRef.current(ask, selection);
      }
    })();
    return () => { live = false; };
  }, [browserId, selection]);

  /** One field's edit, applied to the live page now. `key` names the field, so a second edit to it
   *  replaces the first; `from` is what the page read when the element was picked. */
  const edit = useCallback((key: string, change: DesignChange) => {
    if (!selection) return;
    const { selector } = selection.element;
    setKept((prev) => {
      const base = prev.url === url ? prev.groups : {};
      const group = base[selector] ?? { element: selection.element, picked: selection.picked, changes: {} };
      const changes = { ...group.changes };
      if (change.to === change.from) delete changes[key];
      else changes[key] = change;
      const next = { ...base };
      if (Object.keys(changes).length === 0) delete next[selector];
      else next[selector] = { ...group, changes };
      return { url, groups: next };
    });
    void getBrowserBridges().host.designEdit(browserId, selector, change.edits).catch(() => false);
  }, [browserId, url, selection]);

  /** The change list's ×: forget one edit and put the page's own value back. */
  const drop = useCallback((selector: string, key: string) => {
    const group = groups[selector];
    if (!group?.changes[key]) return;
    const changes = { ...group.changes };
    delete changes[key];
    setKept((prev) => {
      const next = { ...prev.groups };
      if (Object.keys(changes).length === 0) delete next[selector];
      else next[selector] = { ...group, changes };
      return { url: prev.url, groups: next };
    });
    void getBrowserBridges().host.designEdit(browserId, selector, revertEdits(group, key)).catch(() => false);
  }, [browserId, groups]);

  /** Empty the list: after a send, where the page keeps showing the edits until the agent's land, or
   *  when a load has taken them off the page. */
  const clear = useCallback(() => setKept({ url, groups: {} }), [url]);

  // A group is added when its element's first edit is, so the newest element is the last key.
  const ordered = Object.values(groups).reverse();
  const current = selection ? groups[selection.element.selector]?.changes ?? {} : {};
  return { on, selection, toggle, end, groups: ordered, current, edit, drop, clear };
}
