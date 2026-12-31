import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useApp } from "../../state/store";
import { BackdropRenderer, LOOKS, plainGround, readPalette, resolveColor, type Palette, type Rect, type Rgb } from "./hero-backdrop";
import { COLOR_LOOKS, NAME_HALO_SHADE, paintColorBackdrop, type ColorRender, type Picture, type TextRun } from "./hero-backdrop-color";
import { loopMayRun, resolveBackdrop, type Backdrop } from "./backdrop-gallery";
import { useYourBackgrounds } from "../../state/your-backgrounds";
import { pictureFor } from "./backdrop-picture";
import { WallBackdrop } from "./WallBackdrop";
import { SCALE, hush, hushToward, hushTrack, printed, readableRange, soften, trackOf } from "./chat-backdrop";
import { LoopRenderer, gpuHush, type LoopUniforms } from "./loop-gl";
import { loopStats, refreshLoops, setWrapDissolve, sourceKey, watchLoop, type LoopSource, type Wrap } from "./loop-player";

/** The box round the greeting and the prompter, in the pane's CSS px, with room to breathe. */
function calmRect(pane: Element, box: DOMRect): Rect | null {
  const parts = [pane.querySelector(".hero-greeting"), pane.querySelector(".composer-dock")]
    .filter((e): e is Element => !!e).map((e) => e.getBoundingClientRect());
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p.left)), y0 = Math.min(...parts.map((p) => p.top));
  const x1 = Math.max(...parts.map((p) => p.right)), y1 = Math.max(...parts.map((p) => p.bottom));
  return { x: x0 - box.left - 24, y: y0 - box.top - 16, w: x1 - x0 + 48, h: y1 - y0 + 32 };
}

/**
 * Calls `onChange` whenever the greeting or the prompter may have moved: the pane or either box
 * resizing, the dock's lift ending, an entrance ending anywhere in the pane (the home's groups slide
 * in, and a draw taken mid-slide laid their names' veils where the names were not yet), or anything
 * in the pane changing (the greeting's words arriving, a strip appearing under the card), which moves
 * them without resizing either. Each caller skips
 * the draw when the boxes are where they were, so a keystroke costs a rect read and no paint.
 */
function watchLayout(pane: Element, onChange: () => void): () => void {
  const resize = new ResizeObserver(onChange);
  resize.observe(pane);
  const dock = pane.querySelector(".composer-dock");
  if (dock) resize.observe(dock);
  const greeting = pane.querySelector(".hero-greeting");
  if (greeting) resize.observe(greeting);
  dock?.addEventListener("transitionend", onChange);
  pane.addEventListener("animationend", onChange);
  const edits = new MutationObserver(onChange);
  edits.observe(pane, { childList: true, subtree: true, characterData: true });
  return () => {
    resize.disconnect();
    edits.disconnect();
    dock?.removeEventListener("transitionend", onChange);
    pane.removeEventListener("animationend", onChange);
  };
}

/** A frame every other vsync is plenty for a drift this slow. */
const FRAME_MS = 1000 / 30;

/** How long the pane's size holds still before a picture is drawn again at it. */
export const RESIZE_QUIET_MS = 150;

/**
 * `fn`, run once calls have stopped for RESIZE_QUIET_MS. A picture costs tens of ms to draw, so a
 * window dragged by its edge would drop a frame for every size it passed through: the canvas holds
 * its last frame (sized by CSS) while the pane resizes, and is drawn again once the size settles.
 */
function onceQuiet(fn: () => void) {
  let timer = 0;
  const call = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(fn, RESIZE_QUIET_MS);
  };
  call.cancel = () => window.clearTimeout(timer);
  return call;
}

/**
 * The backdrop behind an empty session's greeting and prompter. A canvas laid under the pane's
 * content; it reads the greeting's and the card's boxes so the picture clears round them.
 *
 * A look moves only when it can and Motion is on, and a frame loop is outside the CSS that governs
 * motion (design.md, Motion), so it re-reads each control itself and STOPS rather than throttling:
 * under Reduce motion, while the root is quiet (Low power, a window not in front, idle) and while
 * the document is hidden. The canvas keeps its last frame, so a stopped backdrop is a still one.
 */
/**
 * A session's background, from Settings ▸ Appearance ▸ Background, for as long as the session is
 * open; nothing when it is Off. Shuffle's pick is the session's own, from its id. An empty session
 * (`hero`) shows the picture whole round its greeting and prompter; once the chat has begun the
 * same picture lies softened behind the transcript. The first message settles one into the other:
 * the empty session's picture holds still under the chat's until the chat's has faded in over it.
 */
export function SessionBackdrop({ sessionId, hero, shown = true }: { sessionId: string; hero: boolean; shown?: boolean }) {
  const pref = useApp((s) => s.background);
  const motion = useApp((s) => s.backgroundMotion);
  const fx = useApp((s) => s.backgroundEffect);
  const mine = useYourBackgrounds();
  const backdrop = useMemo(() => resolveBackdrop(pref, sessionId, motion, mine, undefined, fx), [pref, sessionId, motion, mine, fx]);
  const [under, setUnder] = useState(hero);
  const settlePicture = useCallback(() => setUnder(false), []);
  // Which of the two phases' loops is on screen over its still, which is then hidden under it.
  const [looping, setLooping] = useState({ hero: false, chat: false });
  if (hero && !under) setUnder(true);
  if (!backdrop) return null;
  const loops = !!backdrop.loop;
  const keepPicture = backdrop.effect === "as-is" && !loops;
  // Once the chat has begun every look but a picture shown as it is is the Realm 3.0 wallpaper: black
  // and white in the theme's own hue. Colour stays in the empty session, and in "as it is".
  const wall = backdrop.effect !== "as-is";
  // One shape for both states, so the empty session's canvas is the same element through the settle.
  return <>
    {(hero || under) && <HeroBackdrop key="hero" backdrop={backdrop} held={!hero} underLoop={looping.hero} shown={shown} />}
    {loops && (hero || under) && <LoopBackdrop key="hero-loop" backdrop={backdrop} phase="hero" held={!hero} shown={shown}
      onShowing={(on) => setLooping((l) => ({ ...l, hero: on }))} />}
    {!hero && (wall
      ? <WallBackdrop key="wall" backdrop={backdrop} settle={under} onSettled={settlePicture} shown={shown} />
      : keepPicture
        ? <SessionPicture key={backdrop.key} backdrop={backdrop} onReady={settlePicture} />
        : <ChatBackdrop key="chat" backdrop={backdrop} settle={under} onSettled={settlePicture} underLoop={looping.chat} />)}
    {loops && !hero && !wall && <LoopBackdrop key="chat-loop" backdrop={backdrop} phase="chat" settle={under} shown={shown}
      onShowing={(on) => setLooping((l) => ({ ...l, chat: on }))} />}
  </>;
}

function SessionPicture({ backdrop, onReady }: { backdrop: Backdrop; onReady: () => void }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void pictureFor(backdrop, false).then(async (picture) => {
      if (!active) return;
      if (!picture) { setUrl(null); return; }
      const image = new Image();
      image.src = picture.url;
      await image.decode();
      if (active) setUrl(picture.url);
    }).catch(() => { if (active) setUrl(null); });
    return () => { active = false; };
  }, [backdrop]);
  useEffect(() => { if (url !== undefined) onReady(); }, [url, onReady]);
  return url ? <div className="hero-backdrop session-picture" aria-hidden="true" data-look={backdrop.key}
    data-phase="chat" data-drawn="" style={{ "--session-picture": `url(${JSON.stringify(url)})` } as CSSProperties} /> : null;
}

/** `held` stops the picture where it is: it no longer follows the greeting or the prompter, or moves.
 *  `underLoop` hides it while its loop plays over it. `shown` is false while the session's pane is
 *  kept hidden (warm-panes.ts). */
export function HeroBackdrop({ backdrop, held = false, underLoop = false, shown = true }: { backdrop: Backdrop; held?: boolean; underLoop?: boolean; shown?: boolean }) {
  return backdrop.effect === "dither" || backdrop.effect === "halftone"
    ? <ShaderBackdrop backdrop={backdrop} look={backdrop.effect} held={held} shown={shown} />
    : <ColorBackdrop backdrop={backdrop} look={backdrop.effect} held={held} underLoop={underLoop} />;
}

/**
 * A WebGL look. Its renderer, and the WebGL context with it, lives only while the pane is shown: a
 * renderer holds one of the ~16 contexts Chromium allows a window before it drops the oldest, and a
 * pane kept hidden would otherwise keep drawing frames no one sees. Hidden, the canvas is let go;
 * shown again, a new one is built before the frame is painted and drawn from the picture already
 * decoded, so the pane comes back with its backdrop.
 */
function ShaderBackdrop({ backdrop, look: lookId, held, shown }: { backdrop: Backdrop; look: keyof typeof LOOKS; held: boolean; shown: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  // What a renderer built again starts from: the decoded picture, the calm box and the drift's clock.
  const kept = useRef<{ key: string; img: HTMLImageElement } | null>(null);
  const calmRef = useRef<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const t0 = useRef(performance.now());
  useLayoutEffect(() => {
    const canvas = ref.current;
    const pane = canvas?.parentElement;
    if (!shown || !canvas || !pane) return;
    const look = LOOKS[lookId];
    const root = document.documentElement;
    let r: BackdropRenderer;
    try { r = new BackdropRenderer(canvas); } catch { plainGround(canvas); return; }
    let pal: Palette = readPalette(root);
    let calm = calmRef.current;
    let dpr = 1;
    let raf = 0;
    let last = 0;
    let disposed = false;
    let loaded = "";
    if (kept.current) { r.use(kept.current.img); loaded = kept.current.key; }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    const profile = window.localStorage?.getItem("realm.heroBackdropProfile") === "1";
    const stats = { frames: 0, drawMs: [] as number[] };
    const time = (now: number) => (backdrop.moves ? ((now - t0.current) / 1000) * look.speed : 0);
    if (profile) {
      // A frame's whole cost, CPU and GPU, read back n times in a row: an upper bound, since each
      // read waits out the GPU process's round trip as well as the draw.
      const bench = (n: number) => { const s = performance.now(); for (let i = 0; i < n; i++) { r.draw(look, pal, calm, dpr, (i / 30) * look.speed, backdrop.fx); r.sync(); } return (performance.now() - s) / n; };
      Object.assign(window, { __heroBackdrop: stats, __heroBackdropBench: bench });
    }

    const measure = () => {
      const box = pane.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (!heldRef.current) calm = calmRef.current = calmRect(pane, box) ?? calm;
    };
    const paint = (now: number) => {
      const s = profile ? performance.now() : 0;
      r.draw(look, pal, calm, dpr, time(now), backdrop.fx);
      if (profile) { stats.frames++; stats.drawMs.push(performance.now() - s); }
    };
    const moving = () => !heldRef.current && loopMayRun(backdrop.moves, root, reduce);
    const tick = (now: number) => {
      raf = 0;
      if (disposed || !moving()) return;
      if (now - last >= FRAME_MS - 1) { last = now; paint(now); }
      raf = requestAnimationFrame(tick);
    };
    let painted = "";
    // Held, it paints only the first frame of a renderer built again, where the last one left off.
    const refresh = () => {
      if (disposed || (heldRef.current && painted)) return;
      measure();
      const key = JSON.stringify([canvas.width, canvas.height, pal, calm]);
      if (key !== painted || moving()) { painted = key; paint(performance.now()); }
      if (!raf && moving()) raf = requestAnimationFrame(tick);
    };
    // The face's picture, loaded again only when the face changes to one with another picture.
    const load = async () => {
      const pic = await pictureFor(backdrop, pal.dark);
      if (disposed || !pic || pic.key === loaded) return;
      loaded = pic.key;
      const img = await r.load(pic.url);
      if (disposed) return;
      kept.current = { key: pic.key, img };
      painted = "";
      refresh();
    };

    const unwatch = watchLayout(pane, refresh);
    const watch = new MutationObserver(() => { pal = readPalette(root); refresh(); void load(); });
    watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "data-quiet", "data-low-power-mode", "style"] });
    reduce?.addEventListener?.("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    if (loaded) refresh();
    void load();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      unwatch();
      watch.disconnect();
      reduce?.removeEventListener?.("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      r.destroy();
    };
  // The key names the picture and its treatment; a new object for the same backdrop is not a new one.
  }, [backdrop.key, backdrop.moves, lookId, shown]);
  // A canvas whose context was let go cannot be given another, so each renderer has its own.
  return <canvas key={`${backdrop.key}|${backdrop.moves}|${shown}`} ref={ref} className="hero-backdrop" aria-hidden="true" data-look={backdrop.key} />;
}

/** A line's two inks: the theme's own, and its other pole (the ground, solid) for a picture the
 *  theme's ink cannot read on. Read through a probe, as `chatInks` reads its inks, so the line's own
 *  colour (which may already be the flip) does not answer for the theme's. */
function poleInks(line: Element): { ink: TextRun["color"]; flip: TextRun["color"] } {
  return readInks(line, { ink: "--ink", flip: "--canvas" });
}

/** The colours `vars` name, read through a hidden probe in `line`. */
function readInks<K extends string>(line: Element, vars: Record<K, string>): Record<K, TextRun["color"]> {
  const probe = document.createElement("span");
  probe.hidden = true;
  line.appendChild(probe);
  const out = {} as Record<K, TextRun["color"]>;
  for (const k in vars) { probe.style.color = `var(${vars[k]})`; out[k] = [...resolveColor(getComputedStyle(probe).color), 1]; }
  probe.remove();
  return out;
}

/** Text directly over the picture, measured in the pane's CSS pixels: every run outside the
 *  composer, the home's group names (`data-on-picture`, hung from the dock), and the greeting, which
 *  stands on the picture with no surface of its own. The greeting's words are one group and are measured at rest, at full ink, because they fade in after the dock
 *  lifts and a draw taken mid-fade would hold them to nothing. Only the group names stand on a veil, in a light face; the greeting
 *  takes none and is guarded as before, by its flip or the picture lowered under it (the owner,
 *  #1555: the background behind the greeting is not blurred). A group name is a group of its own,
 *  `picture:<n>` in the order the pane holds them, with a veil to stand on and, in a light face, the
 *  body ink to strengthen to and the near-white on-media ink in its dark halo to flip to. A name's
 *  inks are read from the tokens rather than off the line, which may already wear one of them. */
function textRuns(pane: Element): TextRun[] {
  const box = pane.getBoundingClientRect();
  const runs: TextRun[] = [];
  const greeting = pane.querySelector(".hero-greeting");
  const inks = greeting ? poleInks(greeting) : null;
  const named = [...pane.querySelectorAll("[data-on-picture]")];
  // A name takes another ink only on the light face's veil; a dark face lowers the picture under it.
  const light = !readPalette(document.documentElement).dark;
  const nameInks = named.map((h) => readInks(h, { own: "--ink-2", full: "--ink", flip: "--on-media" }));
  const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent?.trim() || !el) continue;
    const words = !!greeting?.contains(el);
    if (!words && el.closest(".composer-dock") && !el.closest("[data-on-picture]")) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const size = parseFloat(cs.fontSize), weight = Number(cs.fontWeight) || 400;
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const range = document.createRange();
    range.selectNodeContents(n);
    const alpha = Number(/rgba?\([^)]*,\s*([\d.]+)\)/.exec(cs.color)?.[1] ?? 1) * Number(cs.opacity);
    const [r, g, b] = resolveColor(cs.color);
    const name = named.findIndex((h) => h.contains(el));
    const own = name >= 0 ? nameInks[name]! : null;
    const color: TextRun["color"] = words && inks ? inks.ink : own ? own.own : [r, g, b, alpha];
    const group = words ? "greeting" : name >= 0 ? `picture:${name}` : String(runs.length);
    const extra: Partial<TextRun> = words && inks ? { flip: inks.flip } : own && light ? { full: own.full, flip: own.flip, flipHalo: NAME_HALO_SHADE } : {};
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      runs.push({ rect: { x: rect.left - box.left, y: rect.top - box.top, w: rect.width, h: rect.height }, color, need, group,
        ...extra, ...(name >= 0 ? { veil: true } : {}) });
    }
  }
  return runs;
}

/**
 * A colour-kept look (hero-backdrop-color.ts), or a picture shown as it is: drawn once into a 2D
 * canvas, with no frame loop, so there is nothing to stop under Reduce motion or Low power. It is
 * drawn again only when the pane changes size, the face or theme changes, or the prompter moves,
 * and a move re-lays the mask over the screened picture rather than screening it again. A new size
 * waits until it has held still (`onceQuiet`).
 */
function ColorBackdrop({ backdrop, look: lookId, held, underLoop }: { backdrop: Backdrop; look: keyof typeof COLOR_LOOKS; held: boolean; underLoop: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  // The groups the last draw gave the other pole's ink, and the names it gave the body ink. A loop
  // playing over the still is hushed for the theme's ink, so a line takes either only while the still
  // is what shows.
  const flipRef = useRef<{ flipped: string[]; full: string[] }>({ flipped: [], full: [] });
  const underLoopRef = useRef(underLoop);
  underLoopRef.current = underLoop;
  const markInk = () => {
    const pane = ref.current?.parentElement;
    const still = !underLoopRef.current;
    const { flipped, full } = flipRef.current;
    pane?.querySelector(".hero-greeting")?.toggleAttribute("data-ink-flip", still && flipped.includes("greeting"));
    pane?.querySelectorAll("[data-on-picture]").forEach((el, i) => {
      el.toggleAttribute("data-ink-flip", still && flipped.includes(`picture:${i}`));
      el.toggleAttribute("data-ink-full", still && full.includes(`picture:${i}`));
    });
  };
  useEffect(markInk, [underLoop]);
  useEffect(() => {
    const canvas = ref.current;
    const pane = canvas?.parentElement;
    if (!canvas || !pane) return;
    const look = COLOR_LOOKS[lookId];
    const root = document.documentElement;
    const profile = window.localStorage?.getItem("realm.heroBackdropProfile") === "1";
    const renders: ColorRender[] = [];
    if (profile) Object.assign(window, { __heroBackdrop: { renders, runs: () => textRuns(pane) } });
    let disposed = false;
    let pending = false;
    let drawn = "";
    // Each draw's number; a draw that awaited past a newer one (or past a resize) stops there.
    let latest = 0;
    const draw = async () => {
      if (pending) return;
      pending = true;
      await new Promise(requestAnimationFrame);
      pending = false;
      const mine = ++latest;
      const stale = () => disposed || heldRef.current || mine !== latest;
      if (stale()) return;
      const box = pane.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      const pal: Palette = readPalette(root);
      // Only a real move of the greeting (which reflows on its own as its words change or wrap) or of a
      // group name, a new size or a new face draws again.
      const boxes = [pane.querySelector(".hero-greeting"), ...pane.querySelectorAll("[data-on-picture]")].map((el) => {
        const r = el?.getBoundingClientRect();
        return [r?.left, r?.top, r?.width, r?.height].map((v) => Math.round(v ?? 0));
      });
      const key = JSON.stringify([w, h, pal, boxes]);
      // Nothing to draw, but a greeting rendered again (same box, new element) still needs its ink.
      if (key === drawn) { markInk(); return; }
      const pic = await pictureFor(backdrop, pal.dark);
      if (!pic || stale()) return;
      const blur = parseFloat(getComputedStyle(root).getPropertyValue("--picture-blur")) || 0;
      const done = await paintColorBackdrop(canvas, w, h, look, pic, dpr, pal.ground, blur, () => textRuns(pane), stale, backdrop.fx);
      if (!done) return;
      drawn = key;
      flipRef.current = { flipped: done.flipped, full: done.full };
      markInk();
      if (profile) renders.push(done);
    };
    // A picture that will not decode (a broken file of the person's own, or no decoder at all) leaves
    // the plain ground rather than an unhandled rejection; the next real change tries again.
    const redraw = () => void draw().catch(() => { drawn = ""; });
    const later = onceQuiet(redraw);
    // Once a picture is up, a new size for the pane waits for it to hold still; anything else (the
    // greeting's words, the prompter moving, a new face) draws at once.
    const refresh = () => {
      const box = pane.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!drawn || (Math.round(box.width * dpr) === canvas.width && Math.round(box.height * dpr) === canvas.height)) return redraw();
      latest++;
      later();
    };
    const unwatch = watchLayout(pane, refresh);
    const watch = new MutationObserver(refresh);
    watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "style"] });
    refresh();
    return () => {
      disposed = true;
      later.cancel();
      unwatch();
      watch.disconnect();
      // The ref is gone by now, so the pane read when the effect ran is asked: a background turned
      // off must not leave the line in an ink chosen for a picture that is no longer there.
      flipRef.current = { flipped: [], full: [] };
      pane.querySelectorAll(".hero-greeting, [data-on-picture]").forEach((el) => { el.removeAttribute("data-ink-flip"); el.removeAttribute("data-ink-full"); });
    };
  // The key names the picture and its treatment; a new object for the same backdrop is not a new one.
  }, [backdrop.key, backdrop.moves, lookId]);
  return <canvas ref={ref} className="hero-backdrop" aria-hidden="true" data-look={backdrop.key} data-under-loop={underLoop || undefined} />;
}

/** The inks a transcript's picture is hushed for, as the pane draws them: over a picture each face
 *  moves its quiet text and its links toward body ink (styles.css), and links are held to 3:1 in both
 *  faces. Terminal view's quiet ink is held to 3:1 too, because it prints whole lines in it. Each is
 *  read through a probe in the pane, so a `color-mix()` there arrives as a colour. */
export function chatInks(pane: Element): { inks: Rgb[]; links: Rgb[] } {
  const probe = document.createElement("span");
  probe.hidden = true;
  pane.appendChild(probe);
  const ink = (v: string) => { probe.style.color = `var(${v})`; return resolveColor(getComputedStyle(probe).color); };
  const link = getComputedStyle(pane).getPropertyValue("--chat-link").trim() ? "--chat-link" : "--accent";
  const out = { inks: ["--ink", "--ink-2"].map(ink), links: [ink(link), ...(pane.matches('[data-view="terminal"]') ? [ink("--ink-3")] : [])] };
  probe.remove();
  return out;
}

/** A transcript's picture, finished, by the backdrop and its draw key: each session pane draws its
 *  own, and a switch to another at the same size and face puts these back rather than hushing again. */
const hushedPixels = new Map<string, ImageData>();
export const HUSHED_KEPT = 4;
function keepHushed(key: string, pixels: ImageData) {
  hushedPixels.delete(key);
  hushedPixels.set(key, pixels);
  if (hushedPixels.size > HUSHED_KEPT) hushedPixels.delete(hushedPixels.keys().next().value!);
}

/**
 * The picture behind a transcript (chat-backdrop.ts): drawn once, blurred by the edge blur's deeper
 * radius (`--fade-blur-far`) so it stops competing with the words, and each pixel brought toward black
 * (light: white) only as far as the body, quiet and link inks need to keep their ratios over it. It answers
 * only to the pane's size and the face, never to the transcript, so scrolling and streaming cost it
 * nothing.
 *
 * `settle` fades it in over the empty session's picture (the dock's move, `--dur-wallpaper`); otherwise
 * it is simply there once drawn. `onSettled` says the picture under it can go.
 */
function ChatBackdrop({ backdrop, settle, onSettled, underLoop }: { backdrop: Backdrop; settle: boolean; onSettled: () => void; underLoop: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;
  useEffect(() => {
    const canvas = ref.current;
    const pane = canvas?.parentElement;
    if (!canvas || !pane) return;
    const root = document.documentElement;
    let disposed = false;
    let pending = false;
    let drawn = "";
    let timer = 0;
    // Each draw's number; a draw that awaited past a newer one (or past a resize) stops there.
    let latest = 0;
    const settled = () => {
      if (timer) return;
      timer = window.setTimeout(() => settledRef.current(), parseFloat(getComputedStyle(canvas).transitionDuration) * 1000 || 0);
    };
    const draw = async () => {
      if (pending) return;
      pending = true;
      await new Promise(requestAnimationFrame);
      pending = false;
      const mine = ++latest;
      const stale = () => disposed || mine !== latest;
      if (stale()) return;
      const box = pane.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      if (!w || !h) return;
      const pal = readPalette(root);
      const style = getComputedStyle(root);
      const blur = parseFloat(style.getPropertyValue("--fade-blur-far")) || 0;
      const { inks, links } = chatInks(pane);
      const track = trackOf(pane, box, 1 / SCALE);
      const key = JSON.stringify([w, h, dpr, pal, blur, inks, links, track]);
      if (key === drawn) return;
      const kept = `${backdrop.key}|${key}`;
      let pixels = hushedPixels.get(kept);
      if (!pixels) {
        const pic = await pictureFor(backdrop, pal.dark);
        if (!pic || stale()) return;
        const print = await printed(backdrop.effect, pic, pal, w, h, dpr);
        // The hush below holds the main thread ~100 ms: let the frame this pane opened in paint first.
        await new Promise((r) => setTimeout(r, 0));
        if (stale()) return;
        const [aw, ah] = [Math.ceil(box.width / SCALE), Math.ceil(box.height / SCALE)];
        const art = soften(print, pal.ground, aw, ah, blur / SCALE);
        const sharp = soften(print, pal.ground, aw, ah, 0).getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, aw, ah);
        pixels = art.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, art.width, art.height);
        const range = readableRange(pal.ground, inks, links);
        hushTrack(pixels.data, sharp.data, aw, hushToward(pal, range), range, track);
        keepHushed(kept, pixels);
      }
      if (canvas.width !== pixels.width || canvas.height !== pixels.height) { canvas.width = pixels.width; canvas.height = pixels.height; }
      canvas.getContext("2d")!.putImageData(pixels, 0, 0);
      drawn = key;
      canvas.dataset.drawn = "";
      settled();
    };
    // A picture that will not decode leaves the plain ground, and the empty session's goes with it.
    const refresh = () => void draw().catch(() => { drawn = ""; settled(); });
    // A redraw costs ~100 ms. Once a picture is up, it stretches while the pane resizes.
    const later = onceQuiet(refresh);
    const resize = new ResizeObserver(() => {
      if (!canvas.hasAttribute("data-drawn")) return refresh();
      latest++;
      later();
    });
    resize.observe(pane);
    const watch = new MutationObserver(refresh);
    watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "style"] });
    // Terminal view holds the picture under one more ink.
    watch.observe(pane, { attributes: true, attributeFilter: ["data-view"] });
    refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      later.cancel();
      resize.disconnect();
      watch.disconnect();
    };
  // The key names the picture and its treatment; a new object for the same backdrop is not a new one.
  }, [backdrop.key]);
  return <canvas ref={ref} className="hero-backdrop" aria-hidden="true" data-look={backdrop.key} data-phase="chat" data-settle={settle || undefined}
    data-under-loop={underLoop || undefined} />;
}

/** The inks of the words over an empty session's picture, each laid over the ground at its alpha:
 *  the greeting, large, held to 3:1 as a link is, and every other run to 4.5:1. */
function heroInks(runs: TextRun[], ground: Rgb): { inks: Rgb[]; links: Rgb[] } {
  const over = ([r, g, b, a]: TextRun["color"]): Rgb => [r * a + ground[0] * (1 - a), g * a + ground[1] * (1 - a), b * a + ground[2] * (1 - a)];
  return { inks: runs.filter((r) => r.need > 3).map((r) => over(r.color)), links: runs.filter((r) => r.need <= 3).map((r) => over(r.color)) };
}

const unionRect = (rects: Rect[]): Rect | undefined => {
  if (!rects.length) return undefined;
  const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w)), y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/**
 * A backdrop's loop (loop-gl.ts, loop-player.ts), over its still and drawn on each frame the window's
 * one loop presents. Readable on every frame by the still's rules: behind an empty session it is
 * hushed under the words for their inks; behind a transcript it is
 * softened by the edge blur's deeper radius and every pixel hushed for the body, quiet and link inks.
 * It shows only while frames arrive; whenever the loop stops it goes and its still is there.
 * Like ShaderBackdrop's, its renderer lives only while the pane is shown; the still covers until
 * frames arrive again.
 *
 * It is sized as the stills are: at once when it starts, and after a resize only once the pane has
 * held still (`onceQuiet`), stretched by CSS in between, so a dragged window edge costs a frame nothing.
 */
function LoopBackdrop({ backdrop, phase, held = false, settle = false, shown = true, onShowing }: {
  backdrop: Backdrop; phase: "hero" | "chat"; held?: boolean; settle?: boolean; shown?: boolean; onShowing: (on: boolean) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  const showingRef = useRef(onShowing);
  showingRef.current = onShowing;
  const motion = useApp((s) => s.backgroundMotion);
  const motionRef = useRef(motion);
  motionRef.current = motion;
  useEffect(refreshLoops, [motion]);
  useEffect(() => {
    const canvas = ref.current;
    const pane = canvas?.parentElement;
    if (!shown || !canvas || !pane || !backdrop.loop) return;
    const root = document.documentElement;
    // Nothing the loop draws can reach the screen before the pane has painted (watchLoop waits for its
    // canvas to be seen), so its WebGL context and the reads it draws with wait for that paint too,
    // rather than holding up the frame a session opens in.
    const start = () => {
      let r: LoopRenderer;
      try { r = new LoopRenderer(canvas, phase); } catch { return () => {}; }
      const profile = window.localStorage?.getItem("realm.heroBackdropProfile") === "1";
      const drawMs: number[] = [];
      if (profile) Object.assign(window, { __loop: { stats: loopStats, drawMs, bench: (n: number) => bench(n), dissolve: setWrapDissolve }, __loopGl: { gpuHush, hush, readableRange } });
      let uniforms: LoopUniforms | null = null;
      let last: { src: TexImageSource; w: number; h: number; wrap: Wrap } | null = null;
      let source: LoopSource | null = null;
      let unwatch = () => {};

      const draw = (src: TexImageSource, w: number, h: number, wrap: Wrap) => {
        // Drawn again on a resize, the frame keeps its share of the held one but is not a wrap again.
        last = { src, w, h, wrap: { wrapped: false, held: wrap.held } };
        if (!uniforms) return;
        const t = profile ? performance.now() : 0;
        r.draw(src, w, h, uniforms, wrap);
        if (profile) drawMs.push(performance.now() - t);
      };
      const bench = (n: number) => {
        if (!last || !uniforms) return null;
        const t = performance.now();
        for (let i = 0; i < n; i++) { r.draw(last.src, last.w, last.h, uniforms); r.sync(); }
        return (performance.now() - t) / n;
      };
      const showing = (on: boolean) => {
        canvas.toggleAttribute("data-drawn", on);
        showingRef.current(on);
      };
      /** The canvas's size, then everything a frame is drawn with, read off the pane and the theme. */
      const measure = (resize: boolean) => {
        if (heldRef.current) return;
        const box = pane.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (resize) {
          const [w, h] = phase === "hero" ? [Math.round(box.width * dpr), Math.round(box.height * dpr)] : [Math.ceil(box.width / SCALE), Math.ceil(box.height / SCALE)];
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        }
        const pal = readPalette(root);
        const depth = backdrop.effect === "as-is" ? 0 : COLOR_LOOKS["dither-color"].depth;
        if (phase === "hero") {
          const runs = textRuns(pane);
          const { inks, links } = heroInks(runs, pal.ground);
          const range = readableRange(pal.ground, inks, links);
          uniforms = { toward: hushToward(pal, range), range, depth, dpr, words: unionRect(runs.map((x) => x.rect)) };
        } else {
          const { inks, links } = chatInks(pane);
          const blur = parseFloat(getComputedStyle(root).getPropertyValue("--fade-blur-far")) || 0;
          const range = readableRange(pal.ground, inks, links);
          uniforms = { toward: hushToward(pal, range), range, depth, dpr, sigma: blur / SCALE, track: trackOf(pane, box, canvas.width / box.width) };
        }
        const next = pal.dark ? backdrop.loop!.dark : backdrop.loop!.light;
        if ((next && sourceKey(next)) !== (source && sourceKey(source))) {
          unwatch();
          source = next;
          unwatch = next ? watchLoop({ source: next, pane, canvas, motion: () => motionRef.current, frame: draw, showing }) : () => {};
        }
        if (last) draw(last.src, last.w, last.h, last.wrap);
      };
      // A redraw of a frame is cheap, but the canvas's size is held while the pane resizes, as the
      // stills' are: a new drawing buffer per size passed through is what made a drag stutter.
      const later = onceQuiet(() => measure(true));
      let sized = false;
      const resize = new ResizeObserver(() => { if (!sized) { sized = true; measure(true); } else later(); });
      resize.observe(pane);
      let pending = 0;
      const relayout = () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; measure(false); }); };
      const unlayout = phase === "hero" ? watchLayout(pane, relayout) : () => {};
      const watch = new MutationObserver(relayout);
      watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "style"] });
      if (phase === "chat") watch.observe(pane, { attributes: true, attributeFilter: ["data-view"] });
      measure(true);
      return () => {
        unwatch();
        showingRef.current(false);
        later.cancel();
        cancelAnimationFrame(pending);
        resize.disconnect();
        unlayout();
        watch.disconnect();
        r.destroy();
      };
    };
    let stop = () => {};
    let timer = 0;
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(() => { stop = start(); }); });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      stop();
    };
  // The key names the picture and its treatment; a new object for the same backdrop is not a new one.
  }, [backdrop.key, phase, shown]);
  return <canvas key={`${backdrop.key}|${shown}`} ref={ref} className="hero-backdrop" aria-hidden="true" data-look={backdrop.key} data-loop=""
    data-phase={phase === "chat" ? "chat" : undefined} data-settle={settle || undefined} />;
}
