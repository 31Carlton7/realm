import { useEffect, useState } from "react";
import { getBrowserBridges } from "../panes/browser/browser-client";

export type BrowserTabState = { url: string; loading: boolean };

/**
 * What the strip needs of each browser page it holds, by browser id: whether it is loading, for the
 * tab's spinner, and where it is, for Duplicate. Read from the same state main sends the pane, so a
 * tab in the background spins while its page loads too.
 */
export function useBrowserTabStates(watching: boolean): Record<string, BrowserTabState> {
  const [states, setStates] = useState<Record<string, BrowserTabState>>({});
  useEffect(() => {
    const host = watching ? getBrowserBridges().host : null;
    if (!host?.onState) return;
    return host.onState((s) => {
      setStates((prev) => {
        const was = prev[s.id];
        if (was && was.url === s.url && was.loading === s.loading) return prev;
        return { ...prev, [s.id]: { url: s.url, loading: s.loading } };
      });
    });
  }, [watching]);
  return states;
}
