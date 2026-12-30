import { useEffect, useLayoutEffect } from "react";
import { useApp, useAppStore } from "../state/store";

/**
 * Sessions in windows of their own, as main tells every window (`window:session-windows`): the space's
 * window takes their panes away. In a session window, also its own upkeep: the title is the session's,
 * archiving or deleting the session closes the window, and the draft and reading place are written
 * down as the page goes, for whichever window shows the session next.
 */
export function SessionWindowBridge() {
  const store = useAppStore();
  useEffect(() => window.realm?.windows?.onSessionWindows?.((ids) => {
    const st = store.getState();
    st.run(() => st.applySessionWindows(ids));
  }), [store]);
  const own = useApp((s) => s.windowSession);
  const booted = useApp((s) => s.booted);
  const item = useApp((s) => (own ? s.items.find((i) => i.kind === "session" && i.refId === own) : undefined));
  useLayoutEffect(() => { document.documentElement.toggleAttribute("data-session-window", own !== null); }, [own]);
  useEffect(() => { if (own && item) window.realm?.windows?.setSessionTitle?.(item.title); }, [own, item?.title]);
  useEffect(() => { if (own && booted && (!item || item.archived)) window.close(); }, [own, booted, item]);
  useEffect(() => {
    if (!own) return;
    const handOff = () => store.getState().handOffWindowSession();
    window.addEventListener("pagehide", handOff);
    return () => window.removeEventListener("pagehide", handOff);
  }, [own, store]);
  return null;
}
