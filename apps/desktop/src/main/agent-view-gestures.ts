import { AGENT_VIEW_GESTURE_MS, isAgentViewUrl } from "@realm/contracts";

/** The page a view frame shows, without its hash: a view can change its own hash, never its page. */
export function agentViewPage(url: string): string | null {
  if (!isAgentViewUrl(url)) return null;
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}

/**
 * The real clicks and key presses the person made in each agent view, as the frame preload heard them
 * in its isolated world (preload/index.ts). One gesture allows one action, within `AGENT_VIEW_GESTURE_MS`:
 * Realm's window spends it when a view asks to fill the prompter or send, and an action with no
 * gesture to spend is dropped. Kept per window and per view page, so a gesture in one view or window
 * is never spent by another. Only the newest gesture of a view is kept: two clicks do not bank two.
 */
export function agentViewGestures(now: () => number = Date.now) {
  const book = new Map<string, number>();
  const key = (windowId: number, page: string) => `${windowId} ${page}`;
  return {
    record(windowId: number, frameUrl: string): boolean {
      const page = agentViewPage(frameUrl);
      if (!page) return false;
      book.set(key(windowId, page), now());
      return true;
    },
    spend(windowId: number, viewUrl: string): boolean {
      const page = agentViewPage(viewUrl);
      if (!page) return false;
      const k = key(windowId, page);
      const at = book.get(k);
      book.delete(k);
      return at !== undefined && now() - at <= AGENT_VIEW_GESTURE_MS;
    },
    forget(windowId: number): void {
      for (const k of book.keys()) if (k.startsWith(`${windowId} `)) book.delete(k);
    },
  };
}
export type AgentViewGestures = ReturnType<typeof agentViewGestures>;
