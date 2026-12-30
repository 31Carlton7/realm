import { recallScroll, rememberScroll, type ScrollMark } from "../panes/scroll-memory";

/**
 * What a session's pane holds only in its window's page, handed to the window it moves to: the draft
 * with everything attached to it, and where the reader was in the transcript. A running turn is not
 * here, because it is the server's: the window the session lands in reads the log and follows it.
 *
 * Both windows load one page origin, so they share `localStorage`; the hand-off is written just before
 * the move and taken once by the window that shows the session next.
 */

/** The store's draft slices, each keyed by session id. */
export const DRAFT_SLICES = ["drafts", "pendingAttachments", "draftMentions", "draftElements", "draftSessionRefs", "draftLinks", "draftRefs", "draftTabs"] as const;
export type DraftSlice = (typeof DRAFT_SLICES)[number];

type Handoff = { draft: Partial<Record<DraftSlice, unknown>>; scroll: ScrollMark | null };

const key = (sessionId: string) => `realm.sessionHandoff:${sessionId}`;

/** Write down a session's draft and place for the window it is moving to. */
export function giveSession(storage: Storage, sessionId: string, state: Partial<Record<DraftSlice, Record<string, unknown>>>): void {
  const draft: Handoff["draft"] = {};
  for (const slice of DRAFT_SLICES) {
    const value = state[slice]?.[sessionId];
    if (value !== undefined) draft[slice] = value;
  }
  const mark = recallScroll(sessionId);
  // A live editor snapshot cannot cross windows; a transcript's mark has none.
  const scroll = mark ? { top: mark.top, atEnd: mark.atEnd, ...(mark.from !== undefined ? { from: mark.from } : {}), ...(mark.landedPrompt ? { landedPrompt: mark.landedPrompt } : {}) } : null;
  try { storage.setItem(key(sessionId), JSON.stringify({ draft, scroll } satisfies Handoff)); } catch { /* full: the session moves without its draft */ }
}

/** Take a session's hand-off, once: its scroll place is remembered for the transcript about to mount,
 *  and its draft slices are answered for the store to lay over its own. Null when there is none. */
export function takeSession(storage: Storage, sessionId: string): Handoff["draft"] | null {
  let raw: string | null = null;
  try { raw = storage.getItem(key(sessionId)); storage.removeItem(key(sessionId)); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Handoff>;
    if (parsed.scroll && typeof parsed.scroll.top === "number") rememberScroll(sessionId, parsed.scroll);
    return parsed.draft && typeof parsed.draft === "object" ? parsed.draft : {};
  } catch { return null; }
}
