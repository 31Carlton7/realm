import { steerNote, type AgentKind, type QueuedPrompt, type QueueTurn } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { formatEffort } from "@realm/view";
import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type { SubmitKey } from "../../state/store";
import { AttachmentTile, MoreSquare, useOneRow } from "./AttachmentTile";
import { prefersReducedMotion } from "../../reduced-motion";

/** What a queued row can do with its message. Edit holds it on the server while the field is open
 *  (`sessions.holdQueued`), so a turn that settles mid-edit cannot send the old text. */
export type QueueActions = {
  onRelease: (queuedId: string) => void;
  onDrop: (queuedId: string) => void;
  /** Answers false when the message had already gone out, and the field does not open. */
  onBeginEdit: (queuedId: string) => Promise<boolean>;
  onSaveEdit: (queuedId: string, text: string) => void;
  onCancelEdit: (queuedId: string) => void;
  /** Put the message in front of `before`, or last when it is null (`sessions.moveQueued`). */
  onMove: (queuedId: string, before: string | null) => void;
};

/** What the session is set to now and what its running turn went out on (null between turns), which
 *  each queued message is read against, and the name the picker's chip gives a model id. */
type SessionRun = QueueTurn & { turn: QueueTurn | null; modelName: (model: string | null) => string };

/**
 * What a queued message will run on, where that is not what the picker says now or not what the
 * turn running went out on — "Opus 5.5 · XHigh" — and only those parts. A message queued after the
 * picker moved mid-turn matches the picker and not the turn, and is named; one matching both has
 * nothing to add. A level alone says what it is a level of. Null too for a message from a server
 * that did not keep them.
 */
function runsOnLabel(q: QueuedPrompt, now: SessionRun): string | null {
  const differs = <K extends keyof QueueTurn>(k: K, v: QueueTurn[K] | undefined) =>
    v !== undefined && (v !== now[k] || (now.turn !== null && v !== now.turn[k]));
  const model = differs("model", q.model) ? now.modelName(q.model ?? null) : null;
  // Beside a model the level reads as the chip writes it, "Opus 5.5 · XHigh".
  const level = !differs("effort", q.effort) ? null
    : !q.effort ? "Default effort" : model ? formatEffort(q.effort) : `${formatEffort(q.effort)} effort`;
  const parts = [model, level, differs("fastMode", q.fastMode) ? (q.fastMode ? "Fast" : "Fast off") : null].filter((p) => p !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** From this many waiting, the queue folds to one line until it is asked for: three cards above the
 *  prompter push the box being typed in halfway up the pane. */
export const QUEUE_FOLD_AT = 3;
/** How long a row that went out stays to fold away: `--dur-swap`, the rung `rl-queue-out` runs on. */
const LEAVE_MS = 180;
/** The drag's own type, so the prompter's file and item drops (which read theirs) let it pass. */
const DRAG_TYPE = "application/x-realm-queued";

/** What a message queued after a switch of agents waits on, until the switch's hand-off note lands. */
export const HANDOFF_WAIT = "Waiting for the hand-off note…";

/** When the queue goes, in the words its head uses: one message, or the order several go in. After a
 *  switch, first of all the hand-off note, which the new agent must have before anything goes. */
export function queueWhen(ordinaryCount: number, running: boolean, handoff = false): string {
  if (handoff) return "waits for the hand-off note";
  return ordinaryCount <= 1
    ? (running ? "sends when this turn ends" : "sends when the next turn ends")
    : (running ? "in order, as each turn ends" : "in order, from the next turn's end");
}

/** A message's place in the queue, as its well says it: "Next", then "2nd", "3rd"… */
export function queuePlace(i: number): string {
  if (i === 0) return "Next";
  const n = i + 1;
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${end}`;
}

/**
 * The rows that just left, kept a moment so they fold away rather than vanish — a Send now that made
 * the row blink out reads as a click that lost the message. Each is put back at the index it left
 * from, inert. Under Reduce motion nothing lingers.
 */
function useLeaving(queued: QueuedPrompt[]): { q: QueuedPrompt; leaving: boolean }[] {
  const prev = useRef(queued);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [gone, setGone] = useState<{ q: QueuedPrompt; at: number }[]>([]);
  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = queued;
    if (was === queued || prefersReducedMotion()) return;
    const left = was.flatMap((q, at) => (q.afterGroupId || queued.some((n) => n.id === q.id) ? [] : [{ q, at }]));
    if (left.length === 0) return;
    setGone((g) => [...g.filter((x) => !left.some((l) => l.q.id === x.q.id)), ...left]);
    // Not cleared when the queue changes again — a second change inside the fold would otherwise
    // strand the first row's ghost for good. Only an unmount takes them.
    const t = setTimeout(() => { timers.current.delete(t); setGone((g) => g.filter((x) => !left.includes(x))); }, LEAVE_MS);
    timers.current.add(t);
  }, [queued]);
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  const rows = queued.map((q) => ({ q, leaving: false }));
  for (const g of [...gone].sort((a, b) => a.at - b.at)) {
    if (!rows.some((r) => r.q.id === g.q.id)) rows.splice(Math.min(g.at, rows.length), 0, { q: g.q, leaving: true });
  }
  return rows;
}

/** The files going with a queued message: the prompter's squares, on one row that ends in "+N" when
 *  they do not fit. They go as they are, so none of them has a remove here. */
function QueuedFiles({ files }: { files: QueuedPrompt["attachments"] }) {
  const row = useRef<HTMLUListElement>(null);
  const more = useRef<HTMLLIElement>(null);
  const [expanded, setExpanded] = useState(false);
  const { visible, hidden } = useOneRow(row, more, files, expanded);
  return (
    <ul ref={row} className="queue-files" data-expanded={expanded || undefined} aria-label="Attachments">
      {files.map((a, index) => (
        <li key={a.path} className="queue-file" data-overflow={index >= visible || undefined}>
          <AttachmentTile path={a.path} mime={a.mime} siblings={files} preview={index < visible} />
        </li>
      ))}
      <MoreSquare more={more} hidden={hidden} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
    </ul>
  );
}

/**
 * The messages waiting for this turn to end, oldest first — a card above the prompter. One message
 * says when it goes on its own last line; two or more get a head that says how many and in what order.
 *
 * Above the input rather than in the transcript, because they are not transcript: nothing has been
 * asked yet, and a bubble for a message no agent has seen would make the log claim otherwise.
 *
 * Each message shows two lines of itself (a click shows the rest), the files going with it as the
 * prompter's own squares, and under them a line with its state and its three actions, which stay on
 * screen: Edit, Remove, Send now. Order is the queue's order, so two or more can be dragged by the
 * handle, or moved with ⌥↑ / ⌥↓ from anywhere in the row; from three the card folds to one line
 * until it is opened.
 *
 * The send-now sits on the row rather than in the button corner, which is Stop's while a turn runs.
 * What it costs is `steerNote`'s answer and differs by agent.
 *
 * A message queued on another model, level or fast mode than the session is on now says which under
 * its text, since that is what its turn runs on (`runsOnLabel`).
 *
 * A message is edited in place, as plain text: an element chip shows as its `@[label]` token, and
 * taking the token out drops the chip (the server's `keepLiveChips`), exactly as in the prompter.
 */
export function ComposerQueue({ kind, queued, running, submitKey, actions, run = null, pendingMove = null, handoff = false, variant = "card" }: {
  kind: AgentKind; queued: QueuedPrompt[]; running: boolean; submitKey: SubmitKey; actions: QueueActions;
  /** A switch of agents is still writing its hand-off note, which is what the queue waits on now. */
  handoff?: boolean;
  run?: SessionRun | null;
  /** "stack": the Queued tab of the prompter's stack, which says how many and in what order in its own
   *  head, so the list has no head and no fold, and each well says its place. */
  variant?: "card" | "stack";
  /** A move waiting for this turn to end ("Move after this turn"): said first, since it happens at
   *  the turn's end before anything queued goes, and called off from here. */
  pendingMove?: { to: string; onCancel: () => void } | null;
}) {
  const [editing, setEditingState] = useState<{ id: string; text: string; was: string } | null>(null);
  // Mirrored in a ref so the Enter that closes the field and the blur that follows it are one close,
  // not two saves.
  const open = useRef(editing);
  const setEditing = (v: typeof editing) => { open.current = v; setEditingState(v); };
  const [unfolded, setUnfolded] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; side: "before" | "after" } | null>(null);
  const rows = useLeaving(queued);
  const listId = useId();
  // The message went out (or was removed elsewhere) while its field was open: what was typed is not
  // thrown away — a save of a message that is gone lands in the draft.
  useEffect(() => {
    if (!editing || queued.some((q) => q.id === editing.id)) return;
    if (editing.text !== editing.was && editing.text.trim()) actions.onSaveEdit(editing.id, editing.text);
    setEditing(null);
  }, [queued, editing, actions]);
  const moveLine = pendingMove && (
    <div className="queue-head queue-move">
      <Icon name="arrowRight" size={12} className="queue-head-glyph" />
      <span className="queue-head-title">Move after this turn</span>
      <span className="queue-head-when"><span className="queue-head-sep" aria-hidden="true">·</span>to {pendingMove.to}</span>
      <button type="button" className="queue-fold" onClick={pendingMove.onCancel}>Cancel</button>
    </div>
  );
  if (rows.length === 0) {
    return moveLine ? <section className="composer-queue" aria-label="Queued move">{moveLine}</section> : null;
  }

  const n = queued.length;
  const ordinaryCount = queued.filter((q) => !q.afterGroupId).length;
  const note = steerNote(kind);
  // A row being edited here is never folded out of sight.
  const stack = variant === "stack";
  const folded = !stack && n >= QUEUE_FOLD_AT && !unfolded && !editing;
  const heldCount = queued.filter((q) => q.held).length + (editing && !queued.find((q) => q.id === editing.id)?.held ? 1 : 0);
  const when = queueWhen(ordinaryCount, running, handoff);
  const lone = n === 1 && !pendingMove;
  const loneWhen = handoff ? HANDOFF_WAIT : running ? "Sends when this turn ends" : "Sends when the next turn ends";

  const begin = async (q: QueuedPrompt) => {
    if (await actions.onBeginEdit(q.id)) setEditing({ id: q.id, text: q.text, was: q.text });
  };
  const close = (save: boolean) => {
    const e = open.current;
    if (!e) return;
    const changed = e.text !== e.was;
    // An edit to nothing at all is not a message; keep the field open rather than send it or drop it.
    if (save && changed && !e.text.trim() && !queued.find((q) => q.id === e.id)?.attachments.length) return;
    setEditing(null);
    if (save && changed) actions.onSaveEdit(e.id, e.text);
    else actions.onCancelEdit(e.id);
  };
  const onFieldKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); return; }
    if (e.key !== "Enter" || e.shiftKey) return;
    // The prompter's own send chord, so a correction is saved with the key that sends a message.
    if (e.metaKey || e.ctrlKey || submitKey === "enter") { e.preventDefault(); close(true); }
  };
  /** One step up or down. The anchor is the id the message lands in front of, as the server takes it. */
  const step = (i: number, by: -1 | 1) => {
    const q = queued[i];
    if (!q || q.afterGroupId) return;
    if (by === -1 && i > 0) actions.onMove(q.id, queued[i - 1]!.id);
    if (by === 1 && i < ordinaryCount - 1) actions.onMove(q.id, i + 2 < ordinaryCount ? queued[i + 2]!.id : null);
  };
  const onRowKey = (e: KeyboardEvent<HTMLLIElement>, i: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || ordinaryCount < 2 || i < 0 || i >= ordinaryCount) return;
    if ((e.target as HTMLElement).tagName === "TEXTAREA") return; // the field's own ⌥-arrows move the caret
    e.preventDefault();
    const id = queued[i]!.id;
    step(i, e.key === "ArrowUp" ? -1 : 1);
    // The focus rides with the message, so a second ⌥↑ moves it again.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-queued-id="${CSS.escape(id)}"] .queue-text`)?.focus());
  };
  const toggleText = (id: string) => setExpanded((s) => {
    const next = new Set(s);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  /* Dragged by its handle, dropped on any row: the top half lands in front of it, the bottom half
     behind. The drop line is drawn on the row it would land against, never by moving the rows under
     the pointer — a list that shuffles while it is aimed at is a list that cannot be aimed at. */
  const sideOf = (e: DragEvent<HTMLElement>): "before" | "after" => {
    const r = e.currentTarget.getBoundingClientRect();
    return r.height > 0 && e.clientY > r.top + r.height / 2 ? "after" : "before";
  };
  const onDragOver = (e: DragEvent<HTMLLIElement>, id: string) => {
    if (!dragging || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const side = sideOf(e);
    if (dropAt?.id !== id || dropAt.side !== side) setDropAt({ id, side });
  };
  const onDropRow = (e: DragEvent<HTMLLIElement>, i: number) => {
    const moving = dragging;
    if (!moving || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    const side = sideOf(e);
    setDragging(null);
    setDropAt(null);
    const target = queued[i]!;
    const before = side === "before" ? target.id : i + 1 < ordinaryCount ? queued[i + 1]!.id : null;
    if (before === moving) return;
    const from = queued.findIndex((q) => q.id === moving);
    const to = before === null ? ordinaryCount : queued.findIndex((q) => q.id === before);
    if (to === from || to === from + 1) return; // dropped where it already is
    actions.onMove(moving, before);
  };

  const head = (
    <div className="queue-head">
      <Icon name="clock" size={12} className="queue-head-glyph" />
      <span className="queue-head-title">{n <= 1 ? "Queued" : `${n} queued`}</span>
      {folded ? (
        <span className="queue-head-next" title={queued[0]?.text}>
          <span className="queue-head-sep" aria-hidden="true">·</span>Next: {queued[0]?.text || "(attachments only)"}
        </span>
      ) : ordinaryCount > 0 && (
        <span className="queue-head-when"><span className="queue-head-sep" aria-hidden="true">·</span>{when}</span>
      )}
      {heldCount > 0 && folded && <span className="queue-head-held">· {heldCount} being edited</span>}
      {n >= QUEUE_FOLD_AT && (
        <button type="button" className="queue-fold" aria-expanded={!folded} aria-controls={listId}
          disabled={!!editing} onClick={() => setUnfolded(folded)}>
          {folded ? "Show all" : "Show less"}
          <Icon name={folded ? "chevronDown" : "chevronUp"} size={12} />
        </button>
      )}
    </div>
  );

  return (
    <section className="composer-queue" aria-label="Queued messages" data-count={n} data-folded={folded || undefined} data-variant={stack ? "stack" : undefined}>
      {moveLine}
      {!lone && !stack && head}
      {!folded && (
        <ol className="queue-list" id={listId} data-dragging={dragging ? "" : undefined}>
          {rows.map(({ q, leaving }) => {
            const i = queued.findIndex((x) => x.id === q.id);
            const mine = !leaving && editing?.id === q.id;
            // Held and not by this field: another window is editing it, so this one only shows that.
            const elsewhere = q.held && !mine;
            const long = expanded.has(q.id);
            const reorderable = ordinaryCount >= 2 && !q.afterGroupId;
            const movable = reorderable && !leaving && !mine;
            const deferredLabel = q.deferredStatus === "retry" ? "Delivery needs a retry"
              : q.deferredStatus === "ready" ? "Ready to send" : "Runs when results land";
            const runsOn = run && runsOnLabel(q, run);
            return (
              <li key={q.id} className="composer-queue-item" data-queued-id={q.id}
                data-leaving={leaving || undefined} inert={leaving || undefined} aria-hidden={leaving || undefined}
                data-editing={mine || undefined} data-held={q.held || mine || undefined}
                data-dragging={dragging === q.id || undefined}
                data-drop={dropAt?.id === q.id && dragging !== q.id ? dropAt.side : undefined}
                onKeyDown={(e) => onRowKey(e, i)}
                onDragOver={reorderable ? (e) => onDragOver(e, q.id) : undefined}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropAt?.id === q.id) setDropAt(null); }}
                onDrop={reorderable ? (e) => onDropRow(e, i) : undefined}>
                {reorderable && (
                  <span className="queue-grip" draggable={movable} aria-hidden="true" title="Drag to reorder (⌥↑ ⌥↓)"
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, q.id);
                      e.dataTransfer.effectAllowed = "move";
                      const row = e.currentTarget.closest("li");
                      if (row) e.dataTransfer.setDragImage(row, 16, 12);
                      setDragging(q.id);
                    }}
                    onDragEnd={() => { setDragging(null); setDropAt(null); }}>
                    <Icon name="grip" size={12} />
                  </span>
                )}
                <div className="queue-item-body">
                  <div className="queue-main">
                    {mine ? (
                      <textarea className="queue-edit" aria-label={`Edit queued message ${i + 1}`} autoFocus rows={1}
                        value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                        onKeyDown={onFieldKey} onBlur={() => close(true)} />
                    ) : (
                      /* Two lines at rest, the whole of it on a click: enough to recognise what is
                         coming without the tray outgrowing the box being typed in. */
                      <button type="button" className="queue-text" aria-expanded={long} data-long={long || undefined}
                        aria-label={`Queued message ${i + 1} of ${n}: ${q.text || "attachments only"}`}
                        onClick={() => toggleText(q.id)}>
                        {q.text || <span className="queue-text-empty">Attachments only</span>}
                      </button>
                    )}
                    {/* Its words in a tooltip only once a narrow row has cut them short. */}
                    {runsOn && <span className="queue-runs" data-tip="clipped"><span data-tip-text>{runsOn}</span></span>}
                    {q.attachments.length > 0 && <QueuedFiles files={q.attachments} />}
                    <div className="queue-foot">
                      {mine || elsewhere ? (
                        <span className="queue-status queue-held" role="status">
                          <Icon name={mine ? "edit" : "pause"} size={12} />
                          {mine
                            ? <>Held while you edit<span className="queue-held-keys"> · {submitKey === "enter" ? "↵" : "⌘↵"} saves · esc cancels</span></>
                            : "Being edited in another window"}
                        </span>
                      ) : q.afterGroupId ? (
                        <span className="queue-status"><Icon name="clock" size={12} />{deferredLabel}</span>
                      ) : lone ? (
                        <span className="queue-status queue-when"><Icon name="clock" size={12} />{loneWhen}</span>
                      ) : stack ? (
                        <span className="queue-status queue-place"><Icon name="clock" size={12} />{queuePlace(i)}</span>
                      ) : null}
                      <div className="queue-actions">
                        {reorderable && (
                          <span className="queue-steps">
                            <button type="button" className="btn ghost icon sm queue-up" aria-label="Move up" title="Move up (⌥↑)"
                              disabled={!movable || i === 0} onClick={() => step(i, -1)}>
                              <Icon name="chevronUp" size={14} />
                            </button>
                            <button type="button" className="btn ghost icon sm queue-down" aria-label="Move down" title="Move down (⌥↓)"
                              disabled={!movable || i === ordinaryCount - 1} onClick={() => step(i, 1)}>
                              <Icon name="chevronDown" size={14} />
                            </button>
                          </span>
                        )}
                        {!mine && (
                          <button type="button" className="btn ghost icon sm queue-edit-btn" aria-label={`Edit queued message: ${q.text}`} title="Edit"
                            disabled={elsewhere} onClick={() => void begin(q)}>
                            <Icon name="edit" size={14} />
                          </button>
                        )}
                        <button type="button" className="btn ghost icon sm queue-drop" aria-label={`Remove queued message: ${q.text}`} title="Remove"
                          onMouseDown={(e) => { if (mine) e.preventDefault(); }}
                          onClick={() => { if (mine) setEditing(null); actions.onDrop(q.id); }}>
                          <Icon name="trash" size={14} />
                        </button>
                        {/* Words where there is room, the send arrow where there is not: in a narrow pane
                            the two words took the width the message needed. */}
                        <button type="button" className="btn sm queue-send" aria-label="Send now" title={q.afterGroupId ? "Send without waiting for results" : note} disabled={mine || elsewhere}
                          // Clicked from an open field, the field's blur has already saved; this would only race it.
                          onMouseDown={(e) => { if (mine) e.preventDefault(); }}
                          onClick={() => actions.onRelease(q.id)}>
                          <Icon name="arrowUp" size={14} className="queue-send-glyph" />
                          <span className="queue-send-label">Send now</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
