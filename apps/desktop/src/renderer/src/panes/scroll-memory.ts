import { useCallback } from "react";

/**
 * Where a reader had a scroller parked, kept across the unmount that a space switch causes.
 *
 * `selectSpace` clears `items` and `sessions` (state/store.ts), so every pane in the space being
 * left is torn down and every scroller in it goes with it. Coming back rebuilds the pane from data
 * the store still holds — the transcript cache and the document workspace both survive the switch —
 * but the DOM offset does not, so a reader who had scrolled back to re-read something returned to
 * the bottom of the log, or the top of the file, with nothing to do but find their place again.
 *
 * Keeping the panes mounted instead would preserve all of this for free, and is the wrong trade: a
 * space's panes own pty sessions, xterm instances and native browser views, and holding every
 * space's set of those alive so that one number survives is a large permanent cost for a small
 * transient one. What is actually lost is a handful of integers, so a handful of integers is what
 * is kept.
 *
 * Module-level, and deliberately NOT persisted. This restores a reading position within one run of
 * the app; a relaunch is a different sitting, and the transcript's rule for a cold start — open at
 * the newest message — is the right one to keep. Nothing here outlives the window.
 *
 * Keys name what is being READ rather than the pane doing the reading: a session id, a documents id
 * and path and view. Two panes showing one session therefore share a mark, which is the honest
 * answer — they are two views of one log, and the last scroll either of them made is the most
 * recent truth about where its reader is.
 */

/** How close to the end still counts as being at it. Shared with the transcript's follow-the-bottom
 *  rule so that "at the end" means one thing: a mark taken here and a pin taken there cannot
 *  disagree about a reader sitting 40px off the bottom. */
export const NEAR_END_PX = 80;

/** A scroller's position, plus whether that position was the end — which is not derivable from the
 *  offset alone once the content has grown, and is the difference between putting a reader back
 *  where they were and following new messages down for them. */
export type ScrollMark = { top: number; atEnd: boolean;
  /** Where a long transcript's drawn window started (Transcript's `start`), so an offset is put back
   *  into the same column it was measured in. Absent for every other scroller. */
  from?: number;
  /** Prompt row that still needs room below it to restore this offset. */
  landedPrompt?: string;
  /** CodeMirror's own record of the place (`EditorView.scrollSnapshot()`): a line and the distance from
   *  it, which it puts back once its lines are measured. An offset cannot be put back before then —
   *  CodeMirror guesses a line's height until it has drawn one, and the real heights carry an offset
   *  written into the guess down the file. Good only for the text it was taken in, which `length`
   *  stands for. Absent for every other scroller. Across a window's unload (`keepScrollForReload`) the
   *  live effect cannot go, so it is written down as the position at the top (`at`) and how far that
   *  line starts above the editor's top (`margin`). */
  snapshot?: { effect: unknown; length: number } | { at: number; margin: number; length: number } };

/** How long a restore keeps trying to land before it gives up. A scroller can exist before its
 *  content does, and one assignment to an empty box is silently clamped to 0 — so the offset is
 *  re-applied while the content is still arriving, for this long and no longer. Exported because
 *  the transcript runs the same discipline against its own scroller rather than through the hook:
 *  it has a follow-the-bottom pin of its own that the hook would fight. */
export const SETTLE_MS = 1000;

const marks = new Map<string, ScrollMark>();

/** Where the reader's caret was in text they edit: the selection's two ends, as offsets into it.
 *  Kept beside the scroll, under the same key and for the same run, because in an editor the place a
 *  reader comes back to is the caret as much as the offset — the next keystroke lands there. Put back
 *  without focus: the keyboard stays where the switch left it, and finds the caret when it returns. */
export type CaretMark = { anchor: number; head: number };

const carets = new Map<string, CaretMark>();

export function rememberCaret(key: string, mark: CaretMark): void {
  carets.set(key, mark);
}

export function recallCaret(key: string): CaretMark | null {
  return carets.get(key) ?? null;
}

/** Read an element's current position as a mark. */
export function markOf(el: HTMLElement): ScrollMark {
  return { top: el.scrollTop, atEnd: el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX };
}

/** Put a scroller at `top`, and say whether it took. A browser silently clamps an offset the
 *  content cannot reach yet, so the answer is the only way to know a restore is still owed. */
export function applyScrollTop(el: HTMLElement, top: number): boolean {
  el.scrollTop = top;
  return Math.abs(el.scrollTop - top) < 1;
}

export function rememberScroll(key: string, mark: ScrollMark): void {
  marks.set(key, mark);
}

export function recallScroll(key: string): ScrollMark | null {
  return marks.get(key) ?? null;
}

/** Drop one mark. A reader sent to a particular line of a file is not owed their old place in it, and
 *  a restore still settling would scroll them away from the line they were sent to. */
export function forgetScroll(key: string): void {
  marks.delete(key);
  carets.delete(key);
}

/** Where the marks wait while a window nobody was looking at gives up its renderer (main's
 *  `WindowIdle`). `sessionStorage` is the window's own and outlives its renderer; nothing else here
 *  does. The one exception to "not persisted": coming back to an unloaded window is the same sitting. */
const RELOAD_KEY = "realm.scrollMarks";

/** Keep every mark for the page that loads next in this window. CodeMirror's snapshot is a live
 *  object (`scrollIntoView.of` a ScrollTarget), so what it holds is written down instead. */
export function keepScrollForReload(storage: Storage): void {
  const kept = [...marks].map(([key, { snapshot, ...mark }]) => [key, snapshot ? { ...mark, snapshot: writtenSnapshot(snapshot) } : mark]);
  try { storage.setItem(RELOAD_KEY, JSON.stringify({ marks: kept, carets: [...carets] })); } catch { /* full or gone: the page opens at its defaults */ }
}

function writtenSnapshot(s: NonNullable<ScrollMark["snapshot"]>): { at: number; margin: number; length: number } | undefined {
  if (!("effect" in s)) return s;
  const target = (s.effect as { value?: { range?: { head?: unknown }; yMargin?: unknown } }).value;
  const at = target?.range?.head;
  const margin = target?.yMargin;
  return typeof at === "number" && typeof margin === "number" ? { at, margin, length: s.length } : undefined;
}

/** The unload was called off and this page stays: nothing is kept for a load that is not coming. */
export function dropScrollForReload(storage: Storage): void {
  try { storage.removeItem(RELOAD_KEY); } catch { /* gone: nothing to drop */ }
}

/** Take the marks a window kept before it unloaded, once. */
export function takeScrollAfterReload(storage: Storage): void {
  const raw = storage.getItem(RELOAD_KEY);
  if (raw === null) return;
  storage.removeItem(RELOAD_KEY);
  try {
    const kept = JSON.parse(raw) as { marks?: [string, ScrollMark][]; carets?: [string, CaretMark][] };
    for (const [key, mark] of kept.marks ?? []) marks.set(key, mark);
    for (const [key, caret] of kept.carets ?? []) carets.set(key, caret);
  } catch { /* edited by hand: nothing to put back */ }
}

/** Test seam only: the marks are process-wide, so a suite that did not clear them would let one
 *  test's scroll position decide another test's first paint. */
export function forgetAllScroll(): void {
  marks.clear();
  carets.clear();
}

/**
 * Remember and restore one scroller, for panes whose scroller has no follow-the-content rule of its
 * own — a document's source view, the rich editor's column. The transcript does NOT use this: it
 * already owns a scroll handler and a pin, and this hook would fight both.
 *
 * Returns a ref callback rather than taking a ref object because the element it wants can appear
 * later than the component that renders it, and a ref callback is told when.
 *
 * `key` of null attaches nothing at all, which is what the read-only mounts want.
 */
export function useScrollMemory(key: string | null): (el: HTMLElement | null) => void {
  return useCallback((el: HTMLElement | null) => {
    if (!el || !key) return;
    const wanted = recallScroll(key);

    /* A source view is a text the reader edits, so its caret is kept too. Put back before the offset:
       a selection placed in a textarea can move its scroller, and the offset is the one to trust. */
    const text = el instanceof HTMLTextAreaElement ? el : null;
    const caret = text ? recallCaret(key) : null;
    if (text && caret) {
      const n = text.value.length;
      text.setSelectionRange(Math.min(caret.anchor, n), Math.min(caret.head, n));
    }
    const onCaret = () => { if (text) rememberCaret(key, { anchor: text.selectionStart, head: text.selectionEnd }); };
    if (text) for (const t of ["select", "keyup", "mouseup", "input"]) text.addEventListener(t, onCaret);

    /* Restoring is not one assignment. A scroller can be in the DOM before the content that fills
       it: the rich editor's wrapper mounts empty and ProseMirror appends into it a beat later, and
       a `scrollTop` written to a zero-height box is silently clamped to 0 — the restore would
       report success and put the reader at the top. So the offset is re-applied while the content
       is still growing, and stops the moment it takes. */
    let settling = wanted !== null;
    // Declared before the two closures that clear it so neither has to reach forward into a `const`
    // that does not exist yet — `apply` runs once before the observer is ever built.
    let ro: ResizeObserver | null = null;
    const giveUp = () => { settling = false; ro?.disconnect(); ro = null; };
    const apply = () => {
      if (!settling || !wanted) return;
      // A clamped write falls short, which means the content is still arriving — leave the loop
      // armed and try again when the box next changes size.
      if (applyScrollTop(el, wanted.top)) giveUp();
    };
    apply();

    // Only built when there is something left to land: the common case (the content was already
    // there, or there was no mark) costs no observer and no timer.
    if (settling) { ro = new ResizeObserver(apply); ro.observe(el); }
    // Bounded two ways. Content that never grows back to its old height — the file shrank, the pane
    // is wider now — must not leave an observer waiting for a frame that is not coming; and a reader
    // who reaches for the scroller mid-restore owns it from that moment, rather than being dragged
    // back to a position they have just left.
    const timer = settling ? setTimeout(giveUp, SETTLE_MS) : null;
    if (settling) {
      el.addEventListener("wheel", giveUp, { passive: true });
      el.addEventListener("pointerdown", giveUp);
      el.addEventListener("keydown", giveUp);
    }

    const onScroll = () => {
      // While settling, every scroll event is the echo of our own write; recording it would remember
      // the clamped position we are in the middle of correcting.
      if (settling) return;
      rememberScroll(key, markOf(el));
    };
    el.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      giveUp();
      if (text) for (const t of ["select", "keyup", "mouseup", "input"]) text.removeEventListener(t, onCaret);
      if (timer !== null) clearTimeout(timer);
      el.removeEventListener("wheel", giveUp);
      el.removeEventListener("pointerdown", giveUp);
      el.removeEventListener("keydown", giveUp);
      el.removeEventListener("scroll", onScroll);
    };
  }, [key]);
}
