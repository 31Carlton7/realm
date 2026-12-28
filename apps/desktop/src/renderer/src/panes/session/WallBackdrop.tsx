import { useEffect, useRef } from "react";
import { useApp } from "../../state/store";
import { readPalette, type Palette } from "./hero-backdrop";
import { loopMayRun, type Backdrop } from "./backdrop-gallery";
import { THREAD_LOOK, WallRenderer, wallLevels, wallSample, wallTones, type WallLook } from "./wall-gl";
import { pictureFor } from "./backdrop-picture";
import { TRACK, type Track } from "./chat-backdrop";

/** The reading column a pane holds: a session's transcript column or a page's content column. */
const READING = ".transcript-col, .page-content";

/** The column's track in the canvas's device px: its content box, with the transcript's own pad and
 *  feather round it fitted into the gutter the pane leaves beside it (the narrower side's), so a column
 *  as wide as the pane still leaves the wall at the pane's edges. The dither is cleared over it and
 *  comes back across the feather. None while the pane has no column. A column whose inset is on its
 *  children rather than its padding (the Library's) names it in `--reading-inset-left` and `-right`. */
export function readingTrack(pane: Element, dpr: number): Track | undefined {
  const el = [...pane.querySelectorAll(READING)].find((e) => e.checkVisibility?.() ?? true);
  const col = el?.getBoundingClientRect();
  if (!el || !col?.width) return undefined;
  const css = getComputedStyle(el);
  const inset = (side: "left" | "right") => parseFloat(css.getPropertyValue(`--reading-inset-${side}`))
    || (parseFloat(css.getPropertyValue(`border-${side}-width`)) || 0) + (parseFloat(css.getPropertyValue(`padding-${side}`)) || 0);
  const left = col.left + inset("left");
  const right = col.right - inset("right");
  const box = pane.getBoundingClientRect();
  const gutter = Math.max(0, Math.min(left - box.left, box.right - right));
  const pad = Math.min(TRACK.pad, gutter / 2);
  const feather = Math.min(TRACK.feather, gutter - pad);
  return { x0: (left - box.left - pad) * dpr, x1: (right - box.left + pad) * dpr, feather: feather * dpr };
}

/** A frame every 1/12 s is plenty for a drift on a 24 s loop (effect.js's driftWallpaper). */
const DRIFT_FPS = 12;
/** How long a pane's size holds still before its canvas goes back from the window's size to the pane's. */
export const WALL_SETTLE_MS = 300;
/** The width the picture is sampled at for its levels; the percentiles do not depend on the size. */
const LEVELS_WIDTH = 480;

/** A picture's levels by its sample's height, the only size its sample depends on, so a pane dragged
 *  wider and back works each out once. */
const levelsSeen = new Map<string, [number, number]>();
function levelsFor(key: string, img: HTMLImageElement, sampleHeight: number): [number, number] {
  const at = `${key}|${sampleHeight}`;
  let hit = levelsSeen.get(at);
  if (!hit) {
    hit = wallLevels(wallSample(img, LEVELS_WIDTH, sampleHeight));
    levelsSeen.set(at, hit);
    if (levelsSeen.size > 512) levelsSeen.delete(levelsSeen.keys().next().value!);
  }
  return hit;
}

const decoded = new Map<string, Promise<HTMLImageElement>>();
function decode(url: string): Promise<HTMLImageElement> {
  let hit = decoded.get(url);
  if (!hit) {
    hit = (async () => { const img = new Image(); img.src = url; await img.decode(); return img; })();
    hit.catch(() => decoded.delete(url));
    decoded.set(url, hit);
    if (decoded.size > 4) decoded.delete(decoded.keys().next().value!);
  }
  return hit;
}

/**
 * The picture behind a session that has begun, treated as the Realm 3.0 wallpaper (wall-gl.ts): black
 * and white in the theme canvas's own hue, a dither at one CSS px a cell, to the pane's bottom edge.
 * It draws once, and again only when the pane's size, the theme or the picture changes; with Motion on
 * it drifts slowly, and stops, still on its last frame, under Reduce motion, in a window not in front,
 * and while the document is hidden. The renderer, and the WebGL context with it, lives only while the
 * pane is shown.
 *
 * While the pane changes size (a divider dragged) the canvas is the window's size, held to the pane's
 * bottom-right corner and clipped to the pane, and the picture is drawn into the pane's part of it:
 * resizing a WebGL canvas waits on the GPU, a few ms each time, so each move only moves the clip. Once
 * the size has held still for WALL_SETTLE_MS the canvas is the pane's size again, so the panes of a
 * split do not each hold a window's worth of pixels.
 *
 * `settle` fades it in over the empty session's picture (the dock's move, `--dur-wallpaper`);
 * `onSettled` says the picture under it can go.
 */
export function WallBackdrop({ backdrop, settle = false, onSettled, shown = true, looks = THREAD_LOOK }: {
  backdrop: Backdrop; settle?: boolean; onSettled?: () => void; shown?: boolean; looks?: Record<"dark" | "light", WallLook>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;
  const motion = useApp((s) => s.backgroundMotion);
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const refreshRef = useRef<() => void>(() => {});
  // Motion turning on starts the drift and turning off stops it, without building the renderer again.
  useEffect(() => refreshRef.current(), [motion]);
  useEffect(() => {
    const canvas = ref.current;
    const pane = canvas?.parentElement;
    if (!shown || !canvas || !pane) return;
    const root = document.documentElement;
    const paneSize = () => {
      const box = pane.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      return { w: Math.round(box.width * dpr), h: Math.round(box.height * dpr), dpr };
    };
    /** Whether the canvas is the window's size, while the pane changes size. */
    let wide = false;
    let narrow = 0;
    /** The pane's size the canvas was last fitted to, in device px. */
    let fitted = { w: 0, h: 0 };
    /** The pane's size in device px, with the canvas sized to the pane, or to the window (and to the
     *  pane, if larger) while the pane changes size, and clipped to the pane. */
    const fit = () => {
      const { w, h, dpr } = paneSize();
      fitted = { w, h };
      const W = wide ? Math.max(w, Math.round(window.innerWidth * dpr)) : w, H = wide ? Math.max(h, Math.round(window.innerHeight * dpr)) : h;
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
        canvas.style.width = `${W / dpr}px`;
        canvas.style.height = `${H / dpr}px`;
      }
      const clip = `inset(${(H - h) / dpr}px 0px 0px ${(W - w) / dpr}px)`;
      if (canvas.style.clipPath !== clip) canvas.style.clipPath = clip;
      return { w, h, dpr };
    };
    // Sized before its context is made, so the context's first buffer is the one it keeps.
    fit();
    let r: WallRenderer;
    let timer = 0;
    // The picture under this one goes once this has had the time it fades in over it.
    const settled = () => {
      if (timer) return;
      timer = window.setTimeout(() => settledRef.current?.(), parseFloat(getComputedStyle(canvas).transitionDuration) * 1000 || 0);
    };
    try { r = new WallRenderer(canvas); } catch { canvas.hidden = true; settled(); return () => window.clearTimeout(timer); }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    const profile = window.localStorage?.getItem("realm.heroBackdropProfile") === "1";
    const stats = { frames: 0, draws: [] as number[] };
    let pal: Palette = readPalette(root);
    let image: { key: string; img: HTMLImageElement } | null = null;
    let levels: [number, number] | null = null;
    let disposed = false;
    let raf = 0;
    let last = 0;
    let painted = "";
    const t0 = performance.now();
    const drifting = () => motionRef.current && loopMayRun(true, root, reduce);

    const paint = (now: number) => {
      if (!image) return;
      const { w, h, dpr } = fit();
      if (!w || !h) return;
      const look = looks[pal.dark ? "dark" : "light"];
      levels = levelsFor(image.key, image.img, Math.max(1, Math.round((LEVELS_WIDTH * h) / w)));
      const s = profile ? performance.now() : 0;
      r.draw(look, wallTones(pal.ground, pal.ink, look.lift), levels, dpr, drifting() ? (now - t0) / 1000 + 0.001 : 0, { w, h }, readingTrack(pane, dpr));
      if (profile) { stats.frames++; stats.draws.push(performance.now() - s); }
      if (!canvas.hasAttribute("data-drawn")) {
        canvas.dataset.drawn = "";
        settled();
      }
    };
    const tick = (now: number) => {
      raf = 0;
      if (disposed || !drifting()) return;
      if (now - last >= 1000 / DRIFT_FPS - 1) { last = now; paint(now); }
      raf = requestAnimationFrame(tick);
    };
    // Draws what changed (a size, a theme, a picture) once, and starts the drift if it may run.
    let queued = 0;
    const refresh = () => {
      if (disposed || queued) return;
      queued = requestAnimationFrame(() => {
        queued = 0;
        const box = pane.getBoundingClientRect();
        const key = JSON.stringify([image?.key, Math.round(box.width), Math.round(box.height), pal, drifting(), readingTrack(pane, 1)]);
        if (key !== painted || drifting()) { painted = key; paint(performance.now()); }
        if (!raf && drifting()) raf = requestAnimationFrame(tick);
      });
    };
    refreshRef.current = refresh;
    const load = async () => {
      const pic = await pictureFor(backdrop, pal.dark);
      if (disposed || !pic || pic.key === image?.key) return;
      const img = await decode(pic.url);
      if (disposed) return;
      r.use(img);
      image = { key: pic.key, img };
      painted = "";
      refresh();
    };
    if (profile) {
      const bench = (n: number) => {
        const look = looks[pal.dark ? "dark" : "light"];
        const { w, h, dpr } = fit();
        const s = performance.now();
        for (let i = 0; i < n; i++) { r.draw(look, wallTones(pal.ground, pal.ink, look.lift), levels ?? [0, 255], dpr, 0, { w, h }, readingTrack(pane, dpr)); r.sync(); }
        return (performance.now() - s) / n;
      };
      Object.assign(window, { __wall: { stats, bench } });
    }
    // Drawn in the frame the pane changes size, not the one after: a pane that grew would show an empty
    // strip along its left edge for that frame, and one that shrank would show its picture past it.
    const resize = new ResizeObserver(() => {
      const { w, h } = paneSize();
      if (w === fitted.w && h === fitted.h) return;
      wide = true;
      window.clearTimeout(narrow);
      narrow = window.setTimeout(() => { wide = false; painted = ""; refresh(); }, WALL_SETTLE_MS);
      paint(performance.now());
    });
    resize.observe(pane);
    const watch = new MutationObserver(() => { pal = readPalette(root); refresh(); void load().catch(() => {}); });
    watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "data-quiet", "data-low-power-mode", "style"] });
    reduce?.addEventListener?.("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    // A picture that will not decode leaves the plain ground, and the one under it goes with it.
    void load().catch(settled);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(queued);
      window.clearTimeout(timer);
      window.clearTimeout(narrow);
      resize.disconnect();
      watch.disconnect();
      reduce?.removeEventListener?.("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      refreshRef.current = () => {};
      r.destroy();
    };
  // The key names the picture and its treatment; a new object for the same backdrop is not a new one.
  }, [backdrop.key, shown, looks]);
  // A canvas whose context was let go cannot be given another, so each picture and showing has its own.
  return <canvas key={`${backdrop.key}|${shown}`} ref={ref} className="hero-backdrop" aria-hidden="true" data-look={backdrop.key} data-phase="chat" data-wall=""
    data-settle={settle || undefined} />;
}
