import { Icon } from "@realm/ui";
import { AGENT_META, type AgentKind, type Space } from "@realm/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { DOCKS_SWAPPED, LIFT_MOVED, type Rect } from "../../state/no-overlay";
import { useApp, useBrowserRects } from "../../state/store";
import { useDissolve } from "../ScrollFades";
import { SpaceTile } from "../SpaceIcon";
import { Spinner } from "../Spinner";
import { nextRunningTick, runningFor, runningRows, spaceUsualAgent, type RunningRow } from "../sidebar/model";
import { listedSessionsOf, useSidebarState, useSpaceTint } from "../sidebar/use-sidebar-model";
import {
  clampTraySize, DEFAULT_TRAY_PREFS, gripSense, moveSpace, parseTrayPrefs, placeAtPoint, placeByKey, rememberOrder,
  shownPlace, slideClear, TRAY_SIZE, traySpaces, type TrayPlace, type TrayPrefs,
} from "./tray-model";

/** Off the window's edges and a prompter's top, as the toasts stand. */
const MARGIN = 16;
/** Docked, the tray's inset from the sidebar column's sides and foot. */
const DOCK_INSET = 8;
/** How far a press travels before it is a drag rather than a click. */
const DRAG_SLOP = 4;
/** What the tray stands above at the foot of the window, as the toasts do: a prompter's dock (its send
 *  button is in that corner), or any other dock of answers that says so. The tray says so itself, so the
 *  toasts and the approval cards stand above it, and it leaves itself out here. */
const LIFTS = ".composer-dock, [data-lifts-toasts]:not(.running-tray)";
/** The arrow keys' step on the resize grip, and Shift's. */
const STEP = 24;
const BIG_STEP = 64;

const PLACE_WORDS: Record<TrayPlace, string> = {
  br: "the bottom right corner", bl: "the bottom left corner", tr: "the top right corner", tl: "the top left corner", dock: "the foot of the sidebar",
};
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Running: what is at work right now in the profile's other spaces, as a tray floating over the
 * window. The space on screen is left out: the sidebar already shows its sessions working. One line in
 * the bottom-right corner by default ("Running 3 sessions · 2 spaces · longest 4m"); open, a list
 * grouped by space, at most two sessions a space. It snaps to the window's four corners and to the
 * foot of the sidebar, is resized from its inner corner, and its spaces fold and reorder.
 * All of that is remembered (`ui.runningTray`, tray-model.ts). Drawn only while something works.
 *
 * Needs you lists what waits on an answer; this is where a session at work in a space you are not
 * looking at is found without going there.
 */
export function RunningTray() {
  const state = useSidebarState();
  const turnSince = useApp((s) => s.sessionTurnSince);
  const rows = useMemo(() => runningRows(state, turnSince).filter((r) => r.spaceId !== state.activeSpaceId), [state, turnSince]);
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
  // A setting that could not be read is not written over: the tray works on defaults this time round.
  const readable = useRef(false);
  useEffect(() => {
    let live = true;
    const take = (p: TrayPrefs, read: boolean) => { if (live) { latest.current = p; readable.current = read; setPrefs(p); } };
    load().then((raw) => take(parseTrayPrefs(raw), true), () => take({ ...DEFAULT_TRAY_PREFS }, false));
    return () => { live = false; };
  }, [load]);
  const update = useCallback((patch: Partial<TrayPrefs>) => {
    const next = { ...(latest.current ?? DEFAULT_TRAY_PREFS), ...patch };
    latest.current = next;
    setPrefs(next);
    if (readable.current) run(() => save(next));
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
  // Only the clocks it shows: a row whose turn began unheard has none.
  const sinces = rows.flatMap((r) => (r.since === null ? [] : [r.since])).join(",");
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

/** Where the tray stands, and, when it is too tall to stand clear of a prompter, the room it has.
 *  `covered`: no spot at that corner is clear of the browser views, which would paint over it. */
type Edges = { left?: number; right?: number; top?: number; bottom?: number; width?: number; room?: number; covered?: boolean };
type Box = { x: number; y: number; width: number; height: number };
const boxOf = (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const sidebarBox = (): Box | null => {
  const el = document.getElementById("app-sidebar");
  if (!el || el.hasAttribute("data-collapsed")) return null;
  const b = boxOf(el);
  return b.width > 0 ? b : null;
};

/** Which prompters the tray keeps clear of: every one, only those in the page that is up (the page covers
 *  the rest), or none (the drop targets, which are drawn the size of the folded tray). A chat a pane
 *  keeps behind the one showing is laid out where that one is but not drawn, so its prompter is not one. */
type Lift = "all" | "page" | "none";
const docksFor = (lift: Lift): Box[] => lift === "none" ? [] : [...document.querySelectorAll(LIFTS)]
  .filter((d) => (lift === "all" || d.closest(".page-overlay")) && !d.closest(".pane-slot[hidden]"))
  .map(boxOf).filter((b) => b.width > 0 && b.height > 0);

/**
 * Where a box of `size` stands at `place`, as the edges it is held by: a bottom place by its foot, so
 * the list grows upward and the head keeps its corner; a top one by its head. The left corners clear
 * the rail and the top ones the window's strip. A browser view across its band moves it along its edge
 * to the clear stretch nearest the corner. At the foot, a prompter under the box lifts it to stand
 * above the prompter, so the send button in that corner is never covered; at the top, a prompter below
 * holds the box's height above it.
 */
function edgesAt(place: TrayPlace, size: { width: number; height: number }, lift: Lift, views: readonly Rect[]): Edges {
  const win = { width: window.innerWidth, height: window.innerHeight };
  if (place === "dock") {
    const sb = sidebarBox();
    if (sb) return { left: sb.x + DOCK_INSET, bottom: win.height - (sb.y + sb.height) + DOCK_INSET, width: sb.width - 2 * DOCK_INSET };
    place = "bl";
  }
  const rail = document.querySelector(".app-rail")?.getBoundingClientRect();
  const left = (rail && rail.width > 0 ? rail.right : 0) + MARGIN;
  // The top corners stand below the panes' title bars, which drag the window and hold their buttons.
  const main = document.querySelector(".main")?.getBoundingClientRect();
  const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--frame-top")) || 0;
  const top = (main ? main.top : 0) + bar + MARGIN;
  const side = place[1] === "r" ? { right: MARGIN } : { left };
  const at = (x: number) => place[1] === "r" ? { right: win.width - x - size.width } : { left: x };
  const slid = (y: number) => slideClear(place[1] === "r" ? "r" : "l", left, win.width - MARGIN, size.width, { top: y, bottom: y + size.height }, views, MARGIN);
  const x = place[1] === "r" ? win.width - MARGIN - size.width : left;
  const docks = docksFor(lift);
  if (place[0] === "t") {
    const sx = slid(top);
    const bx = sx ?? x;
    const floor = Math.min(win.height - MARGIN, ...docks.filter((d) => d.y > top && d.x < bx + size.width && bx < d.x + d.width).map((d) => d.y - MARGIN));
    const room = floor - top < size.height ? Math.max(0, floor - top) : undefined;
    return sx === null ? { ...side, top, room, covered: true } : { ...at(sx), top, room };
  }
  const bottoms = [MARGIN, ...docks.map((d) => win.height - d.y + MARGIN)].sort((a, b) => a - b);
  const clear = (b: number, height: number, bx = x) =>
    !docks.some((d) => overlaps({ x: bx, y: win.height - b - height, width: size.width, height }, d));
  for (const b of bottoms) {
    const y = win.height - b - size.height;
    if (y < top) continue;
    const sx = slid(y);
    if (sx !== null && clear(b, size.height, sx)) return { ...at(sx), bottom: b };
  }
  // Too tall to stand clear of a prompter: it keeps the lowest foot with room for its head and a few
  // rows (under a centred prompter, in its own corner), else the roomiest, and its list scrolls in
  // that room, so the send button is never under it.
  const rooms = bottoms.flatMap((b) => {
    const foot = win.height - b;
    const inX = docks.filter((d) => d.x < x + size.width && x < d.x + d.width);
    if (inX.some((d) => d.y < foot && d.y + d.height > foot)) return [];
    const ceiling = Math.max(top, ...inX.filter((d) => d.y + d.height <= foot).map((d) => d.y + d.height + MARGIN));
    return [{ bottom: b, room: foot - ceiling }];
  });
  const roomy = rooms.find((r) => r.room >= TRAY_SIZE.minHeight) ?? rooms.sort((p, q) => q.room - p.room)[0];
  const foot = roomy ? { bottom: roomy.bottom, room: roomy.room } : { bottom: MARGIN };
  const height = Math.min(size.height, foot.room ?? size.height);
  const box = { x, y: win.height - foot.bottom - height, width: size.width, height };
  return { ...side, ...foot, covered: views.some((v) => v.width > 0 && v.height > 0 && overlaps(box, v)) };
}

function applyEdges(el: HTMLElement, e: Edges) {
  for (const k of ["left", "right", "top", "bottom"] as const) el.style[k] = e[k] === undefined ? "" : `${e[k]}px`;
  // Never past the window's far edge: a wide tray at a left corner of a narrow window stops short of it.
  el.style.maxWidth = e.left === undefined ? "" : `${window.innerWidth - e.left - MARGIN}px`;
  if (e.width === undefined) el.style.removeProperty("--tray-dock-w");
  else el.style.setProperty("--tray-dock-w", `${e.width}px`);
  if (e.room === undefined) el.style.removeProperty("--tray-room");
  else el.style.setProperty("--tray-room", `${e.room}px`);
}

/** Docked, the tray lies over the foot of the sidebar's list, so the list gets that much more room to
 *  scroll its last rows clear of it. */
function padSidebar(height: number | null) {
  const sb = document.getElementById("app-sidebar");
  if (!sb) return;
  sb.toggleAttribute("data-tray-docked", height !== null);
  if (height === null) sb.style.removeProperty("--tray-dock-h");
  else sb.style.setProperty("--tray-dock-h", `${height}px`);
}

/** Glide from where the box was to where it is now, by translate alone (FLIP), from the corner it is held
 *  by: its foot at the window's foot or in the dock, its right edge on the right. It lands at its new
 *  size and slides in; a scale across a change of width (a pill docking) would squash its words for the
 *  whole glide. Under Reduce motion the stylesheet takes every transition off, so it lands at once. */
function glideFrom(el: HTMLElement, from: DOMRect, place: TrayPlace) {
  // Measured where it lands: whatever transform the drag left on it comes off first, without a transition.
  el.style.transition = "none";
  el.style.transform = "";
  const to = el.getBoundingClientRect();
  const dx = place[1] === "r" ? from.right - to.right : from.left - to.left;
  const dy = place[0] === "t" ? from.top - to.top : from.bottom - to.bottom;
  if (!to.width || !to.height || (dx === 0 && dy === 0)) {
    el.style.transition = "";
    return;
  }
  el.style.transform = `translate(${dx}px, ${dy}px)`;
  void el.offsetWidth;
  el.style.transition = "";
  el.style.transform = "";
}

function Tray({ rows, prefs, update, spaces }: {
  rows: RunningRow[]; prefs: TrayPrefs; update: (patch: Partial<TrayPrefs>) => void; spaces: readonly Space[];
}) {
  const sidebarOpen = useApp((s) => !s.sidebarCollapsed);
  const pageOverlay = useApp((s) => s.pageOverlay != null);
  const views = useBrowserRects();
  const setReserve = useApp((s) => s.setToastReserve);
  // The corner the person chose, when browser views leave no clear spot there (`shownPlace`).
  const [covered, setCovered] = useState(false);
  const want = shownPlace(prefs.place, sidebarOpen);
  const place = shownPlace(prefs.place, sidebarOpen, covered);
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
  const size = clampTraySize(prefs.width ?? TRAY_SIZE.defaultWidth, prefs.height ?? TRAY_SIZE.defaultHeight, winHeight);

  /* Placement is written to the element rather than rendered: it is measured off the window (the rail,
     the sidebar, a prompter under it) and off the tray's own size, which only layout knows. A move made
     with the pointer glides from where it was let go (`glide`); one made from the keyboard is a cut, as
     every keyboard action is. */
  const glide = useRef<DOMRect | null>(null);
  /** Its sizes, closed and open, the last time it stood in a corner, to ask whether that corner is clear
   *  again while it stands in for it at the dock, at the dock's width. */
  const cornerSize = useRef<{ open?: { width: number; height: number }; closed?: { width: number; height: number } }>({});
  const lift: Lift = pageOverlay ? "page" : "all";
  const layout = useCallback(() => {
    const el = tray.current;
    if (!el) return;
    // A drag's transform comes off before anything is measured; the glide puts the motion back.
    if (glide.current) { el.style.transition = "none"; el.style.transform = ""; }
    // Taking the room off can reset the list's scroll; it is kept.
    const scrolled = list.current?.scrollTop ?? 0;
    el.style.removeProperty("--tray-room");
    const box = { width: el.offsetWidth, height: el.offsetHeight };
    const state = open ? "open" : "closed";
    if (place !== "dock") cornerSize.current[state] = box;
    const stand = want !== "dock" && !!edgesAt(want, cornerSize.current[state] ?? box, lift, views).covered;
    // Drawn again in its stand-in (or back in its corner), and laid out from there.
    if (stand !== covered) { setCovered(stand); return; }
    // Its stand-in ignores the views: the dock is never under one, and at the foot with no sidebar the
    // view under it gives up the strip it stands in, for as long as the tray is there.
    const edges = edgesAt(place, box, lift, stand ? [] : views);
    applyEdges(el, edges);
    if (list.current && list.current.scrollTop !== scrolled) list.current.scrollTop = scrolled;
    if (stand && place !== "dock") {
      const r = el.getBoundingClientRect();
      setReserve({ x: r.x - MARGIN, y: r.y - MARGIN, width: r.width + 2 * MARGIN, height: window.innerHeight - r.y + MARGIN }, "running-tray");
    } else setReserve(null, "running-tray");
    padSidebar(place === "dock" ? el.offsetHeight + DOCK_INSET : null);
    const from = glide.current;
    glide.current = null;
    if (from) glideFrom(el, from, place);
    // The approvals and toasts stand above it; a move to another corner resizes nothing they observe.
    document.dispatchEvent(new Event(LIFT_MOVED));
  }, [place, want, covered, lift, open, views, setReserve]);
  useLayoutEffect(layout, [layout, rows.length]);
  useEffect(() => () => { padSidebar(null); setReserve(null, "running-tray"); }, [setReserve]);
  useEffect(() => {
    const el = tray.current;
    if (!el) return;
    const onResize = () => { setWinHeight(window.innerHeight); layout(); };
    window.addEventListener("resize", onResize);
    // A prompter that slides into place moves without a resize; where it comes to rest is what counts.
    const onSettle = (e: TransitionEvent) => {
      if (e.target instanceof Element && e.target.matches(LIFTS)) layout();
      // Its own glide landing: what stands above it is placed again from where it came to rest.
      else if (e.target === el && e.propertyName === "transform") document.dispatchEvent(new Event(LIFT_MOVED));
    };
    document.addEventListener("transitionend", onSettle);
    document.addEventListener(DOCKS_SWAPPED, layout);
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
    return () => { window.removeEventListener("resize", onResize); document.removeEventListener("transitionend", onSettle); document.removeEventListener(DOCKS_SWAPPED, layout); ro?.disconnect(); mo.disconnect(); cancelAnimationFrame(frame); };
  }, [layout]);

  const moveTo = useCallback((next: TrayPlace, from: DOMRect | null) => {
    glide.current = from;
    // Let go where it already stands, or on the corner it stands in for, it settles back without a save,
    // so a dock it stands in for while the sidebar is folded is still there when the sidebar comes back.
    if (next === place || next === prefs.place) { layout(); return; }
    update({ place: next });
    setSaid(next === "dock" ? "Docked at the foot of the sidebar" : `Moved to ${PLACE_WORDS[next]}`);
  }, [layout, place, prefs.place, update]);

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
    const end = (ev: PointerEvent) => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", end);
      head.removeEventListener("pointercancel", end);
      if (!dragged.current) return;
      el.removeAttribute("data-dragging");
      setHeld(null);
      // A drag the system takes away (a gesture, the window losing the pointer) goes back where it was.
      if (ev.type === "pointercancel") {
        dragged.current = false;
        el.style.transform = "";
        el.style.transition = "";
        return;
      }
      moveTo(target ?? place, el.getBoundingClientRect());
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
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
  // Only the axes that changed are kept, so a size held to a short window is not saved as the person's.
  const saveSize = (next: { width: number; height: number }, was: { width: number; height: number }) => {
    const patch: Partial<TrayPrefs> = {};
    if (next.width !== was.width) patch.width = next.width;
    if (next.height !== was.height) patch.height = next.height;
    if (Object.keys(patch).length) update(patch);
  };
  const onGripDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget;
    const from = size;
    const x0 = e.clientX, y0 = e.clientY;
    let last = from;
    grip.setPointerCapture(e.pointerId);
    grip.toggleAttribute("data-dragging", true);
    // Written to the element while the grip is held, not rendered: a render a frame would redraw every
    // row to move one corner. The size is rendered once, from the prefs, when it is let go.
    const move = (ev: PointerEvent) => {
      last = resizeBy(sense.x * (ev.clientX - x0), sense.y * (ev.clientY - y0), from);
      tray.current?.style.setProperty("--tray-w", `${last.width}px`);
      tray.current?.style.setProperty("--tray-h", `${last.height}px`);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      grip.removeAttribute("data-dragging");
      saveSize(last, from);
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
    saveSize(resizeBy(sense.x * d[0], sense.y * d[1], size), size);
  };

  // The spaces in the person's order; while one is dragged, the order it would land in.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const grouped = useMemo(() => traySpaces(rows, dragOrder ?? prefs.order), [rows, dragOrder, prefs.order]);
  const shownIds = grouped.map((g) => g.spaceId);
  const spaceOf = (id: string) => spaces.find((sp) => sp.id === id);
  const usual = useUsualAgents(rows);
  // The longest of the clocks it knows; with none known, the head says no longest at all.
  const known = rows.flatMap((r) => (r.since === null ? [] : [now - r.since]));
  const longest = known.length > 0 ? Math.max(...known) : null;
  const title = `Running ${plural(rows.length, "session")}`;
  const spacesWord = plural(shownIds.length, "space");

  // The head's name in minutes, so it does not change under a screen reader every second.
  const spoken = [title, spacesWord, longest === null ? "" : `longest ${longest < 60_000 ? "under a minute" : runningFor(longest)}`]
    .filter(Boolean).join(", ");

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
    // Heard on the window, not the grip: the space's last session can end mid-drag and take the grip with
    // it, and the drag must still end.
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
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      lifting.current = null;
      if (!moved) return;
      sec.style.transition = "";
      sec.style.transform = "";
      sec.removeAttribute("data-lifting");
      setDragOrder(null);
      update({ order: rememberOrder(order, prefs.order) });
      announceAt(order, id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const toggleFold = (id: string) =>
    update({ folded: prefs.folded.includes(id) ? prefs.folded.filter((f) => f !== id) : [...prefs.folded, id] });

  const listId = "running-tray-list";
  const chevron = open === atFoot ? "chevronDown" : "chevronUp";
  return (
    <>
      <section ref={tray} className="running-tray" aria-label="Running sessions" data-place={place} data-lifts-toasts
        data-open={open || undefined} data-at-foot={atFoot || undefined}
        onKeyDown={(e) => {
          // Escape folds an open tray back to its pill and leaves the keyboard on the head.
          if (e.key !== "Escape" || !open) return;
          e.stopPropagation();
          setOpen(false);
          tray.current?.querySelector<HTMLElement>(".running-tray-head")?.focus();
        }}
        style={{ "--tray-w": `${size.width}px`, "--tray-h": `${size.height}px` } as CSSProperties}>
        <button type="button" className="running-tray-head" aria-expanded={open} aria-controls={listId}
          aria-label={spoken} aria-describedby="running-tray-hint"
          title={open ? "Hide the list. Drag, or use the arrow keys, to move it." : "Show running sessions. Drag, or use the arrow keys, to move it."}
          onPointerDown={onHeadDown} onKeyDown={onHeadKey}
          onClick={() => { if (dragged.current) { dragged.current = false; return; } setOpen(!open); }}>
          <Spinner size={12} />
          <strong>{title}</strong>
          {/* Docked in the narrow column, the head keeps the clock alone. */}
          <span className="running-tray-meta">
            {longest === null ? <span className="running-tray-meta-words">{spacesWord}</span>
              : <><span className="running-tray-meta-words">{spacesWord} · longest </span>{runningFor(longest)}</>}
          </span>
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
            aria-valuemax={Math.round(winHeight * TRAY_SIZE.maxShare)}
            aria-valuetext={docked ? `${size.height} pixels tall` : `${size.width} by ${size.height} pixels`} title="Drag to resize"
            onPointerDown={onGripDown} onKeyDown={onGripKey} />
        )}
        {/* Said once per move, never per tick: the clocks are left out of every live region. */}
        <p className="sr-only" aria-live="polite">{said}</p>
      </section>
      {held && <TrayTargets held={held} sidebarOpen={sidebarOpen} views={views} />}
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
function TrayTargets({ held, sidebarOpen, views }: { held: TrayPlace; sidebarOpen: boolean; views: readonly Rect[] }) {
  const places: TrayPlace[] = sidebarOpen ? ["br", "bl", "tr", "tl", "dock"] : ["br", "bl", "tr", "tl"];
  return createPortal(
    <div className="running-tray-targets" aria-hidden="true">
      {places.map((p) => {
        const e = edgesAt(p, { width: 120, height: 44 }, "none", views);
        return <i key={p} className="running-tray-target" data-on={p === held || undefined}
          style={{ left: e.left, right: e.right, top: e.top, bottom: e.bottom, width: e.width }} />;
      })}
    </div>,
    document.body,
  );
}

function TraySection({ space, spaceId, rows, shown, more, folded, usual, now, sectionRef, onFold, onGripKey, onGripDown }: {
  space: Space | undefined; spaceId: string; rows: RunningRow[]; shown: RunningRow[]; more: number; folded: boolean;
  usual: AgentKind | null; now: number; sectionRef: (el: HTMLDivElement | null) => void; onFold: () => void;
  onGripKey: (e: KeyboardEvent<HTMLButtonElement>) => void; onGripDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const selectSpace = useApp((s) => s.selectSpace);
  const run = useApp((s) => s.run);
  const tint = useSpaceTint(space?.color);
  const name = space?.name ?? "Space";
  const bodyId = `running-tray-space-${spaceId}`;
  const openSpace = () => run(() => selectSpace(spaceId));
  return (
    // A group, not a region: one landmark per space would crowd the page's landmark list.
    <div ref={sectionRef} role="group" className="running-tray-space" aria-label={name} data-folded={folded || undefined}>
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
        {/* Folded, the count is all that is left of the space; open, its rows and "+N more" say it, and a
            number in the clocks' column read as one more clock. */}
        {folded && <span className="running-tray-space-count"><span aria-hidden="true">{rows.length}</span><span className="sr-only">{plural(rows.length, "session")}</span></span>}
      </div>
      <ul id={bodyId} className="running-tray-rows" hidden={folded}>
        {!folded && shown.map((r) => <TrayRow key={r.session.id} row={r} spaceName={name} usual={usual} now={now} />)}
        {!folded && more > 0 && (
          <li><button type="button" className="running-tray-more" onClick={openSpace}><span>+{more} more in {name}</span></button></li>
        )}
      </ul>
    </div>
  );
}

function TrayRow({ row, spaceName, usual, now }: { row: RunningRow; spaceName: string; usual: AgentKind | null; now: number }) {
  const revealSession = useApp((s) => s.revealSession);
  const interruptSession = useApp((s) => s.interruptSession);
  const run = useApp((s) => s.run);
  const kind = row.session.agentKind;
  const agent = usual && kind !== usual ? AGENT_META[kind] : null;
  // No clock for a turn whose start was not heard, rather than one guessed from elsewhere.
  const elapsed = row.since === null ? null : runningFor(now - row.since);
  const agents = row.agentsWorking > 0 ? `${plural(row.agentsWorking, "sub-agent")} working` : "";
  const why = agents ? plural(row.agentsWorking, "sub-agent") : agent?.label ?? "";
  // The space and the agent are in the name whether or not the row shows them. Minutes, not seconds:
  // a name that changes every second is read out again every second.
  const label = [`${row.title} in ${spaceName}`, agent ? `on ${agent.label}` : "", agents,
    `${row.working ? "working" : "waiting on its sub-agents"}${row.since === null ? "" : ` for ${now - row.since < 60_000 ? "under a minute" : elapsed}`}`,
  ].filter(Boolean).join(", ");
  return (
    <li className="running-tray-row" data-session={row.session.id}>
      <button type="button" className="running-tray-open" aria-label={label}
        onClick={() => run(() => revealSession(row.session.id, row.spaceId))}>
        <Spinner size={12} />
        <span className="running-tray-title" title={row.title}>{row.title}</span>
        {why && <span className="running-tray-why">{why}</span>}
        {elapsed !== null && <time className="running-tray-time" title={`Working for ${elapsed}`}>{elapsed}</time>}
      </button>
      {row.working && (
        <button type="button" className="running-tray-stop" aria-label={`Stop ${row.title}`} title="Stop this turn"
          onClick={(e) => {
            // The row goes once its turn stops; the keyboard moves on to the row beside it, or the head.
            const li = e.currentTarget.closest("li");
            const next = (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>("button")
              ?? e.currentTarget.closest(".running-tray")?.querySelector<HTMLElement>(".running-tray-head");
            next?.focus();
            run(() => interruptSession(row.session.id));
          }}>
          <Icon name="stop" size={12} />
        </button>
      )}
    </li>
  );
}
