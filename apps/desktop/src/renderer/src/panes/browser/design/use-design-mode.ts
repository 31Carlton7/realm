import { useCallback, useEffect, useRef, useState } from "react";
import type { StoreApi } from "zustand";
import { MAX_ELEMENT_CHIPS, type BrowserPickedElement, type DesignAsk, type DesignEdit, type DesignElement, type DesignTheme } from "@realm/contracts";
import type { IconName } from "@realm/ui";
import { modelLabel } from "@realm/view";
import type { AppState } from "../../../state/store";
import { getBrowserBridges } from "../browser-client";
import { sessionForPick } from "../pick-target";

export interface DesignSelection { sessionId: string; element: DesignElement; picked: BrowserPickedElement }

/** One inspector edit kept for the change request: what the field read before, and what it says now. */
export interface DesignChange { label: string; from: string; to: string; edits: DesignEdit[] }

/** One element's pending edits, keyed by field, and the comments pinned to it. `element` and `picked`
 *  are from the pick that made the first edit, so they describe the page as it was before any of them. */
export interface DesignGroup { element: DesignElement; picked: BrowserPickedElement; changes: Record<string, DesignChange>; comments: string[] }

const isEmpty = (group: DesignGroup) => Object.keys(group.changes).length === 0 && group.comments.length === 0;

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
export function readTheme(): DesignTheme {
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
 * the page's Ask box, reaches the page instead. Shift-click adds an element to the selection. The
 * selection stays drawn on the page with its Ask box under the last element (main owns both); what is
 * typed there comes back through `onAsk`, or joins the change list as a comment. Inspector edits apply to
 * the live page as they are made and are kept per element, across picks, until they are sent, dropped,
 * or the page goes to another address (the pane also clears them when a load starts).
 */
export function useDesignMode(browserId: string, url: string, store: StoreApi<AppState> | null, say: (text: string, icon?: IconName) => void,
  onAsk: (ask: DesignAsk, selections: DesignSelection[]) => void) {
  const [on, setOn] = useState(false);
  const [selections, setSelections] = useState<DesignSelection[]>([]);
  const selection = selections[selections.length - 1] ?? null;
  const selectedRef = useRef(selections);
  selectedRef.current = selections;
  /** Bumped when an element's values are read off the page again, so its fields start over from them. */
  const [reads, setReads] = useState(0);
  const [kept, setKept] = useState<{ url: string; groups: Record<string, DesignGroup> }>({ url, groups: {} });
  const groups = kept.url === url ? kept.groups : {};
  const run = useRef(0);

  useEffect(() => { setKept((prev) => (prev.url === url ? prev : { url, groups: {} })); }, [url]);

  const end = useCallback(() => {
    run.current++;
    setOn(false);
    setSelections([]);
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
      const selected = selectedRef.current.map((s) => s.element.selector);
      try { picked = await getBrowserBridges().host.pickElement(browserId, readAccent(), readTheme(), model || undefined, selected); }
      catch { say("Realm could not take control of this page.", "alert"); break; }
      if (run.current !== id || !picked) break;
      if (!target) { say("Open a session pane in this group first."); break; }
      if (!picked.inspection || !picked.selector || picked.device) { say("Realm could not inspect this element.", "alert"); continue; }
      const { selector, text, rect, url } = picked;
      const next: DesignSelection = { sessionId: target.refId, element: { ...picked.inspection, selector, text, rect, url, tag: picked.tag.toLowerCase() || undefined }, picked };
      // Shift-click adds to the selection, up to as many elements as one message carries; a plain click starts it over.
      // The ref is set here too: the next pick, which tells main what is selected, starts before a render.
      const prev = selectedRef.current;
      selectedRef.current = picked.adds ? [...prev.filter((s) => s.element.selector !== selector), next].slice(-MAX_ELEMENT_CHIPS) : [next];
      setSelections(selectedRef.current);
    }
    if (run.current === id) end();
  }, [browserId, store, say, end]);

  /** A comment from the Ask box, pinned to the element the box sits under. */
  const comment = useCallback((at: DesignSelection, text: string) => {
    setKept((prev) => {
      const base = prev.url === url ? prev.groups : {};
      const group = base[at.element.selector] ?? { element: at.element, picked: at.picked, changes: {}, comments: [] };
      return { url, groups: { ...base, [at.element.selector]: { ...group, comments: [...group.comments, text] } } };
    });
  }, [url]);

  // The page's Ask box, for as long as this selection is drawn.
  const onAskRef = useRef(onAsk);
  onAskRef.current = onAsk;
  useEffect(() => {
    const last = selections[selections.length - 1];
    if (!last) return;
    let live = true;
    const { host } = getBrowserBridges();
    void (async () => {
      while (live) {
        const ask = await host.waitDesignAsk(browserId).catch(() => null);
        if (!live || !ask) return;
        if (ask.action === "comment") comment(last, ask.prompt);
        else onAskRef.current(ask, selections);
      }
    })();
    return () => { live = false; };
  }, [browserId, selections, comment]);

  /** One field's edit, applied to the live page now. `key` names the field, so a second edit to it
   *  replaces the first; `from` is what the page read when the element was picked. */
  const edit = useCallback((key: string, change: DesignChange) => {
    if (!selection) return;
    const { selector } = selection.element;
    setKept((prev) => {
      const base = prev.url === url ? prev.groups : {};
      const group = base[selector] ?? { element: selection.element, picked: selection.picked, changes: {}, comments: [] };
      const changes = { ...group.changes };
      if (change.to === change.from) delete changes[key];
      else changes[key] = change;
      const next = { ...base, [selector]: { ...group, changes } };
      if (isEmpty(next[selector]!)) delete next[selector];
      return { url, groups: next };
    });
    void getBrowserBridges().host.designEdit(browserId, selector, change.edits).catch(() => false);
  }, [browserId, url, selection]);

  const keep = useCallback((selector: string, group: DesignGroup) => setKept((prev) => {
    const next = { ...prev.groups, [selector]: group };
    if (isEmpty(group)) delete next[selector];
    return { url: prev.url, groups: next };
  }), []);

  /** The change list's ×: forget one edit and put the page's own value back. A selected element is
   *  then read off the page again, so its Element fields show the value that came back. */
  const drop = useCallback((selector: string, key: string) => {
    const group = groups[selector];
    if (!group?.changes[key]) return;
    const changes = { ...group.changes };
    delete changes[key];
    keep(selector, { ...group, changes });
    const { host } = getBrowserBridges();
    void (async () => {
      await host.designEdit(browserId, selector, revertEdits(group, key)).catch(() => false);
      if (!selectedRef.current.some((s) => s.element.selector === selector)) return;
      const read = await host.designInspect(browserId, selector).catch(() => null);
      if (!read) return;
      setSelections((prev) => prev.map((s) => (s.element.selector === selector
        ? { ...s, element: { ...s.element, ...read.inspection, source: s.element.source, text: read.text, rect: read.rect } } : s)));
      setReads((n) => n + 1);
    })();
  }, [browserId, groups, keep]);

  /** The change list's × on a comment. */
  const dropComment = useCallback((selector: string, index: number) => {
    const group = groups[selector];
    if (!group) return;
    keep(selector, { ...group, comments: group.comments.filter((_, i) => i !== index) });
  }, [groups, keep]);

  /** Empty the list: after a send, where the page keeps showing the edits until the agent's land, or
   *  when a load has taken them off the page. */
  const clear = useCallback(() => setKept({ url, groups: {} }), [url]);

  // A group is added when its element's first edit is, so the newest element is the last key.
  const ordered = Object.values(groups).reverse();
  const current = selection ? groups[selection.element.selector]?.changes ?? {} : {};
  return { on, selection, selections, reads, toggle, end, groups: ordered, current, edit, drop, dropComment, clear };
}
