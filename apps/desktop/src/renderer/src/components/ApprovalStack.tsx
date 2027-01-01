import { commandPrefix, writeAccessLine, type AlwaysScope, type Asker } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { LIFT_MOVED, placeToastStack, type Rect, type ToastPlacement } from "../state/no-overlay";
import { useRequestsOnScreen } from "../state/requests-on-screen";
import { useApp, useBrowserRects, type PermissionDecision } from "../state/store";
import { useTranscriptHold } from "../state/use-transcript-hold";
import type { PendingPermission } from "../panes/session/transcript-model";
import { sessionAsker } from "../panes/session/PendingRequest";
import { askerIcon, askerLine } from "../panes/session/QuestionCard";
import { approvalsFrom, type Approval } from "./approval-stack";
import { relTime } from "./CommandPalette";
import { needsYouOf, useSidebarState } from "./sidebar/use-sidebar-model";
import { SpaceTile } from "./SpaceIcon";

/** The mockup's `.ap` width, and the narrowest it goes to stay clear of a browser view. */
const WIDTH = 380;
const MIN_WIDTH = 280;
/** Off the window's edges, and off a prompter or the toasts it stands above (`Toasts`' margin). */
const MARGIN = 16;
/** What the stack stands above: the prompters and Review's bar, as the toasts do, and the toasts
 *  themselves — a notice shown while requests are up joins below them. */
const LIFTS = ".composer-dock, [data-lifts-toasts], section.toasts";
/** How far above a prompter the stack stands: the mockup's 40px, where the toasts keep `MARGIN`. */
const PROMPTER_GAP = 40;

/** A card's leaving: `--dur-exit`, as a toast's (`TOAST_EXIT_MS`). */
const EXIT_MS = 140;
/** How long the pressed button holds before its card leaves: `--dur-press`. */
const HOLD_MS = 120;
/** How long a card that came to the front, or fanned out, ignores a pointer click: its own arrival,
 *  `--dur-move`. A click already on its way, or the second half of a double click on the card it
 *  replaced, was aimed at whatever was there before. */
const ARM_MS = 320;

const NO_PENDING: Record<string, readonly PendingPermission[] | undefined> = {};
const NO_CHOICES: ReadonlyMap<string, PermissionDecision> = new Map();

/** How the front card came to be there: a new request, or the one behind coming forward. */
type Move = "arrive" | "promote";
type Leaving = { approval: Approval; front: boolean; count: number; chosen?: PermissionDecision; index: number; until: number };
const idOf = (a: Approval) => a.permission.requestId;
/** A leaving card's buttons: it has been answered, or folded away, and answers nothing more. */
const IDLE = { onDecide: () => {}, onOpen: () => {}, onSettings: () => {} };

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

/**
 * Each waiting session's pending requests, the same object until one of them changes. The transcripts
 * change on every streamed word; the stack only needs to hear when a request arrives or is answered.
 */
function usePending(ids: readonly string[]): Record<string, readonly PendingPermission[] | undefined> {
  const last = useRef(NO_PENDING);
  return useApp((s) => {
    const prev = last.current;
    let same = Object.keys(prev).length === ids.length;
    const next: Record<string, readonly PendingPermission[] | undefined> = {};
    for (const id of ids) {
      next[id] = s.transcripts[id]?.t.pendingPermissions;
      if (!(id in prev) || prev[id] !== next[id]) same = false;
    }
    if (same) return prev;
    last.current = next;
    return next;
  });
}

/** The minute the wait times are counted against, moved on while there is a card to count. */
function useMinute(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * Approval popups (3.0, direction A): the requests agents are blocked on, as a Sonner stack in the
 * window's bottom-right corner — the newest in front, two peeking behind, fanned out under the
 * pointer. A permission is answered on its card through the same respond call as the transcript's
 * (Deny, Allow always, Allow); a question or a plan opens its session.
 *
 * Fed by Needs you's model, so it lists what Needs you lists plus each sub-agent's request (which
 * Needs you says as a count on its lead's row), and leaves out every request whose own card is in
 * view in this window (`useRequestsOnScreen`). Never times out and never answers on its
 * own; Escape only lets go of it. Off in Settings ▸ Notifications, the requests are where they were:
 * in their transcripts and under Needs you.
 *
 * Placed by `placeToastStack`, as the toasts are: moved along the foot off any browser view and
 * lifted above the prompters and the toasts. Where browser views cover the whole foot, the one under
 * the corner gives it up while a request waits (`toastReserve`).
 */
export function ApprovalStack() {
  const enabled = useApp((s) => s.approvalPopups);
  const state = useSidebarState();
  const rows = useMemo(() => needsYouOf(state, { foldAgents: false }).filter((r) => r.status === "waiting_permission"), [state]);
  const ids = useMemo(() => rows.map((r) => r.session.id), [rows]);
  const pending = usePending(ids);
  // Their requests live in their transcripts, which must outlast every pane that showed them.
  useTranscriptHold(...(enabled ? ids : []));
  const onScreen = useRequestsOnScreen();
  const teammates = useApp((s) => s.teammates);
  const spaces = useApp((s) => s.spaces);
  const openSession = useApp((s) => s.openSession);
  const respondPermission = useApp((s) => s.respondPermission);
  const revealRequest = useApp((s) => s.revealRequest);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const setApprovalFront = useApp((s) => s.setApprovalFront);
  const setReserve = useApp((s) => s.setToastReserve);
  const run = useApp((s) => s.run);
  const browserRects = useBrowserRects();
  const pageOverlay = useApp((s) => s.pageOverlay != null);

  // A waiting session no pane has opened has no transcript yet, and its requests live there.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    // One that stops waiting is let go, and may be dropped before it waits again: it is asked for anew.
    for (const id of asked.current) if (!enabled || !ids.includes(id)) asked.current.delete(id);
    if (!enabled) return;
    for (const id of ids) {
      if (pending[id] !== undefined || asked.current.has(id)) continue;
      asked.current.add(id);
      run(() => openSession(id));
    }
  }, [enabled, ids, pending, openSession, run]);

  const approvals = useMemo(
    () => (enabled ? approvalsFrom(rows, (id) => pending[id], onScreen, (session) => sessionAsker(session, teammates[session.spaceId])) : []),
    [enabled, rows, pending, onScreen, teammates],
  );
  // The button pressed on each request answered here. Those leave on the press: the answer is on its
  // way, and the next request is the front one for the keys, the buttons and ⌥⌘↵.
  const [chosen, setChosen] = useState<ReadonlyMap<string, PermissionDecision>>(NO_CHOICES);
  const live = useMemo(() => (chosen.size === 0 ? approvals : approvals.filter((a) => !chosen.has(idOf(a)))), [approvals, chosen]);
  const front = live.at(-1);
  const older = live.slice(0, -1);

  // The cards on their way out: each one that dropped out of `live`, answered here or anywhere else or
  // brought into view in its own session. Worked out while rendering, so a front card that leaves is
  // the element that was there, in the state it was pressed in.
  const [seen, setSeen] = useState(live);
  const [leaving, setLeaving] = useState<readonly Leaving[]>([]);
  const [move, setMove] = useState<Move>("arrive");
  const [folded, setFolded] = useState(false);
  if (seen !== live) {
    setSeen(live);
    const ids = new Set(live.map(idOf));
    const gone = seen.filter((a) => !ids.has(idOf(a)));
    const was = seen.at(-1);
    if (front && idOf(front) !== (was && idOf(was))) {
      setMove(seen.some((a) => idOf(a) === idOf(front)) ? "promote" : "arrive");
      setFolded(false);
    }
    if (gone.length > 0 || leaving.some((l) => ids.has(idOf(l.approval)))) {
      const now = Date.now();
      setLeaving((cur) => [
        ...cur.filter((l) => !ids.has(idOf(l.approval))),
        ...gone.map((a) => {
          const pressed = chosen.get(idOf(a));
          return { approval: a, front: a === was, count: seen.length, chosen: pressed, index: seen.indexOf(a), until: now + EXIT_MS + (pressed ? HOLD_MS : 0) };
        }),
      ]);
    }
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    const next = Math.min(...leaving.map((l) => l.until));
    const t = setTimeout(() => { const now = Date.now(); setLeaving((cur) => cur.filter((l) => l.until > now)); }, Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => {
    // A pressed request is forgotten once it has left the stack and its session.
    if (chosen.size === 0) return;
    const keep = new Set([...approvals, ...leaving.map((l) => l.approval)].map(idOf));
    if ([...chosen.keys()].some((id) => !keep.has(id))) setChosen((cur) => new Map([...cur].filter(([id]) => keep.has(id))));
  }, [approvals, leaving, chosen]);

  useEffect(() => {
    // ⌥⌘↵ allows a permission and opens anything else: a grant is answered once it has been given.
    setApprovalFront(front ? { sessionId: front.session.id, spaceId: front.spaceId, requestId: front.permission.requestId, kind: front.kind === "permission" ? "permission" : "open" } : null);
  }, [front, setApprovalFront]);
  useEffect(() => () => setApprovalFront(null), [setApprovalFront]);

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const fanned = (hovered || focused) && older.length > 0;
  // Folding back, the older cards go back behind the front one before they go.
  const [wasFanned, setWasFanned] = useState(fanned);
  const [folding, setFolding] = useState<readonly Approval[]>([]);
  if (wasFanned !== fanned) {
    setWasFanned(fanned);
    setFolding(fanned ? [] : older);
  }
  useEffect(() => {
    if (folding.length === 0) return;
    const t = setTimeout(() => { setFolding([]); setFolded(true); }, EXIT_MS);
    return () => clearTimeout(t);
  }, [folding]);
  useEffect(() => { if (live.length === 0) { setHovered(false); setFocused(false); } }, [live.length]);
  const now = useMinute(live.length > 0);
  const shown = live.length + leaving.length;

  const layer = useRef<HTMLElement>(null);
  const [spot, setSpot] = useState<ToastPlacement | null>(null);
  useLayoutEffect(() => {
    const el = layer.current;
    // Held until the last card has finished leaving, so a browser view cannot cut its exit off.
    if (!el || shown === 0) { setReserve(null, "approvals"); setSpot(null); return; }
    let lifts: Element[] = [];
    const place = () => {
      const win = { width: window.innerWidth, height: window.innerHeight };
      const width = Math.min(WIDTH, win.width - 2 * MARGIN);
      const lift = lifts.filter((l) => !pageOverlay || !l.matches(".composer-dock")).map((l) => {
        const r = rectOf(l);
        const extra = l.matches(".composer-dock") ? PROMPTER_GAP - MARGIN : 0;
        return { ...r, y: r.y - extra, height: r.height + extra };
      });
      // A front card on its way out is laid over the stack, out of its flow: the corner it needs is
      // as tall as the taller of the two, or the browser view takes it back mid-exit.
      const height = Math.max(el.offsetHeight, ...[...el.querySelectorAll<HTMLElement>(".ap-front > [data-leaving]")].map((c) => c.offsetHeight));
      const placed = placeToastStack({ win, width, minWidth: Math.min(MIN_WIDTH, width), height, margin: MARGIN, avoid: browserRects, lift });
      const next = placed ?? { left: win.width - MARGIN - width, bottom: MARGIN, width };
      setSpot((cur) => (cur && cur.left === next.left && cur.bottom === next.bottom && cur.width === next.width ? cur : next));
      // No clear spot: the browser view under the corner gives it up while a request waits, as it
      // does for the toasts, rather than painting over the cards.
      setReserve(placed ? null : {
        x: next.left - MARGIN, y: win.height - next.bottom - height - MARGIN,
        width: next.width + 2 * MARGIN, height: height + next.bottom + MARGIN,
      }, "approvals");
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    const track = () => {
      const found = [...document.querySelectorAll(LIFTS)];
      if (found.length === lifts.length && found.every((l, k) => l === lifts[k])) return false;
      ro?.disconnect();
      lifts = found;
      ro?.observe(el);
      for (const l of lifts) ro?.observe(l);
      return true;
    };
    track();
    place();
    window.addEventListener("resize", place);
    // The Running tray moved to another corner: the stack keeps clear of where it is now.
    document.addEventListener(LIFT_MOVED, place);
    const mo = new MutationObserver((changes) => {
      const arrived = changes.some((m) => [...m.addedNodes].some((n) => n instanceof Element && (n.matches(LIFTS) || n.querySelector(LIFTS) !== null)));
      if ((arrived || lifts.some((l) => !l.isConnected)) && track()) place();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { window.removeEventListener("resize", place); document.removeEventListener(LIFT_MOVED, place); ro?.disconnect(); mo.disconnect(); };
  }, [shown, fanned, browserRects, pageOverlay, setReserve]);
  useEffect(() => () => setReserve(null, "approvals"), [setReserve]);

  if (shown === 0) return null;

  const decide = (a: Approval, decision: PermissionDecision, scope?: AlwaysScope) => {
    const id = idOf(a);
    setChosen((cur) => new Map(cur).set(id, decision));
    run(async () => {
      try {
        await respondPermission(a.session.id, a.permission.requestId, decision, undefined, scope);
      } catch (e) {
        // Not sent: the request comes back to the stack, as it is still waiting.
        setChosen((cur) => { const next = new Map(cur); next.delete(id); return next; });
        throw e;
      }
    });
  };
  const open = (a: Approval) => run(() => revealRequest(a.session.id, a.spaceId));
  const openSettings = () => openSettingsPage("computer-use");
  const spaceOf = (a: Approval) => spaces.find((sp) => sp.id === a.spaceId);

  // Fanned out, the older requests in a column above the front one, with any answered from it leaving
  // in their place; folding back, the column leaving.
  const minis: { approval: Approval; leaving: boolean; chosen?: PermissionDecision }[] = fanned
    ? older.map((a) => ({ approval: a, leaving: false }))
    : folding.map((a) => ({ approval: a, leaving: true }));
  if (fanned) for (const l of leaving) if (!l.front) minis.splice(Math.min(l.index, minis.length), 0, { approval: l.approval, leaving: true, chosen: l.chosen });
  const peeks = fanned || folding.length > 0 ? 0 : Math.min(2, older.length);
  const peekMove = folded ? "fold" : move;

  const style: CSSProperties = spot ? { left: spot.left, bottom: spot.bottom, width: spot.width } : { visibility: "hidden", width: WIDTH };
  return createPortal(
    /* data-no-agent for the reason PermissionCard carries it: an agent able to press these buttons
       could approve the very request it is blocked on. */
    <section ref={layer} className="ap" aria-label="Waiting on you" data-no-agent="approval popups" style={style}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); }}
      onKeyDown={(e) => {
        // Escape lets go of the stack and answers nothing — the Needs you rule (`AnswerHere`).
        if (e.key !== "Escape") return;
        e.preventDefault(); e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur();
        setHovered(false);
      }}>
      <div className={minis.length > 0 ? "ap-a fanned" : "ap-a"}>
        {minis.map((m, k) => (
          <MiniCard key={idOf(m.approval)} approval={m.approval} space={spaceOf(m.approval)} now={now} depth={minis.length - k} leaving={m.leaving} chosen={m.chosen}
            {...(m.leaving ? IDLE : { onDecide: (d: PermissionDecision) => decide(m.approval, d), onOpen: () => open(m.approval), onSettings: openSettings })} />
        ))}
        <div className="ap-front">
          {front && peeks > 0 && <div key={`b1-${idOf(front)}`} className="ap-card behind b1" data-move={peekMove} aria-hidden="true" />}
          {front && peeks > 1 && <div key={`b2-${idOf(front)}`} className="ap-card behind b2" data-move={peekMove} aria-hidden="true" />}
          {/* One list, so the front card that leaves stays the element it was, and the leaving one is
              drawn over the card coming forward. */}
          {[...leaving.filter((l) => l.front).map((l) => (
            <FrontCard key={idOf(l.approval)} approval={l.approval} space={spaceOf(l.approval)} now={now} count={fanned ? 1 : l.count} move={move} leaving chosen={l.chosen}
              {...IDLE} />
          )), ...(front ? [
            <FrontCard key={idOf(front)} approval={front} space={spaceOf(front)} now={now} count={fanned ? 1 : live.length} move={move} cover={peeks > 0}
              onDecide={(d, scope) => decide(front, d, scope)} onOpen={() => open(front)} onSettings={openSettings} />,
          ] : [])]}
        </div>
      </div>
    </section>,
    document.body,
  );
}

type SpaceLook = { name: string; color: string; icon: string } | undefined;

/** The asker's mark: Claude and Codex in their engine colours, anyone else by their own mark. */
function Mark({ asker }: { asker: Asker }) {
  if (asker.kind === "agent" && asker.agent === "claude") return <span className="mark claude"><Icon name="claudeStroke" size={16} /></span>;
  if (asker.kind === "agent" && asker.agent === "codex") return <span className="mark codex"><Icon name="chatGpt" size={16} /></span>;
  return <span className="mark"><Icon name={askerIcon(asker)} size={16} colored /></span>;
}

function Head({ approval, space, now, count = 1 }: { approval: Approval; space: SpaceLook; now: number; count?: number }) {
  return (
    <div className="ap-head">
      <Mark asker={approval.asker} /><span className="who">{askerLine(approval.asker)}</span>
      {space && <>
        <span className="sep">·</span>
        {/* off-ladder: the space's glyph is sized by its 14px tile, as the mockup's cube is. */}
        <SpaceTile icon={space.icon} color={space.color} size={14} glyph={9} />{space.name}
      </>}
      {count > 1 ? <span className="ap-count">{count} waiting</span> : <span className="when">{relTime(approval.since, now)}</span>}
    </div>
  );
}

const SCOPE_LABELS: Record<AlwaysScope, string> = { command: "This command", prefix: "", tool: "Any command" };

/** A pointer click on a card in its first `ARM_MS` does nothing. A key, or a click from one (`detail`
 *  0), names the request it answers and is never held. */
function useArmed(): (e: MouseEvent) => boolean {
  const [since] = useState(() => performance.now());
  return (e) => e.detail === 0 || performance.now() - since >= ARM_MS;
}

/** Focus on a card on its way out would land on <body>, which nobody chose: it lets go instead. */
function useLetGo(card: RefObject<HTMLDivElement | null>, leaving: boolean) {
  useLayoutEffect(() => {
    if (leaving && card.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }, [card, leaving]);
}

/**
 * The front request in full. Its keys are the transcript card's: ↵ Allow, ⇧↵ Allow always, ⌘⌫ Deny,
 * once focus is on it — the popup never takes a key from a prompter being typed in.
 *
 * Allow always on a shell command opens a scope line in place, the narrowest chosen: this command,
 * every command with its prefix, or any command. Elsewhere it answers at once, as the transcript's
 * card does.
 *
 * Arrives as `move` says, and grows and shrinks to its content. Leaving, it holds the button it was
 * answered with, takes no pointer, key or focus, and is read by nothing.
 */
function FrontCard({ approval, space, now, count, move, cover = false, leaving = false, chosen, onDecide, onOpen, onSettings }: {
  approval: Approval; space: SpaceLook; now: number; count: number; move: Move;
  /** Peeks stand behind it: arriving, it rises opaque over the card tucking back (`rl-ap-cover`). */
  cover?: boolean;
  leaving?: boolean; chosen?: PermissionDecision;
  onDecide: (d: PermissionDecision, scope?: AlwaysScope) => void; onOpen: () => void; onSettings: () => void;
}) {
  const permission = approval.kind === "permission";
  // Fixed as it comes forward. Read live, the fan taking the peeks away would rename the card's
  // animation mid-stack, and a renamed animation plays again from its start: the card would drop and
  // fade in under the pointer that fanned it, and a press as it arrived would land beside its button.
  const [covers] = useState(cover);
  const [scope, setScope] = useState<AlwaysScope | null>(null);
  const armed = useArmed();
  const card = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLetGo(card, leaving);
  // Its height, set from its content's so that a scope line opening or a longer request coming
  // forward changes it on a transition rather than in one frame.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !card.current || typeof ResizeObserver === "undefined") return;
    const cs = getComputedStyle(card.current);
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight + pad));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const press = (act: () => void) => (e: MouseEvent) => { if (armed(e)) act(); };
  const always = () => { if (approval.scopeCommand) setScope("command"); else onDecide("allow_always"); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!permission) return;
    if (e.key === "Enter" && e.shiftKey && approval.alwaysLabel) { e.preventDefault(); if (scope) onDecide("allow_always", scope); else always(); }
    else if (e.key === "Backspace" && e.metaKey) { e.preventDefault(); onDecide("deny"); }
  };
  const picked = (d: PermissionDecision) => (chosen === d ? "" : undefined);
  const prefix = approval.scopeCommand ? commandPrefix(approval.scopeCommand) : null;
  return (
    <div ref={card} className="ap-card" role="group" aria-label={`${askerLine(approval.asker)}: ${approval.what}`} onKeyDown={onKeyDown}
      data-move={move} data-cover={covers ? "" : undefined} data-leaving={leaving ? "" : undefined} data-chosen={chosen ? "" : undefined} inert={leaving} aria-hidden={leaving || undefined}
      style={height === null ? undefined : { height }}>
      <div ref={body}>
        <Head approval={approval} space={space} now={now} count={count} />
        <div className="ap-what">{approval.what}</div>
        {approval.detail && <div className="ap-well" data-selectable="">{approval.detail}</div>}
        {approval.kind === "permission" && approval.permission.writeRoot && <div className="ap-writes">{writeAccessLine(approval.permission.writeRoot)}</div>}
        {scope && (
          <div className="ap-scope">
            {/* "in this session", where the mockup says the space: Claude keeps these rules for the
                session, and the line says what the answer really grants. */}
            <div className="lbl">Allow always in this session</div>
            <div className="ap-seg" role="radiogroup" aria-label="Allow always for" data-prefix={prefix ? "" : undefined}>
              {(["command", "prefix", "tool"] as const).filter((s) => s !== "prefix" || prefix).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={scope === s} className={scope === s ? "on" : undefined} onClick={press(() => setScope(s))}
                  data-scope={s} data-tip={s === "prefix" ? "clipped" : undefined}>
                  {s === "prefix" ? <code data-tip-text>{prefix}:*</code> : SCOPE_LABELS[s]}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="ap-btns">
          {permission && scope ? (
            <>
              <button type="button" className="ap-btn md ghost" onClick={press(() => setScope(null))}>Cancel</button>
              <button type="button" className="ap-btn md primary" data-chosen={picked("allow_always")} onClick={press(() => onDecide("allow_always", scope))}>{approval.alwaysLabel}</button>
            </>
          ) : permission ? (
            <>
              <button type="button" className="ap-btn md ghost" data-chosen={picked("deny")} onClick={press(() => onDecide("deny"))}>Deny</button>
              {approval.alwaysLabel && <button type="button" className="ap-btn md secondary" data-chosen={picked("allow_always")} onClick={press(always)}>{approval.alwaysLabel}</button>}
              <button type="button" className="ap-btn md primary" data-chosen={picked("allow")} onClick={press(() => onDecide("allow"))}>Allow</button>
            </>
          ) : approval.kind === "grant" ? (
            <>
              <button type="button" className="ap-btn md ghost" data-chosen={picked("deny")} onClick={press(() => onDecide("deny"))}>Not now</button>
              <button type="button" className="ap-btn md secondary" onClick={press(onSettings)}>Open Settings</button>
              <button type="button" className="ap-btn md primary" data-chosen={picked("allow")} onClick={press(() => onDecide("allow"))}>Try again</button>
            </>
          ) : <button type="button" className="ap-btn md primary" onClick={press(onOpen)}>Open</button>}
        </div>
      </div>
    </div>
  );
}

/** An older request, fanned out above the front one and folded to a line with its own buttons.
 *  `depth` counts back from the front, so the nearest comes out first. */
function MiniCard({ approval: a, space, now, depth, leaving, chosen, onDecide, onOpen, onSettings }: {
  approval: Approval; space: SpaceLook; now: number; depth: number; leaving: boolean; chosen?: PermissionDecision;
  onDecide: (d: PermissionDecision) => void; onOpen: () => void; onSettings: () => void;
}) {
  const armed = useArmed();
  const card = useRef<HTMLDivElement>(null);
  useLetGo(card, leaving);
  const press = (act: () => void) => (e: MouseEvent) => { if (armed(e)) act(); };
  const picked = (d: PermissionDecision) => (chosen === d ? "" : undefined);
  return (
    <div ref={card} className="ap-card mini" role="group" aria-label={`${askerLine(a.asker)}: ${a.what}`} style={{ "--depth": depth } as CSSProperties}
      data-leaving={leaving ? "" : undefined} data-chosen={chosen ? "" : undefined} inert={leaving} aria-hidden={leaving || undefined}>
      <Head approval={a} space={space} now={now} />
      <div className="ap-what">
        <span>{a.what}</span>
        {a.kind === "permission" ? (
          <>
            <button type="button" className="ap-btn sm ghost" data-chosen={picked("deny")} onClick={press(() => onDecide("deny"))}>Deny</button>
            <button type="button" className="ap-btn sm primary" data-chosen={picked("allow")} onClick={press(() => onDecide("allow"))}>Allow</button>
          </>
        ) : a.kind === "grant"
          ? <button type="button" className="ap-btn sm secondary" onClick={press(onSettings)}>Open Settings</button>
          : <button type="button" className="ap-btn sm secondary" onClick={press(onOpen)}>Open</button>}
      </div>
    </div>
  );
}
