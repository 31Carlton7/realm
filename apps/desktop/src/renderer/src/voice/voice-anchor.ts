import { useSyncExternalStore } from "react";

/* Each session pane on screen, by session id, so the call card can stand in the pane of the session
   it talks to. The call lives at the window's level and outlives a pane that is rebuilt (a space
   switch), so the card moves to the new pane rather than the call ending. */
const panes = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
const changed = () => { for (const cb of listeners) cb(); };

/** Called by a session pane while it is on screen; the return takes it off. */
export function anchorVoice(sessionId: string, el: HTMLElement): () => void {
  panes.set(sessionId, el);
  changed();
  return () => {
    if (panes.get(sessionId) !== el) return;
    panes.delete(sessionId);
    changed();
  };
}

export function useVoiceAnchor(sessionId: string): HTMLElement | null {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => panes.get(sessionId) ?? null,
  );
}
