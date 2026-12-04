import { useEffect, useState } from "react";

/**
 * Whether anyone can see this window, as macOS says it (main/backdrop-state.ts) and App.tsx stamps it
 * on `:root`. Chromium is never told: Realm keeps covered windows compositing for its browser agent
 * (main/index.ts), so `document.hidden` stays false under another window, on a sleeping display and
 * behind a locked screen.
 */
const UNSEEN = ["data-window-covered", "data-display-asleep", "data-screen-locked"];

export const windowUnseen = (): boolean => UNSEEN.some((a) => document.documentElement.hasAttribute(a));

/** Main looks at the screen once a second while this window asks it to, and the loops and the
 *  simulator ask on their own: counted, so one letting go does not stop the other's answers. */
let watchers = 0;

export function watchWindowSeen(): () => void {
  if (watchers++ === 0) window.realm?.watchBackdrop?.(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--watchers === 0) window.realm?.watchBackdrop?.(false);
  };
}

/** True while `on` and the window cannot be seen. Main is asked to look only while `on`. */
export function useWindowUnseen(on: boolean): boolean {
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    if (!on) { setUnseen(false); return; }
    const release = watchWindowSeen();
    const read = () => setUnseen(windowUnseen());
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: UNSEEN });
    return () => { mo.disconnect(); release(); };
  }, [on]);
  return unseen;
}
