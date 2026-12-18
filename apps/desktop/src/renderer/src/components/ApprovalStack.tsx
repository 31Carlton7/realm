import { commandPrefix, type AlwaysScope, type Asker } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { placeToastStack, type Rect, type ToastPlacement } from "../state/no-overlay";
import { useRequestsOnScreen } from "../state/requests-on-screen";
import { useApp, useBrowserRects, type PermissionDecision } from "../state/store";
import { useTranscriptHold } from "../state/use-transcript-hold";
import type { PendingPermission } from "../panes/session/transcript-model";
import { sessionAsker } from "../panes/session/PendingRequest";
import { askerIcon, askerLine } from "../panes/session/QuestionCard";
import { approvalsFrom, type Approval } from "./approval-stack";
import { relTime } from "./CommandPalette";
import { needsYouOf, useSidebarState, useSpaceTint } from "./sidebar/use-sidebar-model";
import { SpaceIcon, SpacePicture, useSpacePicture } from "./SpaceIcon";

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

const NO_PENDING: Record<string, readonly PendingPermission[] | undefined> = {};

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
  const front = approvals.at(-1);

  useEffect(() => {
    // ⌥⌘↵ allows a permission and opens anything else: a grant is answered once it has been given.
    setApprovalFront(front ? { sessionId: front.session.id, spaceId: front.spaceId, requestId: front.permission.requestId, kind: front.kind === "permission" ? "permission" : "open" } : null);
  }, [front, setApprovalFront]);
  useEffect(() => () => setApprovalFront(null), [setApprovalFront]);

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const fanned = (hovered || focused) && approvals.length > 1;
  useEffect(() => { if (approvals.length === 0) { setHovered(false); setFocused(false); } }, [approvals.length]);
  const now = useMinute(approvals.length > 0);

  const layer = useRef<HTMLElement>(null);
  const [spot, setSpot] = useState<ToastPlacement | null>(null);
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el || approvals.length === 0) { setReserve(null, "approvals"); return; }
    let lifts: Element[] = [];
    const place = () => {
      const win = { width: window.innerWidth, height: window.innerHeight };
      const width = Math.min(WIDTH, win.width - 2 * MARGIN);
      const lift = lifts.filter((l) => !pageOverlay || !l.matches(".composer-dock")).map((l) => {
        const r = rectOf(l);
        const extra = l.matches(".composer-dock") ? PROMPTER_GAP - MARGIN : 0;
        return { ...r, y: r.y - extra, height: r.height + extra };
      });
      const height = el.offsetHeight;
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
    const mo = new MutationObserver((changes) => {
      const arrived = changes.some((m) => [...m.addedNodes].some((n) => n instanceof Element && (n.matches(LIFTS) || n.querySelector(LIFTS) !== null)));
      if ((arrived || lifts.some((l) => !l.isConnected)) && track()) place();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { window.removeEventListener("resize", place); ro?.disconnect(); mo.disconnect(); };
  }, [approvals.length, fanned, browserRects, pageOverlay, setReserve]);
  useEffect(() => () => setReserve(null, "approvals"), [setReserve]);

  if (!front) return null;

  const decide = (a: Approval, decision: PermissionDecision, scope?: AlwaysScope) => run(() => respondPermission(a.session.id, a.permission.requestId, decision, undefined, scope));
  const open = (a: Approval) => run(() => revealRequest(a.session.id, a.spaceId));
  const openSettings = () => openSettingsPage("computer-use");
  const spaceOf = (a: Approval) => spaces.find((sp) => sp.id === a.spaceId);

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
      {fanned ? (
        <div className="ap-a fanned">
          {approvals.slice(0, -1).map((a) => (
            <div key={a.permission.requestId} className="ap-card mini" role="group" aria-label={`${askerLine(a.asker)}: ${a.what}`}>
              <Head approval={a} space={spaceOf(a)} now={now} />
              <div className="ap-what">
                <span>{a.what}</span>
                {a.kind === "permission" ? (
                  <>
                    <button type="button" className="ap-btn sm ghost" onClick={() => decide(a, "deny")}>Deny</button>
                    <button type="button" className="ap-btn sm primary" onClick={() => decide(a, "allow")}>Allow</button>
                  </>
                ) : a.kind === "grant"
                  ? <button type="button" className="ap-btn sm secondary" onClick={openSettings}>Open Settings</button>
                  : <button type="button" className="ap-btn sm secondary" onClick={() => open(a)}>Open</button>}
              </div>
            </div>
          ))}
          <FrontCard key={front.permission.requestId} approval={front} space={spaceOf(front)} now={now} count={1} onDecide={(d, scope) => decide(front, d, scope)} onOpen={() => open(front)} onSettings={openSettings} />
        </div>
      ) : (
        <div className="ap-a">
          <FrontCard key={front.permission.requestId} approval={front} space={spaceOf(front)} now={now} count={approvals.length} onDecide={(d, scope) => decide(front, d, scope)} onOpen={() => open(front)} onSettings={openSettings} />
          {approvals.length > 1 && <div className="ap-card behind b1" aria-hidden="true" />}
          {approvals.length > 2 && <div className="ap-card behind b2" aria-hidden="true" />}
        </div>
      )}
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
        <SpaceTile space={space} />{space.name}
      </>}
      {count > 1 ? <span className="ap-count">{count} waiting</span> : <span className="when">{relTime(approval.since, now)}</span>}
    </div>
  );
}

/** The space's tile as the sidebar draws it: its picture edge to edge, or its glyph on its colour. */
function SpaceTile({ space }: { space: NonNullable<SpaceLook> }) {
  const tint = useSpaceTint(space.color);
  const picture = useSpacePicture(space.icon);
  if (picture) return <span className="space-tile" data-picture=""><SpacePicture src={picture} /></span>;
  // off-ladder: the space's glyph is sized by its 14px tile, as the mockup's cube is.
  return <span className="space-tile" style={{ backgroundColor: tint }}><SpaceIcon icon={space.icon} size={9} solid /></span>;
}

const SCOPE_LABELS: Record<AlwaysScope, string> = { command: "This command", prefix: "", tool: "Any command" };

/**
 * The front request in full. Its keys are the transcript card's: ↵ Allow, ⇧↵ Allow always, ⌘⌫ Deny,
 * once focus is on it — the popup never takes a key from a prompter being typed in.
 *
 * Allow always on a shell command opens a scope line in place, the narrowest chosen: this command,
 * every command with its prefix, or any command. Elsewhere it answers at once, as the transcript's
 * card does.
 */
function FrontCard({ approval, space, now, count, onDecide, onOpen, onSettings }: {
  approval: Approval; space: SpaceLook; now: number; count: number;
  onDecide: (d: PermissionDecision, scope?: AlwaysScope) => void; onOpen: () => void; onSettings: () => void;
}) {
  const permission = approval.kind === "permission";
  const [scope, setScope] = useState<AlwaysScope | null>(null);
  const always = () => { if (approval.scopeCommand) setScope("command"); else onDecide("allow_always"); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!permission) return;
    if (e.key === "Enter" && e.shiftKey && approval.alwaysLabel) { e.preventDefault(); if (scope) onDecide("allow_always", scope); else always(); }
    else if (e.key === "Backspace" && e.metaKey) { e.preventDefault(); onDecide("deny"); }
  };
  const prefix = approval.scopeCommand ? commandPrefix(approval.scopeCommand) : null;
  return (
    <div className="ap-card" role="group" aria-label={`${askerLine(approval.asker)}: ${approval.what}`} onKeyDown={onKeyDown}>
      <Head approval={approval} space={space} now={now} count={count} />
      <div className="ap-what">{approval.what}</div>
      {approval.detail && <div className="ap-well" data-selectable="">{approval.detail}</div>}
      {scope && (
        <div className="ap-scope">
          {/* "in this session", where the mockup says the space: Claude keeps these rules for the
              session, and the line says what the answer really grants. */}
          <div className="lbl">Allow always in this session</div>
          <div className="ap-seg" role="radiogroup" aria-label="Allow always for" data-prefix={prefix ? "" : undefined}>
            {(["command", "prefix", "tool"] as const).filter((s) => s !== "prefix" || prefix).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={scope === s} className={scope === s ? "on" : undefined} onClick={() => setScope(s)}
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
            <button type="button" className="ap-btn md ghost" onClick={() => setScope(null)}>Cancel</button>
            <button type="button" className="ap-btn md primary" onClick={() => onDecide("allow_always", scope)}>{approval.alwaysLabel}</button>
          </>
        ) : permission ? (
          <>
            <button type="button" className="ap-btn md ghost" onClick={() => onDecide("deny")}>Deny</button>
            {approval.alwaysLabel && <button type="button" className="ap-btn md secondary" onClick={always}>{approval.alwaysLabel}</button>}
            <button type="button" className="ap-btn md primary" onClick={() => onDecide("allow")}>Allow</button>
          </>
        ) : approval.kind === "grant" ? (
          <>
            <button type="button" className="ap-btn md ghost" onClick={() => onDecide("deny")}>Not now</button>
            <button type="button" className="ap-btn md secondary" onClick={onSettings}>Open Settings</button>
            <button type="button" className="ap-btn md primary" onClick={() => onDecide("allow")}>Try again</button>
          </>
        ) : <button type="button" className="ap-btn md primary" onClick={onOpen}>Open</button>}
      </div>
    </div>
  );
}
