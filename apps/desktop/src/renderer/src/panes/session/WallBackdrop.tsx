import { useEffect, useRef } from "react";
import { useApp } from "../../state/store";
import { readPalette, type Palette } from "./hero-backdrop";
import { loopMayRun, type Backdrop } from "./backdrop-gallery";
import { THREAD_LOOK, WallRenderer, wallLevels, wallSample, wallTones, type WallLook } from "./wall-gl";
import { pictureFor } from "./backdrop-picture";

/** A frame every 1/12 s is plenty for a drift on a 24 s loop (effect.js's driftWallpaper). */
const DRIFT_FPS = 12;
/** The width the picture is sampled at for its levels; the percentiles do not depend on the size. */
const LEVELS_WIDTH = 480;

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
 * and white in the theme canvas's own hue, a dither at one CSS px a cell, thinning toward the prompter.
 * It draws once, and again only when the pane's size, the theme or the picture changes; with Motion on
 * it drifts slowly, and stops, still on its last frame, under Reduce motion, in a window not in front,
 * and while the document is hidden. The renderer, and the WebGL context with it, lives only while the
 * pane is shown.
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
    let levels: { key: string; value: [number, number] } | null = null;
    let disposed = false;
    let raf = 0;
    let last = 0;
    let painted = "";
    const t0 = performance.now();
    const drifting = () => motionRef.current && loopMayRun(true, root, reduce);

    const paint = (now: number) => {
      if (!image) return;
      const box = pane.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const look = looks[pal.dark ? "dark" : "light"];
      const key = `${image.key}|${w}x${h}`;
      if (levels?.key !== key) {
        const sh = Math.max(1, Math.round((LEVELS_WIDTH * h) / w));
        levels = { key, value: wallLevels(wallSample(image.img, LEVELS_WIDTH, sh)) };
      }
      const s = profile ? performance.now() : 0;
      r.draw(look, wallTones(pal.ground, pal.ink, look.lift), levels.value, dpr, drifting() ? (now - t0) / 1000 + 0.001 : 0);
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
        const key = JSON.stringify([image?.key, Math.round(box.width), Math.round(box.height), pal, drifting()]);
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
        const s = performance.now();
        for (let i = 0; i < n; i++) { r.draw(look, wallTones(pal.ground, pal.ink, look.lift), levels?.value ?? [0, 255], Math.min(window.devicePixelRatio || 1, 2), 0); r.sync(); }
        return (performance.now() - s) / n;
      };
      Object.assign(window, { __wall: { stats, bench } });
    }
    const resize = new ResizeObserver(refresh);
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
