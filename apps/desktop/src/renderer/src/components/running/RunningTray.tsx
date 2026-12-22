import { Icon } from "@realm/ui";
import { AGENT_META, type AgentKind, type Space } from "@realm/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../state/store";
import { useDissolve } from "../ScrollFades";
import { SpaceTile } from "../SpaceIcon";
import { Spinner } from "../Spinner";
import { nextRunningTick, runningFor, runningRows, spaceUsualAgent, type RunningRow } from "../sidebar/model";
import { listedSessionsOf, useSidebarState, useSpaceTint } from "../sidebar/use-sidebar-model";
import {
  clampTraySize, DEFAULT_TRAY_PREFS, gripSense, moveSpace, parseTrayPrefs, placeAtPoint, placeByKey, rememberOrder,
  shownPlace, TRAY_SIZE, traySpaces, type TrayPlace, type TrayPrefs,
} from "./tray-model";

/** Off the window's edges and a prompter's top, as the toasts stand. */
const MARGIN = 16;
/** Docked, the tray's inset from the sidebar column's sides and foot. */
const DOCK_INSET = 8;
/** How far a press travels before it is a drag rather than a click. */
const DRAG_SLOP = 4;
/** What the tray stands above at the foot of the window, as the toasts do: a prompter's dock (its send
 *  button is in that corner), or any other dock of answers that says so. */
const LIFTS = ".composer-dock, [data-lifts-toasts]";
/** The arrow keys' step on the resize grip, and Shift's. */
const STEP = 24;
const BIG_STEP = 64;

const PLACE_WORDS: Record<TrayPlace, string> = {
  br: "the bottom right corner", bl: "the bottom left corner", tr: "the top right corner", tl: "the top left corner", dock: "the foot of the sidebar",
};
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Running: what is at work right now, in every space of the profile, as a tray floating over the
 * window. A pill in the bottom-right corner by default ("Running 3 sessions · 2 spaces · longest 4m");
 * open, a list grouped by space, at most two sessions a space. It snaps to the window's four corners
 * and to the foot of the sidebar, is resized from its inner corner, and its spaces fold and reorder.
 * All of that is remembered (`ui.runningTray`, tray-model.ts). Drawn only while something works.
 *
 * Needs you lists what waits on an answer; this is the one place every working session is seen, so a
 * session at work in a space you are not looking at is found without going there.
 */
export function RunningTray() {
  const state = useSidebarState();
  const turnSince = useApp((s) => s.sessionTurnSince);
  const rows = useMemo(() => runningRows(state, turnSince), [state, turnSince]);
  const [prefs, update] = useTrayPrefs();
  if (!prefs || rows.length === 0) return null;
  // Portalled for the reason the toasts are: placed in window coordinates, it is measured against the
  // window, never a containing block a pane makes.
  return createPortal(<Tray rows={rows} prefs={prefs} update={update} spaces={state.spaces} />, document.body);
}

/** The tray's remembered layout, read once and written on every change the person makes. Null until
 *  read, so the tray never draws in the default corner and then jumps to the remembered one. */
function useTrayPrefs(): [TrayPrefs | null, (patch: Partial<TrayPrefs>) => void] {
  const load = useApp((s) => s.loadRunningTray);
  const save = useApp((s) => s.saveRunningTray);
  const run = useApp((s) => s.run);
  const [prefs, setPrefs] = useState<TrayPrefs | null>(null);
  const latest = useRef<TrayPrefs | null>(null);
  useEffect(() => {
    let live = true;
    const take = (p: TrayPrefs) => { if (live) { latest.current = p; setPrefs(p); } };
    load().then((raw) => take(parseTrayPrefs(raw)), () => take({ ...DEFAULT_TRAY_PREFS }));
    return () => { live = false; };
  }, [load]);
  const update = useCallback((patch: Partial<TrayPrefs>) => {
    const next = { ...(latest.current ?? DEFAULT_TRAY_PREFS), ...patch };
    latest.current = next;
    setPrefs(next);
    run(() => save(next));
  }, [run, save]);
  return [prefs, update];
}

/**
 * The clock the rows read, moved only when one of their labels would change (`nextRunningTick`): each
 * second while a turn is under a minute old, then each minute. A window nobody can see draws nothing,
 * so the clock stops while the document is hidden and reads the time afresh when it is shown.
 */
function useRunningClock(rows: readonly RunningRow[]): number {
  const [now, setNow] = useState(() => Date.now());
  const sinces = rows.map((r) => r.since).join(",");
  useEffect(() => {
    if (!sinces) return;
    const starts = sinces.split(",").map(Number);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (document.hidden) return;
      const at = Date.now();
      setNow(at);
      timer = setTimeout(arm, nextRunningTick(starts, at) + 5);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", arm); };
  }, [sinces]);
  return now;
}

type Edges = { left?: number; right?: number; top?: number; bottom?: number; width?: number };
type Box = { x: number; y: number; width: number; height: number };
const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const sidebarBox = (): Box | null => {
  const el = document.getElementById("app-sidebar");
  if (!el || el.hasAttribute("data-collapsed")) return null;
  const b = boxOf(el);
  return b.width > 0 ? b : null;
};

/**
 * Where a box of `size` stands at `place`, as the edges it is held by: a bottom place by its foot, so
 * the list grows upward and the head keeps its corner; a top one by its head. The left corners clear
 * the rail and the top ones the window's strip. At the foot, a prompter under the box lifts it to
 * stand above the prompter, so the send button in that corner is never covered.
 */
function edgesAt(place: TrayPlace, size: { width: number; height: number }, lift: boolean): Edges {
  const win = { width: window.innerWidth, height: window.innerHeight };
  if (place === "dock") {
    const sb = sidebarBox();
    if (sb) return { left: sb.x + DOCK_INSET, bottom: win.height - (sb.y + sb.height) + DOCK_INSET, width: sb.width - 2 * DOCK_INSET };
    place = "bl";
  }
  const rail = document.querySelector(".app-rail")?.getBoundingClientRect();
  const left = (rail && rail.width > 0 ? rail.right : 0) + MARGIN;
  const main = document.querySelector(".main")?.getBoundingClientRect();
  const top = (main ? main.top : 0) + MARGIN;
  const side = place[1] === "r" ? { right: MARGIN } : { left };
  if (place[0] === "t") return { ...side, top };
  const x = place[1] === "r" ? win.width - MARGIN - size.width : left;
  const docks = lift ? [...document.querySelectorAll(LIFTS)].map(boxOf).filter((b) => b.width > 0 && b.height > 0) : [];
  const bottoms = [MARGIN, ...docks.map((d) => win.height - d.y + MARGIN)].sort((a, b) => a - b);
  const bottom = bottoms.find((b) => {
    const y = win.height - b - size.height;
    return y >= top && !docks.some((d) => overlaps({ x, y, width: size.width, height: size.height }, d));
  });
  return { ...side, bottom: bottom ?? MARGIN };
}

function applyEdges(el: HTMLElement, e: Edges) {
  for (const k of ["left", "right", "top", "bottom"] as const) el.style[k] = e[k] === undefined ? "" : `${e[k]}px`;
  if (e.width === undefined) el.style.removeProperty("--tray-dock-w");
  else el.style.setProperty("--tray-dock-w", `${e.width}px`);
}

/** Glide from where the box was to where it is now, by transform alone (FLIP): position and size, from
 *  its own corner. Under Reduce motion the stylesheet takes every transition off, so it lands at once. */
function glideFrom(el: HTMLElement, from: DOMRect) {
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height || (from.x === to.x && from.y === to.y && from.width === to.width && from.height === to.height)) return;
  el.style.transition = "none";
  el.style.transformOrigin = "0 0";
  el.style.transform = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  void el.offsetWidth;
  el.style.transition = "";
  el.style.transform = "";
}

function Tray({ rows, prefs, update, spaces }: {
  rows: RunningRow[]; prefs: TrayPrefs; update: (patch: Partial<TrayPrefs>) => void; spaces: readonly Space[];
}) {
  const sidebarOpen = useApp((s) => !s.sidebarCollapsed);
  const pageOverlay = useApp((s) => s.pageOverlay != null);
  const place = shownPlace(prefs.place, sidebarOpen);
  const docked = place === "dock";
  const atFoot = place !== "tr" && place !== "tl";
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState("");
  const now = useRunningClock(rows);
  const tray = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDissolve(list);

  // The size: the person's, held to the range and to this window, or the default.
  const [winHeight, setWinHeight] = useState(() => window.innerHeight);
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  const size = dragSize ?? clampTraySize(prefs.width ?? TRAY_SIZE.defaultWidth, prefs.height ?? TRAY_SIZE.defaultHeight, winHeight);

  /* Placement is written to the element rather than rendered: it is measured off the window (the rail,
     the sidebar, a prompter under it) and off the tray's own size, which only layout knows. A move made
     with the pointer glides from where it was let go (`glide`); one made from the keyboard is a cut, as
     every keyboard action is. */
  const glide = useRef<DOMRect | null>(null);
  const layout = useCallback(() => {
    const el = tray.current;
    if (!el) return;
    applyEdges(el, edgesAt(place, { width: el.offsetWidth, height: el.offsetHeight }, !pageOverlay));
    const from = glide.current;
    glide.current = null;
    if (from) glideFrom(el, from);
  }, [place, pageOverlay]);
  useLayoutEffect(layout, [layout, open, rows.length]);
  useEffect(() => {
    const el = tray.current;
    if (!el) return;
    const onResize = () => { setWinHeight(window.innerHeight); layout(); };
    window.addEventListener("resize", onResize);
    // Its own size (a row joins, the clock widens the pill), the sidebar's (the dock and the left corners
    // stand on it) and a prompter's (a line typed grows it under the tray).
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => layout());
    ro?.observe(el);
    const sb = document.getElementById("app-sidebar");
    if (sb) ro?.observe(sb);
    let docks: Element[] = [];
    const track = () => {
      const found = [...document.querySelectorAll(LIFTS)];
      if (found.length === docks.length && found.every((d, k) => d === docks[k])) return false;
      for (const d of docks) ro?.unobserve(d);
      docks = found;
      for (const d of docks) ro?.observe(d);
      return true;
    };
    track();
    // A prompter that arrives or goes — a session opened beside, a page put away. Read only what was
    // added, coalesced to a frame, since a transcript streaming nearby changes the DOM constantly.
    let frame = 0;
    const mo = new MutationObserver((changes) => {
      if (frame) return;
      const touched = docks.some((d) => !d.isConnected) || changes.some((m) => [...m.addedNodes].some((n) => n instanceof Element && (n.matches(LIFTS) || n.querySelector(LIFTS) !== null)));
      if (!touched) return;
      frame = requestAnimationFrame(() => { frame = 0; if (track()) layout(); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { window.removeEventListener("resize", onResize); ro?.disconnect(); mo.disconnect(); cancelAnimationFrame(frame); };
  }, [layout]);

  const moveTo = useCallback((next: TrayPlace, from: DOMRect | null) => {
    glide.current = from;
    if (next !== prefs.place) update({ place: next });
    else layout();
    setSaid(next === "dock" ? "Docked at the foot of the sidebar" : `Moved to ${PLACE_WORDS[next]}`);
  }, [layout, prefs.place, update]);

  // Dragging the head: the targets show while it is held, the one under the pointer filled in.
  const [held, setHeld] = useState<TrayPlace | null>(null);
  const dragged = useRef(false);
  const onHeadDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const el = tray.current;
    if (!el) return;
    const head = e.currentTarget;
    const x0 = e.clientX, y0 = e.clientY;
    let target: TrayPlace | null = null;
    dragged.current = false;
    head.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (!dragged.current && Math.hypot(dx, dy) < DRAG_SLOP) return;
      if (!dragged.current) { dragged.current = true; el.style.transition = "none"; el.toggleAttribute("data-dragging", true); }
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      const sb = sidebarBox();
      target = placeAtPoint(ev.clientX, ev.clientY, { width: window.innerWidth, height: window.innerHeight },
        sb && { left: sb.x, right: sb.x + sb.width, top: sb.y, bottom: sb.y + sb.height });
      setHeld(target);
    };
    const up = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", up);
      head.removeEventListener("pointercancel", up);
      if (!dragged.current) return;
      const from = el.getBoundingClientRect();
      el.style.transform = "";
      el.style.transition = "";
      el.removeAttribute("data-dragging");
      setHeld(null);
      moveTo(target ?? place, from);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);
  };
  const onHeadKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const next = placeByKey(place, e.key, sidebarOpen);
    if (next !== place) moveTo(next, null);
  };

  // Resizing from the inner corner: width and height, or the height alone when docked.
  const sense = gripSense(place);
  const resizeBy = (dw: number, dh: number, from: { width: number; height: number }) =>
    clampTraySize(docked ? from.width : from.width + dw, from.height + dh, window.innerHeight);
  const onGripDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget;
    const from = { width: tray.current?.offsetWidth ?? size.width, height: list.current?.offsetHeight ?? size.height };
    const x0 = e.clientX, y0 = e.clientY;
    let last = from;
    grip.setPointerCapture(e.pointerId);
    grip.toggleAttribute("data-dragging", true);
    const move = (ev: PointerEvent) => { last = resizeBy(sense.x * (ev.clientX - x0), sense.y * (ev.clientY - y0), from); setDragSize(last); };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      grip.removeAttribute("data-dragging");
      setDragSize(null);
      update(docked ? { height: last.height } : { width: last.width, height: last.height });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  };
  const onGripKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (!d) return;
    e.preventDefault();
    // The arrows move the corner the grip is on, so the sense turns a step into growth or shrinkage.
    const next = resizeBy(sense.x * d[0], sense.y * d[1], size);
    update(docked ? { height: next.height } : { width: next.width, height: next.height });
  };

  // The spaces in the person's order; while one is dragged, the order it would land in.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const grouped = useMemo(() => traySpaces(rows, dragOrder ?? prefs.order), [rows, dragOrder, prefs.order]);
  const shownIds = grouped.map((g) => g.spaceId);
  const spaceOf = (id: string) => spaces.find((sp) => sp.id === id);
  const usual = useUsualAgents(rows);
  const longest = Math.max(...rows.map((r) => now - r.since));
  const title = `Running ${plural(rows.length, "session")}`;
  const meta = `${plural(shownIds.length, "space")} · longest ${runningFor(longest)}`;
  // The head's name in minutes, so it does not change under a screen reader every second.
  const spoken = `${title}, ${plural(shownIds.length, "space")}, longest ${longest < 60_000 ? "under a minute" : runningFor(longest)}`;

  /* Reordering spaces: the sections that move slide from where they stood (FLIP, transform only); the
     one held follows the pointer. A move from the keyboard is a cut and keeps the keyboard on its grip. */
  const sections = useRef(new Map<string, HTMLElement>());
  const slide = useRef<Map<string, number> | null>(null);
  /** The section held, where the pointer wants its top, and how far it is shifted from its own place. */
  const lifting = useRef<{ id: string; want: number; shift: number } | null>(null);
  const refocus = useRef<string | null>(null);
  const tops = () => new Map([...sections.current].map(([id, el]) => [id, el.getBoundingClientRect().top]));
  const orderKey = shownIds.join(" ");
  useLayoutEffect(() => {
    const was = slide.current;
    slide.current = null;
    const held = lifting.current;
    for (const [id, el] of sections.current) {
      if (held?.id === id) {
        el.style.transform = "";
        held.shift = held.want - el.getBoundingClientRect().top;
        el.style.transform = `translateY(${held.shift}px)`;
        continue;
      }
      const d = was ? (was.get(id) ?? 0) - el.getBoundingClientRect().top : 0;
      if (!d) continue;
      el.style.transition = "none";
      el.style.transform = `translateY(${d}px)`;
      void el.offsetWidth;
      el.style.transition = "";
      el.style.transform = "";
    }
    if (refocus.current) {
      sections.current.get(refocus.current)?.querySelector<HTMLElement>(".running-tray-grip")?.focus();
      refocus.current = null;
    }
  }, [orderKey]);
  const announceAt = (order: readonly string[], id: string) =>
    setSaid(`${spaceOf(id)?.name ?? "Space"} moved to ${order.indexOf(id) + 1} of ${order.length}`);
  const onSpaceKey = (id: string, e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const next = moveSpace(shownIds, id, e.key === "ArrowUp" ? -1 : 1);
    if (!next) return;
    refocus.current = id;
    update({ order: rememberOrder(next, prefs.order) });
    announceAt(next, id);
  };
  const onSpaceDown = (id: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const sec = sections.current.get(id);
    if (!sec) return;
    e.preventDefault();
    const grip = e.currentTarget;
    const y0 = e.clientY;
    const top0 = sec.getBoundingClientRect().top;
    let order = shownIds;
    let moved = false;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - y0;
      if (!moved && Math.abs(dy) < DRAG_SLOP) return;
      if (!moved) { moved = true; sec.style.transition = "none"; sec.toggleAttribute("data-lifting", true); }
      const want = top0 + dy;
      const held = lifting.current ?? { id, want, shift: 0 };
      held.want = want;
      lifting.current = held;
      // Its place is past every other section whose middle its own middle has crossed.
      const mid = want + sec.offsetHeight / 2;
      const others = order.filter((o) => o !== id);
      const at = others.filter((o) => { const r = sections.current.get(o)?.getBoundingClientRect(); return r ? r.top + r.height / 2 < mid : false; }).length;
      const next = [...others.slice(0, at), id, ...others.slice(at)];
      if (next.join(" ") !== order.join(" ")) { order = next; slide.current = tops(); setDragOrder(next); }
      else {
        held.shift = want - (sec.getBoundingClientRect().top - held.shift);
        sec.style.transform = `translateY(${held.shift}px)`;
      }
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      lifting.current = null;
      if (!moved) return;
      sec.style.transition = "";
      sec.style.transform = "";
      sec.removeAttribute("data-lifting");
      setDragOrder(null);
      update({ order: rememberOrder(order, prefs.order) });
      announceAt(order, id);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  };
  const toggleFold = (id: string) =>
    update({ folded: prefs.folded.includes(id) ? prefs.folded.filter((f) => f !== id) : [...prefs.folded, id] });

  const listId = "running-tray-list";
  const chevron = open === atFoot ? "chevronDown" : "chevronUp";
  return (
    <>
      <section ref={tray} className="running-tray" aria-label="Running sessions" data-place={place}
        data-open={open || undefined} data-at-foot={atFoot || undefined}
        style={{ "--tray-w": `${size.width}px`, "--tray-h": `${size.height}px` } as CSSProperties}>
        <button type="button" className="running-tray-head" aria-expanded={open} aria-controls={listId}
          aria-label={spoken} aria-describedby="running-tray-hint"
          title={open ? "Collapse to a pill. Drag, or use the arrow keys, to move it." : "Show running sessions. Drag, or use the arrow keys, to move it."}
          onPointerDown={onHeadDown} onKeyDown={onHeadKey}
          onClick={() => { if (dragged.current) { dragged.current = false; return; } setOpen(!open); }}>
          <Spinner size={12} />
          <strong>{title}</strong>
          <span className="running-tray-meta">{meta}</span>
          <span className="running-tray-chevron"><Icon name={chevron} size={16} /></span>
        </button>
        <span id="running-tray-hint" hidden>Arrow keys move the tray to a corner or the foot of the sidebar.</span>
        <div ref={list} id={listId} className="running-tray-list" hidden={!open}>
          {open && grouped.map((g) => {
            const space = spaceOf(g.spaceId);
            return (
              <TraySection key={g.spaceId} space={space} spaceId={g.spaceId} rows={g.rows} shown={g.shown} more={g.more}
                folded={prefs.folded.includes(g.spaceId)} usual={usual.get(g.spaceId) ?? null} now={now}
                sectionRef={(el) => { if (el) sections.current.set(g.spaceId, el); else sections.current.delete(g.spaceId); }}
                onFold={() => toggleFold(g.spaceId)} onGripKey={(e) => onSpaceKey(g.spaceId, e)} onGripDown={(e) => onSpaceDown(g.spaceId, e)} />
            );
          })}
        </div>
        {open && (
          <span className="running-tray-resize" role="separator" tabIndex={0} aria-orientation="horizontal"
            aria-label="Resize the running sessions tray" aria-valuenow={size.height} aria-valuemin={TRAY_SIZE.minHeight}
            aria-valuemax={Math.round(winHeight * TRAY_SIZE.maxShare)} title="Drag to resize"
            onPointerDown={onGripDown} onKeyDown={onGripKey} />
        )}
        {/* Said once per move, never per tick: the clocks are left out of every live region. */}
        <p className="sr-only" aria-live="polite">{said}</p>
      </section>
      {held && <TrayTargets held={held} sidebarOpen={sidebarOpen} />}
    </>
  );
}

/** Each space's usual agent, so a row names its agent only when it is not the one its space runs on. */
function useUsualAgents(rows: readonly RunningRow[]): Map<string, AgentKind | null> {
  const state = useSidebarState();
  return useMemo(() => {
    const wanted = new Set(rows.map((r) => r.spaceId));
    const bySpace = new Map<string, ReturnType<typeof listedSessionsOf>>();
    for (const r of listedSessionsOf(state)) {
      if (!wanted.has(r.spaceId)) continue;
      const held = bySpace.get(r.spaceId);
      if (held) held.push(r); else bySpace.set(r.spaceId, [r]);
    }
    return new Map([...bySpace].map(([id, list]) => [id, spaceUsualAgent(list)]));
  }, [rows, state]);
}

/** The places a held tray can be let go on, drawn while it is held, the one under the pointer filled
 *  in as macOS previews a window's snap. */
function TrayTargets({ held, sidebarOpen }: { held: TrayPlace; sidebarOpen: boolean }) {
  const places: TrayPlace[] = sidebarOpen ? ["br", "bl", "tr", "tl", "dock"] : ["br", "bl", "tr", "tl"];
  return createPortal(
    <div className="running-tray-targets" aria-hidden="true">
      {places.map((p) => {
        const e = edgesAt(p, { width: 120, height: 44 }, false);
        return <i key={p} className="running-tray-target" data-on={p === held || undefined}
          style={{ left: e.left, right: e.right, top: e.top, bottom: e.bottom, width: e.width }} />;
      })}
    </div>,
    document.body,
  );
}

function TraySection({ space, spaceId, rows, shown, more, folded, usual, now, sectionRef, onFold, onGripKey, onGripDown }: {
  space: Space | undefined; spaceId: string; rows: RunningRow[]; shown: RunningRow[]; more: number; folded: boolean;
  usual: AgentKind | null; now: number; sectionRef: (el: HTMLElement | null) => void; onFold: () => void;
  onGripKey: (e: KeyboardEvent<HTMLButtonElement>) => void; onGripDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const selectSpace = useApp((s) => s.selectSpace);
  const run = useApp((s) => s.run);
  const tint = useSpaceTint(space?.color);
  const name = space?.name ?? "Space";
  const bodyId = `running-tray-space-${spaceId}`;
  const openSpace = () => run(() => selectSpace(spaceId));
  return (
    <section ref={sectionRef} className="running-tray-space" aria-label={name} data-folded={folded || undefined}>
      <div className="running-tray-space-head">
        <button type="button" className="running-tray-grip" aria-label={`Reorder ${name}`} aria-keyshortcuts="ArrowUp ArrowDown"
          title="Drag, or use the arrow keys, to reorder" onKeyDown={onGripKey} onPointerDown={onGripDown}>
          {space && <SpaceTile icon={space.icon} color={tint ?? space.color} size={16} glyph={10} className="running-tray-grip-tile" />}
          <span className="running-tray-grip-dots"><Icon name="grip" size={14} /></span>
        </button>
        <button type="button" className="running-tray-space-name" title={`Open ${name}`} onClick={openSpace}>{name}</button>
        <button type="button" className="running-tray-fold" aria-expanded={!folded} aria-controls={bodyId}
          aria-label={`${folded ? "Expand" : "Collapse"} ${name}`} onClick={onFold}>
          <Icon name="chevronDown" size={12} />
        </button>
        <span className="running-tray-space-count" aria-label={plural(rows.length, "session")}>{rows.length}</span>
      </div>
      <ul id={bodyId} className="running-tray-rows" hidden={folded}>
        {!folded && shown.map((r) => <TrayRow key={r.session.id} row={r} spaceName={name} usual={usual} now={now} />)}
        {!folded && more > 0 && (
          <li><button type="button" className="running-tray-more" onClick={openSpace}>+{more} more in {name}</button></li>
        )}
      </ul>
    </section>
  );
}

function TrayRow({ row, spaceName, usual, now }: { row: RunningRow; spaceName: string; usual: AgentKind | null; now: number }) {
  const revealSession = useApp((s) => s.revealSession);
  const interruptSession = useApp((s) => s.interruptSession);
  const run = useApp((s) => s.run);
  const kind = row.session.agentKind;
  const agent = usual && kind !== usual ? AGENT_META[kind] : null;
  const elapsed = runningFor(now - row.since);
  const agents = row.agentsWorking > 0 ? `${plural(row.agentsWorking, "sub-agent")} working` : "";
  const why = agents ? plural(row.agentsWorking, "sub-agent") : agent?.label ?? "";
  // The space and the agent are in the name whether or not the row shows them. Minutes, not seconds:
  // a name that changes every second is read out again every second.
  const label = [`${row.title} in ${spaceName}`, agent ? `on ${agent.label}` : "", agents,
    `${row.working ? "working" : "waiting on its sub-agents"} for ${now - row.since < 60_000 ? "under a minute" : elapsed}`].filter(Boolean).join(", ");
  return (
    <li className="running-tray-row" data-session={row.session.id}>
      <button type="button" className="running-tray-open" aria-label={label}
        onClick={() => run(() => revealSession(row.session.id, row.spaceId))}>
        <Spinner size={12} />
        <span className="running-tray-title" title={row.title}>{row.title}</span>
        {why && <span className="running-tray-why">{why}</span>}
        <time className="running-tray-time" title={`Working for ${elapsed}`}>{elapsed}</time>
      </button>
      {row.working && (
        <button type="button" className="running-tray-stop" aria-label={`Stop ${row.title}`} title="Stop this turn"
          onClick={() => run(() => interruptSession(row.session.id))}>
          <Icon name="stop" size={12} />
        </button>
      )}
    </li>
  );
}
