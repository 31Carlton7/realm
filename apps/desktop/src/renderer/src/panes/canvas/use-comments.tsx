import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { Icon } from "@realm/ui";
import { AGENT_META, CARD_FRAME_HEIGHT, CARD_FRAME_PICK, CARD_FRAME_PLACES, CARD_FRAME_WHERE, threadAuthor, type BoardApplyResult, type BoardCard, type BoardOp, type BoardState, type CardFrameCommand, type CardFrameMessage, type CommentThread } from "@realm/contracts";
import { useApp } from "../../state/store";
import { Avatar } from "../../components/Avatar";
import { ColumnScroll } from "../browser/design/ChangeList";
import { shortAge } from "../../components/settings/memories-model";
import { cardAt } from "./board-flow";
import { toBoard, zoomAround, type Box, type Rect, type View } from "./board-geometry";
import {
  PIN, askDraft, cardName, commentPlace, elementBox, firstWords, gather, isUnread, listOrder, newestAt, onBoard, pinBox, pinPlace, readSeen, selectorOf, shownMessages, writeSeen,
  type Pin, type Places, type Seen,
} from "./board-comments";

export type CommentTool = "comment";

/** A comment being written: on a card, at a point of it or on an element of its page, with where that element is in the page. */
type Draft = { card: string; at: { x: number; y: number; selector?: string }; element?: Rect };

export type CommentsDeps = {
  state: BoardState | null;
  /** The board's folder, which names what this Mac has read of its threads. */
  board: string;
  /** The cards where they are drawn now, and the ones near enough the view to be mounted. */
  placed: readonly BoardCard[];
  near: readonly BoardCard[];
  view: View;
  box: Box | null;
  readOnly: boolean;
  tool: string;
  setTool: (tool: "select" | CommentTool) => void;
  setView: (view: View) => void;
  send: (ops: BoardOp[], then?: (results: BoardApplyResult[]) => void) => void;
  /** The screens whose pages are running, which can say where an element is. */
  live: ReadonlySet<string>;
  tellPage: (card: string, command: CardFrameCommand) => void;
  /** The element picked in the screen in use, which C comments on. */
  picked: { card: string; selector: string; rect: Rect } | null;
  owner: { id: string } | null;
  ground: RefObject<HTMLDivElement | null>;
  /** The list takes the column: the Library gives it up. */
  onList: () => void;
};

/** The answering agent's name for "Ask …": the session's agent, else a plain word. */
function useOwnerAgent(owner: { id: string } | null): string {
  return useApp((s) => {
    const kind = owner ? s.sessions[owner.id]?.agentKind : undefined;
    return kind ? AGENT_META[kind].label : "the agent";
  });
}

/** Who wrote a message, as a face: yours, or the agent's own mark by its name. */
function Face({ by, size }: { by: string; size: 16 | 28 }) {
  if (by === "you") return <Avatar size={size === 28 ? 28 : 16} />;
  const meta = Object.values(AGENT_META).find((m) => m.label === by);
  return (
    <span className="board-avatar" data-size={size} aria-hidden="true">
      {meta ? <Icon name={meta.icon} size={size === 28 ? 16 : 12} colored /> : by.slice(0, 1).toUpperCase()}
    </span>
  );
}

/**
 * A board's comments: the Comment tool and C, the pins drawn over the ground at the screen's own size,
 * a thread opened beside its pin, the column's list, and the draft that hands the open ones to the
 * session's agent. BoardView hands each press, key and page message here first, as it does to the flow.
 *
 * Every change is an op on the board's undo. What this window has read is kept on this Mac by thread,
 * so an answer it has not seen puts a dot on the pin and the row until the thread is opened.
 */
export function useComments(d: CommentsDeps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [seen, setSeen] = useState<Seen>(() => readSeen(d.board));
  const [places, setPlaces] = useState<ReadonlyMap<string, Places>>(new Map());
  const askAgent = useOwnerAgent(d.owner);
  const fill = useApp((s) => s.fillFromView);

  const { state, view, box } = d;
  const cards = d.placed;
  const all = useMemo(() => onBoard(state?.comments.threads ?? [], cards), [state, cards]);
  const open = all.filter((t) => !t.resolved);
  const resolved = all.filter((t) => t.resolved);
  const unread = open.filter((t) => isUnread(t, seen));
  const thread = all.find((t) => t.id === openId) ?? null;

  useEffect(() => { setSeen(readSeen(d.board)); }, [d.board]);
  const markSeen = (t: CommentThread) => {
    const at = newestAt(t);
    if ((seen[t.id] ?? 0) >= at) return;
    const next = { ...seen, [t.id]: at };
    setSeen(next);
    writeSeen(d.board, next);
  };
  // An answer that lands while its thread is open is read as it lands.
  useEffect(() => { if (thread) markSeen(thread); });
  // A thread that left the board closes.
  useEffect(() => { if (openId && !thread) setOpenId(null); }, [openId, thread]);

  /** Each running screen is asked where its pinned elements are, when its threads or its page change. */
  const asks = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const t of open) {
      const s = selectorOf(t);
      if (s && d.live.has(t.card)) by.set(t.card, [...(by.get(t.card) ?? []), s]);
    }
    return by;
  }, [open, d.live]);
  const asksKey = [...asks].map(([c, s]) => `${c}:${s.join("\u0000")}`).join("\u0001");
  const ask = (card: string) => { const selectors = asks.get(card); if (selectors) d.tellPage(card, { type: CARD_FRAME_WHERE, selectors }); };
  useEffect(() => { for (const card of asks.keys()) ask(card); }, [asksKey]);

  const focusGround = () => d.ground.current?.focus({ preventScroll: true });
  const startDraft = (next: Draft) => { setDraft(next); setOpenId(null); d.setTool("select"); };
  const openThread = (t: CommentThread) => { setDraft(null); setOpenId(t.id); markSeen(t); };
  const close = () => { setOpenId(null); setDraft(null); focusGround(); };

  /** A page's message about comments. True when it was only for them. */
  const heard = (card: string, m: CardFrameMessage): boolean => {
    if (m.type === CARD_FRAME_PLACES) {
      setPlaces((was) => new Map(was).set(card, new Map(m.places.map((p) => [p.selector, p.rect]))));
      return true;
    }
    // The page loaded again or changed its height: the elements may have moved or gone.
    if (m.type === CARD_FRAME_HEIGHT) ask(card);
    if (m.type === CARD_FRAME_PICK && d.tool === "comment" && !d.readOnly) {
      startDraft({ card, at: { selector: m.selector, x: m.rect.x + m.rect.w, y: m.rect.y }, element: m.rect });
      return true;
    }
    return false;
  };

  /** A press on the ground. True when it was the comments': a pin, a box of theirs, or the tool on a card. */
  const down = (e: ReactPointerEvent): boolean => {
    const target = e.target as Element;
    if (target.closest(".board-comment-ui")) return true;
    if (d.tool !== "comment") return false;
    e.preventDefault();
    if (d.readOnly || !d.ground.current) return true;
    const r = d.ground.current.getBoundingClientRect();
    const p = toBoard(view, { x: e.clientX - r.left, y: e.clientY - r.top });
    const card = cardAt(cards, p);
    if (card) startDraft({ card: card.id, at: { x: Math.round(p.x - card.x), y: Math.round(p.y - card.y) } });
    else { d.setTool("select"); focusGround(); }
    return true;
  };

  const key = (chord: string | null): (() => void) | null => {
    if (chord === "escape" && (draft || thread)) return close;
    if (chord === "escape" && d.tool === "comment") return () => d.setTool("select");
    if (chord !== "c" || d.readOnly) return null;
    const pk = d.picked;
    if (pk) return () => startDraft({ card: pk.card, at: { selector: pk.selector, x: pk.rect.x + pk.rect.w, y: pk.rect.y }, element: pk.rect });
    return () => d.setTool("comment");
  };

  // ---------------------------------------------------------------- what the ground draws

  const cardOf = (id: string) => cards.find((c) => c.id === id);
  const pinOf = (t: CommentThread): Pin | null => {
    const card = cardOf(t.card);
    if (!card) return null;
    const { at, gone } = pinPlace(t, card, places.get(t.card));
    return { thread: t, box: pinBox(at, card, view), gone };
  };
  const nearIds = new Set(d.near.map((c) => c.id));
  const pins = open.filter((t) => nearIds.has(t.card)).map(pinOf).filter((p): p is Pin => p !== null);
  const groups = gather(pins);
  /** The element a thread is on, where its page last said it is. */
  const elementOf = (t: CommentThread): Rect | null => {
    const card = cardOf(t.card), selector = selectorOf(t);
    const rect = selector ? places.get(t.card)?.get(selector) : null;
    return card && rect ? elementBox(rect, card, view) : null;
  };
  const draftBox = draft && (() => {
    const card = cardOf(draft.card);
    if (!card) return null;
    const t = { id: "draft", card: card.id, at: draft.at, resolved: false, messages: [] } as CommentThread;
    return pinBox(pinPlace(t, card, places.get(card.id)).at, card, view);
  })();
  const draftCard = draft && cardOf(draft.card);
  const draftElement = draft?.element && draftCard ? elementBox(draft.element, draftCard, view) : null;
  const openPin = thread && (pinOf(thread) ?? null);

  const send = (ops: BoardOp[]) => d.send(ops);
  const add = (text: string) => {
    if (!draft) return;
    const { card, at } = draft;
    const anchor = at.selector ? { selector: at.selector, x: at.x, y: at.y } : { x: at.x, y: at.y };
    setDraft(null);
    send([{ op: "comment.add", card, at: anchor, text }]);
    focusGround();
  };
  const zoomTo = (g: { box: Rect }) => d.setView(zoomAround(view, view.scale * 2, { x: g.box.x + g.box.w / 2, y: g.box.y + g.box.h / 2 }));
  const askAbout = (threads: CommentThread[]) => {
    if (!d.owner || !state || threads.length === 0) return;
    fill(d.owner.id, askDraft(state.board, threads, cards));
  };

  const over: ReactNode = box && state && (
    <div className="board-comments-over">
      {groups.map((g) => {
        if (g.pins.length > 1) {
          const dot = g.pins.some((p) => isUnread(p.thread, seen));
          return (
            <button key={g.pins[0]!.thread.id} type="button" className="board-pin board-comment-ui" data-gathered="" data-unread={dot ? "" : undefined}
              style={{ left: g.box.x, top: g.box.y }} title="Zoom in to these comments"
              aria-label={`${g.pins.length} comments${dot ? ", new answers" : ""}. Zoom in`} onClick={() => zoomTo(g)}>
              {g.pins.length}
            </button>
          );
        }
        const p = g.pins[0]!;
        const by = threadAuthor(p.thread) ?? "you";
        const dot = isUnread(p.thread, seen);
        return (
          <button key={p.thread.id} type="button" className="board-pin board-comment-ui" data-thread={p.thread.id} data-gone={p.gone ? "" : undefined} data-open={openId === p.thread.id ? "" : undefined}
            data-unread={dot ? "" : undefined} style={{ left: p.box.x, top: p.box.y }}
            aria-label={`Comment by ${by === "you" ? "you" : by}: ${firstWords(p.thread, 60)}${dot ? ", new answer" : ""}`}
            aria-expanded={openId === p.thread.id} onClick={() => (openId === p.thread.id ? close() : openThread(p.thread))}>
            <Face by={by} size={16} />
          </button>
        );
      })}
      {draft && draftBox && (
        <>
          <span className="board-pin board-comment-ui" data-draft="" style={{ left: draftBox.x, top: draftBox.y }} aria-hidden="true"><Avatar size={16} /></span>
          <NewComment key={`${draft.card}\n${draft.at.selector ?? `${draft.at.x},${draft.at.y}`}`} pin={draftBox} element={draftElement} ground={box}
            onAdd={add} onClose={close} />
        </>
      )}
      {thread && (() => {
        const card = cardOf(thread.card);
        const anchor = openPin?.box ?? (card ? pinBox({ x: card.x + card.w, y: card.y }, card, view) : null);
        if (!card || !anchor) return null;
        return (
          <ThreadCard key={thread.id} thread={thread} cardName={cardName(card)} gone={openPin?.gone ?? false} pin={anchor} element={elementOf(thread)} ground={box}
            readOnly={d.readOnly} askAgent={d.owner ? askAgent : null}
            onReply={(text) => send([{ op: "comment.reply", thread: thread.id, text }])}
            onResolve={(to) => { send([{ op: "comment.resolve", thread: thread.id, resolved: to }]); if (to) close(); }}
            onDelete={() => { send([{ op: "comment.remove", thread: thread.id }]); close(); }}
            onAsk={() => askAbout([thread])} onClose={close} />
        );
      })()}
    </div>
  );

  const toolButton: ReactNode = (
    <button type="button" className="icon-btn" aria-pressed={d.tool === "comment"} title="Comment: press a card, or an element in a screen (C)" aria-label="Comment"
      disabled={d.readOnly} onClick={() => d.setTool(d.tool === "comment" ? "select" : "comment")}>
      <Icon name="boardComment" size={18} />
    </button>
  );

  const barButton: ReactNode = (
    <button type="button" className="icon-btn board-comments-count" aria-pressed={listOpen}
      title="Comments" aria-label={`Comments, ${open.length} open${unread.length ? `, ${unread.length} with new answers` : ""}`}
      onClick={() => { if (!listOpen) d.onList(); setListOpen((o) => !o); }}>
      <Icon name="boardComment" size={16} />
      {open.length > 0 && <span className="board-comments-n">{open.length}</span>}
      {unread.length > 0 && <span className="board-dot" aria-hidden="true" />}
    </button>
  );

  const row = (t: CommentThread) => {
    const card = cardOf(t.card);
    const answers = shownMessages(t).length - 1;
    const dot = isUnread(t, seen);
    return (
      <button key={t.id} type="button" className="board-comment-row" data-open={openId === t.id ? "" : undefined}
        aria-label={`${card ? cardName(card) : "Card"}: ${firstWords(t, 60)}${answers ? `, ${answers} answer${answers === 1 ? "" : "s"}` : ""}${dot ? ", new answer" : ""}`}
        onClick={() => {
          if (card && box && !t.resolved) {
            const pin = pinOf(t);
            if (pin && (pin.box.x < 0 || pin.box.y < 0 || pin.box.x > box.w || pin.box.y > box.h)) {
              const at = toBoard(view, { x: pin.box.x + PIN / 2, y: pin.box.y + PIN / 2 });
              d.setView({ ...view, left: box.w / 2 - at.x * view.scale, top: box.h / 2 - at.y * view.scale });
            }
          }
          openThread(t);
        }}>
        <Face by={threadAuthor(t) ?? "you"} size={16} />
        <span className="board-comment-row-text">
          <span className="board-comment-row-card">{card ? cardName(card) : "Card"}</span>
          <span className="board-comment-row-words">{firstWords(t)}</span>
        </span>
        {answers > 0 && <span className="board-comment-row-n">{answers}</span>}
        {dot && <span className="board-dot" aria-hidden="true" />}
      </button>
    );
  };

  const column: ReactNode = listOpen && state && (
    <aside className="board-comments dm-insp" aria-label="Comments">
      <div className="dm-head board-comments-head">
        <div className="dm-name">Comments</div>
        <span className="board-bar-gap" />
        {d.owner && open.length > 0 && (
          <button type="button" className="btn-quiet" title={`Put the open comments in ${askAgent}'s prompter, to send when you are ready`}
            onClick={() => askAbout(listOrder(open, seen))}>Ask {askAgent}</button>
        )}
      </div>
      <ColumnScroll>
        {all.length === 0 && (
          <div className="dm-empty">
            <span className="dm-tile"><Icon name="boardComment" size={20} /></span>
            <span className="dm-empty-title">No comments yet</span>
            <span className="dm-empty-cap">Press C, then a card or an element in a screen, to leave a note for you and your agent.</span>
          </div>
        )}
        {listOrder(open, seen).map(row)}
        {resolved.length > 0 && (
          <section className="board-comments-resolved" aria-label="Resolved">
            <div className="board-comments-section">Resolved</div>
            {listOrder(resolved, seen).map(row)}
          </section>
        )}
      </ColumnScroll>
    </aside>
  );

  return { heard, down, key, over, toolButton, barButton, column, listOpen, busy: draft !== null || thread !== null };
}

/** Escape leaves, Return sends, Shift Return is a new line; the board's keys never see what is typed. */
const fieldKeys = (send: () => void, leave: () => void) => (e: ReactKeyboardEvent) => {
  e.stopPropagation();
  if (e.key === "Escape") { e.preventDefault(); leave(); return; }
  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
};

/** The box's size, measured, so it is placed whole beside its pin. */
function useSize(ref: RefObject<HTMLElement | null>, start: { w: number; h: number }) {
  const [size, setSize] = useState(start);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** A new comment's box, opened where it was put with the keyboard in it. Escape leaves nothing behind. */
function NewComment({ pin, element, ground, onAdd, onClose }: { pin: Rect; element: Rect | null; ground: Box; onAdd: (text: string) => void; onClose: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState("");
  const size = useSize(form, { w: 300, h: 80 });
  const add = () => { const t = text.trim(); if (t) onAdd(t); };
  const at = commentPlace(pin, element, size, ground);
  return (
    <form ref={form} className="board-comment-new board-comment-ui" aria-label="New comment" style={{ left: at.x, top: at.y }}
      onKeyDown={fieldKeys(add, onClose)} onSubmit={(e) => { e.preventDefault(); add(); }}>
      <textarea className="board-comment-in" rows={1} autoFocus value={text} placeholder="Add a comment" aria-label="Comment"
        onChange={(e) => setText(e.target.value)} />
      <div className="board-comment-ctl">
        <span className="board-bar-gap" />
        <button type="submit" className="board-comment-send" aria-label="Comment" title="Comment (Return)" disabled={!text.trim()}>
          <Icon name="arrowUp" size={14} />
        </button>
      </div>
    </form>
  );
}

/** A thread opened beside its pin: who said what and when, a field to answer in, and what can be done with it. */
function ThreadCard({ thread, cardName: name, gone, pin, element, ground, readOnly, askAgent, onReply, onResolve, onDelete, onAsk, onClose }: {
  thread: CommentThread; cardName: string; gone: boolean; pin: Rect; element: Rect | null; ground: Box; readOnly: boolean; askAgent: string | null;
  onReply: (text: string) => void; onResolve: (to: boolean) => void; onDelete: () => void; onAsk: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const size = useSize(box, { w: 320, h: 160 });
  const now = Date.now();
  const mine = threadAuthor(thread) === "you";
  const reply = () => { const t = text.trim(); if (!t) return; onReply(t); setText(""); };
  const at = commentPlace(pin, element, size, ground);
  return (
    <div ref={box} className="board-thread board-comment-ui" role="dialog" aria-label={`Comment on ${name}`} style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); } }}>
      <div className="board-thread-head">
        <span className="board-thread-card">{name}</span>
        <span className="board-bar-gap" />
        {!readOnly && (
          <button type="button" className="icon-btn ghost" aria-label={thread.resolved ? "Reopen" : "Resolve"} title={thread.resolved ? "Reopen" : "Resolve"}
            onClick={() => onResolve(!thread.resolved)}>
            <Icon name={thread.resolved ? "undo" : "checkCircle"} size={14} />
          </button>
        )}
        {!readOnly && mine && (
          <button type="button" className="icon-btn ghost danger" aria-label="Delete thread" title="Delete this thread (⌘Z brings it back)" onClick={onDelete}>
            <Icon name="trash" size={14} />
          </button>
        )}
        <button type="button" className="icon-btn ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" size={14} /></button>
      </div>
      {gone && <div className="board-thread-gone" role="status"><Icon name="alert" size={12} /><span>The part of the page this was on has gone.</span></div>}
      <ColumnScroll>
        {shownMessages(thread).map((m, i) => (
          <div key={m.id ?? i} className="board-thread-message" data-selectable="">
            <Face by={m.by} size={16} />
            <div className="board-thread-body">
              <div className="board-thread-who"><b>{m.by === "you" ? "You" : m.by}</b><span>{shortAge(m.at, now)}</span></div>
              <div className="board-thread-text">{m.text}</div>
            </div>
          </div>
        ))}
      </ColumnScroll>
      {!readOnly && (
        <form className="board-thread-reply" onKeyDown={fieldKeys(reply, onClose)} onSubmit={(e) => { e.preventDefault(); reply(); }}>
          <textarea className="board-comment-in" rows={1} autoFocus value={text} placeholder="Reply" aria-label="Reply" onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="board-comment-send" aria-label="Reply" title="Reply (Return)" disabled={!text.trim()}><Icon name="arrowUp" size={14} /></button>
        </form>
      )}
      {askAgent && !thread.resolved && (
        <div className="board-thread-foot">
          <button type="button" className="btn-quiet" title={`Put this thread in ${askAgent}'s prompter, to send when you are ready`} onClick={onAsk}>Ask {askAgent}</button>
        </div>
      )}
    </div>
  );
}
