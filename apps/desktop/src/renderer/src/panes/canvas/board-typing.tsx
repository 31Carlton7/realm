import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@realm/ui";
import { CARD_FRAME_RETYPE, CARD_FRAME_STYLE, PICK_TEXT_MAX, type BoardApplyResult, type BoardOp, type CardFrameCommand } from "@realm/contracts";
import type { CardBody } from "./use-board";
import type { UndoStack } from "./undo";

/** How long a note rests after a keystroke before it is written: the documents pane's `AUTOSAVE_MS`. */
export const NOTE_PAUSE_MS = 700;
/** What ⌘Z says when the step it would take back was built on a card the agent has changed since. */
export const CARD_CHANGED_SINCE = "This card has changed since, so Realm left it as it is.";

/**
 * A card the agent changed while a person was typing in it, which nothing has written over. For a note
 * the person's text is the editor's, still open; for a screen it is `mine`, the element's text as they
 * left it, and `theirs` is that element's text in the agent's file (null when the element no longer
 * holds one text). `hash` is the file's hash now, which Keep mine writes over and nothing older does.
 */
export type Changed =
  | { kind: "note"; card: string; theirs: string; hash: string }
  | { kind: "screen"; card: string; selector: string; mine: string; theirs: string | null; hash: string };

/**
 * A note open for typing. `base` is the hash of the file as this window last read or wrote it, which
 * every save names; `original` is the text the open began from, or the last choice made; `wrote` says
 * a save has landed since then; `sent` is the last text sent; `open` is false while a leave is saving.
 */
type Note = { card: string; text: string; base: string; original: string; wrote: boolean; sent: string; open: boolean };

/** A text being typed in a screen's page: the file's hash when it began, and the frame's address it holds. */
type Retyping = { card: string; selector: string; base: string; shown: string | undefined };

/** What the board lends typing: its page's frame, its keyboard and the column's refusal line. */
export type TypingPage = {
  /** The board or this screen's frame has the keyboard, so typing there takes it from nobody else. */
  mayFocus(card: string): boolean;
  focusFrame(card: string): void;
  /** Hand the keyboard back to the board, from this screen's frame only. */
  focusBoard(card: string): void;
  tell(card: string, command: CardFrameCommand): void;
  refuse(sentence: string): void;
  /** The picked element's text, as the column shows it. */
  retext(card: string, selector: string, text: string): void;
};

type Deps = {
  bodies: Record<string, CardBody>;
  apply: (op: BoardOp) => Promise<BoardApplyResult>;
  stack: UndoStack;
  /** Read these cards' text again. */
  refresh: (ids: readonly string[]) => Promise<unknown>;
  /** Through the board's queue and undo: one step per op sent. */
  send: (ops: BoardOp[], then?: (results: BoardApplyResult[]) => void) => void;
  /** Run a task whose failure is a toast. */
  run: (task: () => Promise<unknown>) => void;
  page: TypingPage;
};

/**
 * Typing in place on a board: a note's Markdown in its own card, and a text in a screen's page.
 *
 * A note saves as it is typed, a pause after the last key, through `card.body` and the hash it last
 * read or wrote; leaving it (Escape, a press outside) saves at once, and the whole visit is one step of
 * ⌘Z. A screen's text is typed in its page and saved when Return or a press outside ends it, through
 * `card.edit` and the file's hash when the typing began; Escape puts the old text back and saves nothing.
 *
 * When the agent changes a card being typed in, nothing is written over: the card says so and the
 * person chooses Keep mine or Take theirs. Whichever is not kept is one ⌘Z away.
 */
export function useTyping({ bodies, apply, stack, refresh, send, run, page }: Deps) {
  const [note, setNote] = useState<Note | null>(null);
  const live = useRef<Note | null>(null);
  /** Hashes of what this visit wrote or took: hearing one of them again is hearing ourselves. */
  const ours = useRef(new Set<string>());
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const leaving = useRef<Promise<void> | null>(null);
  const left = useRef<{ card: string; text: string; hash: string } | null>(null);
  const latest = useRef(bodies);
  latest.current = bodies;
  // Read back since: the board's own copy of the note is the newest again.
  if (left.current && bodies[left.current.card]?.hash === left.current.hash) left.current = null;
  const [changed, setChanged] = useState<Record<string, Changed>>({});
  const owed = useRef(changed);
  owed.current = changed;
  const [retyping, setRetyping] = useState<Retyping | null>(null);
  const typing = useRef<Retyping | null>(null);

  const patch = (next: Partial<Note>) => {
    if (!live.current) return;
    live.current = { ...live.current, ...next };
    setNote(live.current);
  };
  const owe = (c: Changed) => { owed.current = { ...owed.current, [c.card]: c }; setChanged(owed.current); };
  const settle = (card: string) => {
    const { [card]: _, ...rest } = owed.current;
    owed.current = rest;
    setChanged(rest);
  };

  /* ── A note ────────────────────────────────────────────────────────────────────────────────────── */

  /** Write the note's text, after whatever save is already on its way. A choice owed writes nothing. */
  const save = (): Promise<void> => {
    const next = saving.current.then(async () => {
      const n = live.current;
      if (!n || owed.current[n.card] || n.text === n.sent) return;
      const text = n.text;
      patch({ sent: text });
      const r = await apply({ op: "card.body", id: n.card, text, baseHash: n.base });
      if (r.conflict) {
        patch({ sent: n.sent });
        owe({ kind: "note", card: n.card, theirs: r.conflict.currentText, hash: r.conflict.currentHash });
        return;
      }
      if (r.hash) ours.current.add(r.hash);
      patch({ base: r.hash ?? n.base, wrote: true });
    });
    saving.current = next.catch(() => {});
    return next;
  };

  const startNote = (card: string) => {
    if (live.current?.card === card && live.current.open) return;
    run(async () => {
      if (live.current) await leaveNote();
      // A note being left a moment ago may not be read back yet: what it wrote is its newest text,
      // unless the file has been written by someone else since.
      const read = latest.current[card];
      const body = left.current?.card === card && (!read || ours.current.has(read.hash)) ? left.current : read;
      if (live.current || !body) return;
      ours.current = new Set([body.hash]);
      live.current = { card, text: body.text, base: body.hash, original: body.text, wrote: false, sent: body.text, open: true };
      setNote(live.current);
    });
  };

  const typeNote = (text: string) => {
    patch({ text });
    clearTimeout(pause.current);
    pause.current = setTimeout(() => run(save), NOTE_PAUSE_MS);
  };

  /** Escape or a press outside: saved at once, and the visit becomes one step of ⌘Z. A choice owed keeps it open. */
  function leaveNote(): Promise<void> {
    leaving.current ??= leave().finally(() => { leaving.current = null; });
    return leaving.current;
  }
  async function leave(): Promise<void> {
    const n = live.current;
    if (!n || !n.open || owed.current[n.card]) return;
    clearTimeout(pause.current);
    patch({ open: false });
    await save();
    const done = live.current;
    if (!done) return;
    if (owed.current[done.card]) { patch({ open: true }); return; }
    if (done.wrote) stack.record({ op: "card.body", id: done.card, text: done.original, baseHash: done.base });
    left.current = { card: done.card, text: done.sent, hash: done.base };
    await refresh([done.card]).catch(() => {});
    live.current = null;
    setNote(null);
  }

  // The note's file heard changing while it is open: ours, or the agent's, which is a choice to make.
  const heard = note ? bodies[note.card] : undefined;
  useEffect(() => {
    const n = live.current;
    if (!n || !heard || ours.current.has(heard.hash)) return;
    // A choice already on the card names the agent's newest text, so Keep mine needs one press.
    const was = owed.current[n.card];
    if (was) { if (was.kind === "note" && was.hash !== heard.hash) owe({ ...was, theirs: heard.text, hash: heard.hash }); return; }
    if (heard.text === n.sent) return;
    if (heard.text === n.text) { ours.current.add(heard.hash); patch({ base: heard.hash, sent: heard.text }); return; }
    clearTimeout(pause.current);
    owe({ kind: "note", card: n.card, theirs: heard.text, hash: heard.hash });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new read of the note's file is news
  }, [heard?.hash]);

  useEffect(() => () => clearTimeout(pause.current), []);

  /* ── A text in a screen ────────────────────────────────────────────────────────────────────────── */

  /**
   * A double-click on the picked element: the service is asked first whether its text can be typed
   * here, and an element it refuses says why in the column instead. `shown` is the frame's address
   * as it is, held until the typing ends so a change heard meanwhile does not load the page under it.
   */
  const startScreen = (card: string, element: { selector: string; text: string }, shown: string | undefined) => {
    const base = bodies[card]?.hash;
    if (typing.current || !base || !page.mayFocus(card)) return;
    run(async () => {
      if (element.text.length < PICK_TEXT_MAX) {
        const r = await apply({ op: "card.edit", id: card, selector: element.selector, text: { was: element.text, to: element.text, check: true } });
        if (r.refused) { page.refuse(r.refused); return; }
      }
      if (typing.current || !page.mayFocus(card)) return;
      typing.current = { card, selector: element.selector, base, shown };
      setRetyping(typing.current);
      // The page may never take the keyboard itself: the board hands it over, and takes it back at the end.
      page.focusFrame(card);
      page.tell(card, { type: CARD_FRAME_RETYPE, selector: element.selector });
    });
  };

  /** The page's typing ended: kept (Return, a press outside) it is saved; Escape has put the old text back. */
  const endScreen = (card: string, m: { selector: string; was: string; text: string; kept: boolean }) => {
    const t = typing.current;
    if (!t || t.card !== card || t.selector !== m.selector) return;
    typing.current = null;
    setRetyping(null);
    page.focusBoard(card);
    if (!m.kept || m.text.trim() === m.was.trim()) return;
    page.retext(card, m.selector, m.text);
    send([{ op: "card.edit", id: card, selector: m.selector, text: { was: m.was, to: m.text, base: t.base } }], ([r]) => {
      if (r?.conflict) owe({ kind: "screen", card, selector: m.selector, mine: m.text, theirs: r.conflict.theirs ?? null, hash: r.conflict.currentHash });
      else if (r?.refused) {
        page.refuse(r.refused);
        page.retext(card, m.selector, m.was);
        page.tell(card, { type: CARD_FRAME_STYLE, selector: m.selector, edits: [{ prop: "text", value: m.was }] });
      }
    });
  };

  /* ── The choice ────────────────────────────────────────────────────────────────────────────────── */

  /** Write the person's text over the agent's, naming the agent's hash; ⌘Z puts the agent's back. */
  const keepMine = (card: string) => {
    const c = owed.current[card];
    if (!c) return;
    if (c.kind === "screen") {
      if (c.theirs === null) return;
      send([{ op: "card.edit", id: card, selector: c.selector, text: { was: c.theirs, to: c.mine, base: c.hash } }], ([r]) => {
        if (r?.conflict) owe({ ...c, theirs: r.conflict.theirs ?? null, hash: r.conflict.currentHash });
        else { settle(card); if (r?.refused) page.refuse(r.refused); }
      });
      return;
    }
    const n = live.current;
    if (!n || n.card !== card) return;
    const mine = n.text;
    run(async () => {
      const r = await apply({ op: "card.body", id: card, text: mine, baseHash: c.hash });
      if (r.conflict) { owe({ ...c, theirs: r.conflict.currentText, hash: r.conflict.currentHash }); return; }
      if (n.wrote) stack.record({ op: "card.body", id: card, text: n.original, baseHash: n.base });
      if (r.inverse) stack.record(r.inverse);
      if (r.hash) ours.current.add(r.hash);
      patch({ original: mine, base: r.hash ?? c.hash, wrote: false, sent: mine });
      settle(card);
    });
  };

  /** Leave the agent's text as it is; ⌘Z writes the person's back over it. */
  const takeTheirs = (card: string) => {
    const c = owed.current[card];
    if (!c) return;
    if (c.kind === "screen") {
      if (c.theirs !== null) stack.record({ op: "card.edit", id: card, selector: c.selector, text: { was: c.theirs, to: c.mine, base: c.hash } });
      settle(card);
      return;
    }
    const n = live.current;
    if (!n || n.card !== card) return;
    if (n.wrote) stack.record({ op: "card.body", id: card, text: n.original, baseHash: n.base });
    stack.record({ op: "card.body", id: card, text: n.text, baseHash: c.hash });
    ours.current.add(c.hash);
    patch({ text: c.theirs, original: c.theirs, base: c.hash, wrote: false, sent: c.theirs });
    settle(card);
  };

  return {
    /** The note open for typing, and its text while it is open or being saved on the way out. */
    note, startNote, typeNote, leaveNote: () => run(leaveNote),
    /** The screen typed in, and the frame address it holds while it is. */
    retyping, startScreen, endScreen,
    changed, keepMine, takeTheirs,
  };
}

/** A note's Markdown, typed in its own card: the note's face, size and type, with nothing moving. */
export function NoteEditor({ text, onType, onLeave, label }: {
  text: string; onType: (text: string) => void; onLeave: () => void; label: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea ref={field} className="board-note-edit board-typing" value={text} aria-label={label} spellCheck
      onChange={(e) => onType(e.target.value)} onBlur={onLeave}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onLeave(); } }} />
  );
}

/** A press on a choice leaves the keyboard in the note being typed in. */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/**
 * Said under the card the agent changed while it was being typed in, at the screen's own size, until
 * one of the two is chosen. The board leaves presses on it alone.
 */
export function ChangedBar({ changed, style, onKeep, onTake }: {
  changed: Changed; style: CSSProperties; onKeep: () => void; onTake: () => void;
}) {
  const shapeless = changed.kind === "screen" && changed.theirs === null;
  return (
    <div className="board-changed board-typing" role="alert" data-changed={changed.card} style={style}>
      <Icon name="alert" size={12} />
      <span className="board-changed-line">The agent changed this card</span>
      <span className="board-changed-choices">
        <button type="button" className="btn sm ghost" onMouseDown={keepFocus} onClick={onTake}>Take theirs</button>
        <button type="button" className="btn sm" disabled={shapeless} onMouseDown={keepFocus} onClick={onKeep}
          title={shapeless ? "The agent changed what this text is part of, so it can only be kept as the agent left it." : undefined}>Keep mine</button>
      </span>
    </div>
  );
}
