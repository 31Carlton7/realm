import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "@realm/ui";
import { ownerOfTab, primaryLeaves, type CanvasAskParams, type DesignElement } from "@realm/contracts";
import { useApp } from "../../state/store";
import type { Box, Rect } from "./board-geometry";

/** The Ask box's room from what it is about (above, that includes the name drawn over a card or an element), from the
 *  pane's edges, and from the tool pill at the ground's foot. */
export const ASK_GAP = 10;
export const ASK_NAME_GAP = 28;
export const ASK_EDGE = 12;
export const ASK_TOOLS = 64;

/**
 * Where the box goes for a card or an element drawn at `anchor` (the ground's pixels): under it, its left
 * edge on the anchor's, inside the pane's edges; above it when there is no room under it before the tool
 * pill, as design mode's box goes above the element when the page's foot has none.
 */
export function askPlace(anchor: Rect, size: { w: number; h: number }, ground: Box): { x: number; y: number; above: boolean } {
  const x = Math.max(ASK_EDGE, Math.min(anchor.x, ground.w - size.w - ASK_EDGE));
  const below = anchor.y + anchor.h + ASK_GAP;
  if (below + size.h <= ground.h - ASK_TOOLS) return { x, y: below, above: false };
  const above = anchor.y - ASK_NAME_GAP - size.h;
  if (above >= ASK_EDGE) return { x, y: above, above: true };
  // Room on neither side: over the anchor's foot, clear of the pill, still inside the pane.
  return { x, y: Math.max(ASK_EDGE, Math.min(below, ground.h - ASK_TOOLS - size.h)), above: false };
}

/** The session a board is beside, and whether the board is a tab of that session's own. */
export type BoardOwner = { id: string; title: string; own: boolean };

/**
 * The session the board is beside: the one whose side panel holds its tab, or, for a board in a pane of
 * its own, the only session on screen with it. Null with none there, or with several and nothing to say which.
 */
export function useBoardOwner(documentsId: string): BoardOwner | null {
  const found = useApp((s) => {
    const board = s.items.find((i) => i.kind === "documents" && i.refId === documentsId);
    if (!board || !s.layout) return null;
    const session = (id: string | null) => s.items.find((i) => i.id === id && i.kind === "session") ?? null;
    const owner = ownerOfTab(s.layout, board.id);
    if (owner) return session(owner);
    const beside = primaryLeaves(s.layout).map((leaf) => session(leaf.itemId)).filter((i) => i !== null);
    return beside.length === 1 ? beside[0]! : null;
  });
  const own = useApp((s) => {
    const board = s.items.find((i) => i.kind === "documents" && i.refId === documentsId);
    return !!board && !!s.layout && ownerOfTab(s.layout, board.id) !== null;
  });
  return found && { id: found.refId, title: found.title, own };
}

/** What a box is about: a card, or an element of a screen card's page. Its draft is kept under this key. */
export type AskTarget = { card: string; name: string; element?: DesignElement };
export const askKey = (t: AskTarget): string => `${t.card}\n${t.element?.selector ?? ""}`;

/** Each target's unsent words, for this window only, so a draft comes back with its card or element. */
const drafts = new Map<string, string>();

/** The ask itself: only ever to the session the board is beside. */
export const boardAsk = (ref: { spaceId: string; board: string }, owner: { id: string }, target: AskTarget, prompt: string): CanvasAskParams => ({
  spaceId: ref.spaceId, board: ref.board, sessionId: owner.id, card: target.card, prompt,
  ...(target.element ? { element: target.element } : {}),
});

/**
 * The Ask box under a selected card or element, in design mode's grammar: one field, the target as a
 * chip, and send, with the session's name beside it when the board is not one of that session's tabs.
 * Enter sends; a send pressed while the last one is still going goes once that one lands, with whatever
 * the field holds then. Escape closes the box and leaves the selection, and so does typing in the element itself.
 * The board's keys never see what is typed. It never takes the keyboard by itself, so typing in a note
 * or a page is left alone.
 */
export function BoardAsk({ target, anchor, ground, owner, onSend, onNewSession, onClose }: {
  target: AskTarget; anchor: Rect; ground: Box; owner: { id: string; title: string; own?: boolean } | null;
  onSend: (prompt: string) => Promise<void>; onNewSession: () => void; onClose: () => void;
}) {
  const key = askKey(target);
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(() => drafts.get(key) ?? "");
  const [size, setSize] = useState({ w: 360, h: 84 });
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [said, setSaid] = useState<string | null>(null);
  const shown = useRef(key);
  if (shown.current !== key) {
    shown.current = key;
    setText(drafts.get(key) ?? "");
    setSaid(null);
  }

  useLayoutEffect(() => {
    const el = form.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const type = (value: string) => {
    setText(value);
    if (value) drafts.set(key, value); else drafts.delete(key);
  };
  /** A send pressed while one is going: it goes when that one lands. */
  const next = useRef(false);
  const send = () => {
    const prompt = (drafts.get(key) ?? "").trim();
    if (!prompt || !owner) return;
    if (busy.current) { next.current = true; setSaid("Sends when the last ask lands."); return; }
    busy.current = true;
    setSending(true);
    setSaid(null);
    const sentFrom = key;
    const sent = drafts.get(key)!;
    onSend(prompt).then(() => {
      // Only the words that went are cleared: what was typed meanwhile stays, and goes next.
      if (drafts.get(sentFrom) === sent) drafts.delete(sentFrom);
      if (shown.current === sentFrom) { setText(drafts.get(sentFrom) ?? ""); setSaid(`Sent to ${owner.title}.`); }
    }, (error: unknown) => {
      next.current = false;
      if (shown.current === sentFrom) setSaid(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      busy.current = false;
      setSending(false);
      if (next.current && shown.current === sentFrom) { next.current = false; send(); }
    });
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    // The board's own keys are the board's; none of them fires from in here.
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const at = askPlace(anchor, size, ground);
  return (
    <form ref={form} className="board-ask" aria-label={`Ask about ${target.name}`} data-above={at.above || undefined}
      style={{ left: at.x, top: at.y }} onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); send(); }}>
      {owner ? (
        <textarea className="board-ask-in" rows={1} value={text} placeholder={`Ask about ${target.name}`} aria-label="Ask"
          onChange={(e) => type(e.target.value)} />
      ) : (
        <div className="board-ask-none" role="status">Open this board beside a session to ask about it.</div>
      )}
      {said && <div className="board-ask-said" role="status">{said}</div>}
      <div className="board-ask-ctl">
        <span className="board-ask-target" title={target.element?.selector ?? target.name}>
          <Icon name={target.element ? "designPick" : "board"} size={12} />{target.name}
        </span>
        <span className="board-ask-gap" />
        {owner && !owner.own && <span className="board-ask-to" title={owner.title}>to {owner.title}</span>}
        {owner ? (
          <button type="submit" className="board-ask-send" aria-label={`Send to ${owner.title}`} title={`Send to ${owner.title}`}
            disabled={!text.trim()} aria-busy={sending || undefined}>
            <Icon name="arrowUp" size={14} />
          </button>
        ) : (
          <button type="button" className="btn-quiet" onClick={onNewSession}>New session</button>
        )}
      </div>
    </form>
  );
}
