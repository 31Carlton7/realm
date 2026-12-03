import { useCallback, useEffect, useRef, useState } from "react";
import type { StoreApi } from "zustand";
import type { DesignElement, DesignTheme } from "@realm/contracts";
import type { IconName } from "@realm/ui";
import type { AppState } from "../../../state/store";
import { getBrowserBridges } from "../browser-client";
import { sessionForPick } from "../pick-target";

export interface DesignSelection { sessionId: string; element: DesignElement }

/** The window's own colours, resolved, for the page-side glass bar (see `designSelectionScript`). */
function readTheme(): DesignTheme {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.mode === "light";
  return { canvas: read("--canvas"), bar: `color-mix(in srgb, ${read("--canvas")} ${light ? 78 : 94}%, transparent)`, ink: read("--ink"), ink2: read("--ink-2"), fill2: read("--fill-2"), line: read("--line") };
}

/**
 * Design mode as a mode: on, every hover outlines and every click selects, and the picker re-arms for
 * the next one until Escape, the toggle, or a navigation ends it. The selection stays drawn on the
 * page (main owns that) and comes back here as the element the inspector reads.
 */
export function useDesignMode(browserId: string, store: StoreApi<AppState> | null, say: (text: string, icon?: IconName) => void) {
  const [on, setOn] = useState(false);
  const [selection, setSelection] = useState<DesignSelection | null>(null);
  const run = useRef(0);

  const end = useCallback(() => {
    run.current++;
    setOn(false);
    setSelection(null);
    void getBrowserBridges().host.cancelPick(browserId).catch(() => {});
  }, [browserId]);

  const onRef = useRef(false);
  onRef.current = on;
  useEffect(() => () => { if (onRef.current) void getBrowserBridges().host.cancelPick(browserId).catch(() => {}); }, [browserId]);

  const toggle = useCallback(async () => {
    if (onRef.current) { end(); return; }
    const id = ++run.current;
    setOn(true);
    while (run.current === id) {
      let picked = null;
      try { picked = await getBrowserBridges().host.pickElement(browserId, undefined, readTheme()); }
      catch { say("Realm could not take control of this page — is DevTools open on it?", "alert"); break; }
      if (run.current !== id || !picked) break;
      const state = store?.getState();
      const target = state ? sessionForPick(state.items, state.layout, state.focusedLeafId) : null;
      if (!target) { say("Open a session pane in this group first."); break; }
      if (!picked.inspection || !picked.selector || picked.device) { say("Realm could not inspect this element.", "alert"); continue; }
      const { selector, text, rect, url } = picked;
      setSelection({ sessionId: target.refId, element: { ...picked.inspection, selector, text, rect, url } });
    }
    if (run.current === id) end();
  }, [browserId, store, say, end]);

  return { on, selection, toggle, end };
}
