import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getBrowserBridges } from "./browser-client";

/**
 * Which browsers are incognito, as this window knows them, with the address each was opened on and
 * the title its page has now.
 *
 * The server keeps an incognito row with no address and no title (BrowserService.open), so both live
 * here: the address for the pane to hand main when it makes the view, the title for the tab to show.
 * Whether a browser is incognito is the row's; the store says so as it makes one, the pane as it reads
 * its row, and a tab asks the server once for a browser that neither has named.
 */
const incognito = new Map<string, boolean>();
const startUrls = new Map<string, string>();
const titles = new Map<string, string>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let revision = 0;

const changed = () => { revision++; for (const cb of listeners) cb(); };

/** The store made `browserId` incognito, to open on `url` ('' for a blank tab). */
export function openedIncognito(browserId: string, url: string): void {
  incognito.set(browserId, true);
  if (url) startUrls.set(browserId, url);
  changed();
}

/** What a browser's row said. */
export function noteBrowserRow(browserId: string, isIncognito: boolean): void {
  if (incognito.get(browserId) === isIncognito) return;
  incognito.set(browserId, isIncognito);
  changed();
}

/** The address an incognito tab was opened on, until its view has been made with it. */
export const incognitoStartUrl = (browserId: string): string => startUrls.get(browserId) ?? "";
export const forgetStartUrl = (browserId: string): void => { startUrls.delete(browserId); };

export function forgetIncognitoForTests(): void { incognito.clear(); startUrls.clear(); titles.clear(); asking.clear(); changed(); }

/** What an incognito tab is called: its page's live title, never a saved one, else "Incognito". */
export const incognitoTitle = (liveTitle: string | undefined): string => liveTitle?.trim() || "Incognito";
export const incognitoTabTip = (title: string): string => `Incognito tab · ${title}`;

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** Which of `browserIds` are incognito, each with what its tab is called. One not yet known is asked
 *  of the server once; the titles are heard from the same state main sends the panes. */
export function useIncognitoTabs(browserIds: readonly string[]): ReadonlyMap<string, string> {
  /* The module's revision: what tells the memo below that something it reads has moved. */
  const seen = useSyncExternalStore(subscribe, () => revision);
  const key = browserIds.join(" ");
  useEffect(() => {
    const ids = new Set(key.split(" ").filter(Boolean));
    if (ids.size === 0) return;
    for (const id of ids) {
      if (incognito.has(id) || asking.has(id)) continue;
      asking.add(id);
      Promise.resolve().then(() => getBrowserBridges().server.get(id))
        .then((row) => noteBrowserRow(id, row.incognito === true), () => {})
        .finally(() => asking.delete(id));
    }
    let off = () => {};
    try {
      off = getBrowserBridges().host.onState((s) => {
        if (!ids.has(s.id) || titles.get(s.id) === s.title) return;
        titles.set(s.id, s.title);
        if (incognito.get(s.id)) changed();
      });
    } catch { /* no browser bridge in this window */ }
    return off;
  }, [key]);
  return useMemo(() => new Map(key.split(" ").filter((id) => incognito.get(id) === true)
    .map((id) => [id, incognitoTitle(titles.get(id))])), [key, seen]);
}
