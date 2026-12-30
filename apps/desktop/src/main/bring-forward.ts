/** Who asked for a window to come forward: the person, with a click or a key, or an agent, through a
 *  tool such as `space_switch`. */
export type RaiseBy = "person" | "agent";

export const raiseBy = (v: unknown): RaiseBy => (v === "agent" ? "agent" : "person");

type Raisable = { isMinimized(): boolean; restore(): void; show(): void; focus(): void };

/**
 * Raise a window in front of everything, the app included, when the person asked. An agent's request
 * never activates Realm: with Realm already the app in front the window comes up inside it, and with
 * another app in front nothing moves, so whatever the person is typing into keeps the keyboard. The
 * window still shows what was asked for when they come back to Realm. The quick chat panel being key
 * counts as another app: the person is typing into it, and the window stays behind it.
 */
export function bringForward(win: Raisable, by: RaiseBy, d: { appActive: boolean; panelKey: boolean; activateApp: () => void }): void {
  if (by === "agent" && (!d.appActive || d.panelKey)) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (by === "person") d.activateApp();
}

export const panelIsKey = <W>(focused: W | null, panel: W | null): boolean => focused !== null && focused === panel;

/**
 * A sign-in first run started has finished in the browser, where the person was needed. Realm comes back
 * in front so setup is where they left it, but only when no window of Realm's is in front already: one
 * that is (the quick chat panel included) is where the person went on their own, and is left alone.
 * The renderer asks once, for a sign-in that ended done; never for a failed, cancelled or timed-out one,
 * and never from Settings.
 */
export function raiseAfterSignIn(win: Raisable, d: { appActive: boolean; panelKey: boolean; activateApp: () => void }): boolean {
  if (d.appActive) return false;
  bringForward(win, "person", d);
  return true;
}
