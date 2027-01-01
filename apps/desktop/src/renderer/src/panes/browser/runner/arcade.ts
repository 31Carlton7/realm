/**
 * What every game under a failed load's Reload shares: a canvas, its frame loop, the pause rules, the
 * best score, the one Sound switch, the hero's drawing and the words over a game at rest. Each game is
 * a subclass that steps its own rules (`update`) and draws them (`draw`); its rules live in a module of
 * their own, with no drawing and no clock, so the suite can hold them to numbers.
 *
 * A frame loop is outside the stylesheet's motion controls (design.md, Motion), so this re-implements
 * them: the loop runs only while a game is being played, and stops — holding its last frame — when the
 * window loses focus, the page is hidden, focus leaves the game, or the window goes quiet. Under
 * Reduce motion a game still plays when asked to, but its scenery stands still and nothing sparkles.
 */
import { colours, realmiteFromSeed, realmiteSvg, REALMITE_CSS, type PaletteId, type RealmiteSpec, type RealmiteState } from "@realm/ui";
import { nextBest, parseBest } from "./games";
import type { Palette } from "./scenery";

export type GameState = "idle" | "running" | "paused" | "over";
export type PointerKind = "down" | "move" | "up" | "leave";
export type GameShown = { state: GameState; score: number; best: number; sound: boolean };

/** One switch for every game's sound: someone who turned it on for one wants it for the next. */
const SOUND_KEY = "realm.runner.sound";

export function readStore(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function writeStore(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* a full or blocked store keeps nothing */ }
}

/** Blue hues a hero never wears: a blue hero among blue hexes is somebody else's. */
const BLUES: readonly PaletteId[] = ["sky", "realm", "iris", "teal"];
const WARMS: readonly PaletteId[] = ["rose", "apricot", "honey", "moss", "orchid", "clay"];

/** The Realmite that plays for a seed: the seed's own, recoloured from a warm hue if it came out blue. */
export function heroSpec(seed: string): RealmiteSpec {
  const spec = realmiteFromSeed(seed);
  if (!BLUES.includes(spec.palette)) return spec;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { ...spec, palette: WARMS[h % WARMS.length]! };
}

export type Sound =
  | "jump" | "shard" | "pop" | "over" | "land" | "spring" | "crumble" | "hit" | "wall" | "point" | "miss";

/** A few blips, made on the spot by an oscillator: no files, and nothing until sound is switched on. */
class Synth {
  private ctx: AudioContext | null = null;
  /** Made on the click that switches sound on, so the window lets it play. */
  prime() {
    const AC = window.AudioContext;
    if (AC && !this.ctx) this.ctx = new AC();
    void this.ctx?.resume();
  }
  play(sound: Sound) {
    this.prime();
    const ctx = this.ctx;
    if (!ctx) return;
    const tone = (from: number, to: number, dur: number, type: OscillatorType, gain: number, at = 0) => {
      const t = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t);
      osc.frequency.exponentialRampToValueAtTime(to, t + dur);
      amp.gain.setValueAtTime(gain, t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(amp).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
    };
    switch (sound) {
      case "jump": tone(330, 620, 0.12, "triangle", 0.08); break;
      case "land": tone(300, 420, 0.07, "triangle", 0.045); break;
      case "spring": tone(260, 1040, 0.22, "triangle", 0.08); tone(520, 1560, 0.16, "sine", 0.03, 0.04); break;
      case "crumble": tone(220, 110, 0.12, "sawtooth", 0.025); break;
      case "shard": tone(988, 988, 0.07, "sine", 0.06); tone(1319, 1319, 0.12, "sine", 0.05, 0.05); break;
      case "pop": tone(520, 180, 0.14, "square", 0.04); break;
      case "hit": tone(660, 520, 0.06, "square", 0.035); break;
      case "wall": tone(440, 400, 0.04, "sine", 0.03); break;
      case "point": tone(784, 784, 0.08, "triangle", 0.06); tone(1047, 1047, 0.08, "triangle", 0.06, 0.08); tone(1319, 1319, 0.16, "triangle", 0.06, 0.16); break;
      case "miss": tone(330, 220, 0.16, "triangle", 0.06); break;
      case "over": tone(392, 196, 0.22, "triangle", 0.08); tone(262, 131, 0.3, "triangle", 0.07, 0.16); break;
    }
  }
  close() { void this.ctx?.close(); this.ctx = null; }
}

const face = () => (document.documentElement.getAttribute("data-mode") === "light" ? "light" : "dark");

/** One drawing of a Realmite, as an image the canvas can stamp. */
function realmiteImage(spec: RealmiteSpec, state: RealmiteState, uid: string): HTMLImageElement {
  // The Realmite's own drawing, with its stylesheet carried inside so it paints as an image, and
  // without its bare `data-animate` (HTML, not XML: an image that kept it would not decode).
  const svg = realmiteSvg(spec, { size: 128, state, uid, face: face() })
    .replace(/ data-animate(?:="")?(?=[\s/>])/, "")
    .replace(/^<svg([^>]*)>/, `<svg$1><style>${REALMITE_CSS}</style>`);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return img;
}

/** A pose a game draws: which Realmite, in which of its states. */
export type Pose = { spec: RealmiteSpec; state: RealmiteState };

export type ArcadeViewOptions = {
  /** Picks the Realmite that plays: the same seed is always the same one. */
  seed: string;
  onChange: (shown: GameShown) => void;
};

export abstract class ArcadeView {
  state: GameState = "idle";
  best: number;
  sound: boolean;
  protected ctx: CanvasRenderingContext2D | null = null;
  protected width = 0;
  protected height = 0;
  protected dpr = 1;
  protected palette: Palette | null = null;
  /** The poses `poses()` asks for, once all have decoded; until then a game draws without them. */
  protected sprites: Record<string, HTMLImageElement> | null = null;
  private spritesAsked = false;
  /** Set once the view is let go: every game shares the one canvas, so a late callback must not paint. */
  private destroyed = false;
  private raf = 0;
  private last = 0;
  private shownScore = -1;
  private synth = new Synth();
  private reduce: MediaQueryList | null;
  private cleanups: (() => void)[] = [];

  constructor(protected canvas: HTMLCanvasElement, protected opts: ArcadeViewOptions, private bestKey: string) {
    this.best = parseBest(readStore(bestKey));
    this.sound = readStore(SOUND_KEY) === "on";
    this.reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;

    const onBlur = () => this.pause();
    const onVisible = () => { if (document.hidden) this.pause(); };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisible);
    canvas.addEventListener("blur", onBlur);
    this.cleanups.push(() => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisible);
      canvas.removeEventListener("blur", onBlur);
    });
    // The theme and the quiet switch both live on the root.
    const root = document.documentElement;
    const watch = new MutationObserver((changes) => {
      if (root.hasAttribute("data-quiet")) this.pause();
      if (!changes.some((c) => c.attributeName === "data-mode" || c.attributeName === "data-theme")) return;
      // A new face: new colours, and the hero redrawn in them (the old one stands in until it loads).
      this.palette = null;
      this.loadSprites();
      this.paint();
    });
    watch.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "data-quiet"] });
    this.cleanups.push(() => watch.disconnect());
    const onReduce = () => this.paint();
    this.reduce?.addEventListener?.("change", onReduce);
    this.cleanups.push(() => this.reduce?.removeEventListener?.("change", onReduce));
    if (typeof ResizeObserver !== "undefined") {
      const resize = new ResizeObserver(() => this.resize());
      resize.observe(canvas);
      this.cleanups.push(() => resize.disconnect());
    }
  }

  /** Lay out and say how things stand. A subclass calls it at the end of its constructor, once the
   *  round it draws exists. */
  protected ready() {
    this.resize();
    this.emit();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanups) c();
    this.synth.close();
  }

  /** Play, Pause or Resume, whichever the game is ready for. */
  toggle() {
    if (this.state === "running") this.pause();
    else if (this.state === "paused") this.resume();
    else this.start();
  }

  pause() {
    if (this.state !== "running") return;
    this.state = "paused";
    this.onPause();
    cancelAnimationFrame(this.raf);
    this.paint();
    this.emit();
  }

  setSound(on: boolean) {
    this.sound = on;
    if (on) this.synth.prime();
    writeStore(SOUND_KEY, on ? "on" : "off");
    this.emit();
  }

  /** The score the readout shows. */
  abstract score(): number;
  /** Space, a tap or Play: start a game that is not going, pick up a paused one (and, in the runner,
   *  jump in one that is). */
  abstract press(): void;
  /** Whether the game plays with this key, so its repeats are kept from scrolling the page. */
  abstract takes(key: string): boolean;
  /** A key went down or up while the game has focus. True when the game took it. */
  abstract key(key: string, down: boolean): boolean;
  /** The pointer, in client coordinates, over the canvas. */
  abstract pointer(type: PointerKind, x: number, y: number): void;
  /** A fresh round, from a fresh seed. */
  protected abstract newRound(): void;
  /** Step the rules by a frame's `dt` seconds, and react to what happened. */
  protected abstract update(dt: number): void;
  /** Draw the game as it stands; the context is cleared and set to device pixels. */
  protected abstract draw(ctx: CanvasRenderingContext2D, p: Palette): void;
  /** The Realmites the game stamps, by name. */
  protected poses(): Record<string, Pose> {
    const spec = heroSpec(this.opts.seed);
    return { run: { spec, state: "working" }, over: { spec, state: "needs-you" } };
  }
  /** Let go of anything held (a key, the pointer) when the game stops. */
  protected onPause() {}

  protected start() {
    this.newRound();
    this.state = "running";
    this.loop();
    this.emit();
  }

  protected resume() {
    this.state = "running";
    this.loop();
    this.emit();
  }

  /** The round is over: keep its score if it is the best, and hold the last frame. */
  protected finish() {
    this.state = "over";
    this.onPause();
    const best = nextBest(this.best, this.score());
    if (best !== this.best) { this.best = best; writeStore(this.bestKey, String(best)); }
    this.emit();
  }

  protected sfx(sound: Sound) { if (this.sound) this.synth.play(sound); }

  protected reduced() { return this.reduce?.matches ?? false; }

  private loop() {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const frame = (now: number) => {
      if (this.state !== "running") return;
      const dt = Math.max(0, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
      if (this.score() !== this.shownScore) this.emit();
      this.paint();
      if (this.state === "running") this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  protected emit() {
    this.shownScore = this.score();
    this.opts.onChange({ state: this.state, score: this.shownScore, best: this.best, sound: this.sound });
  }

  private resize() {
    const w = Math.round(this.canvas.clientWidth), h = Math.round(this.canvas.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    if (!w || !h || (w === this.width && h === this.height && dpr === this.dpr)) return;
    this.ctx ??= this.canvas.getContext("2d");
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.paint();
  }

  private readPalette(): Palette {
    const css = getComputedStyle(this.canvas);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    return {
      green: v("--green", "#3fb26b"), accent: v("--accent", "#4a8df8"), accentInk: v("--accent-ink", "#9cc1ff"),
      orange: v("--orange", "#e0913a"), font: css.fontFamily || "system-ui",
      red: v("--red", "#e5534b"), ink: v("--ink", "#f2f3f5"), ink2: v("--ink-2", "#a7abb3"), ink3: v("--ink-3", "#737882"),
      hero: colours(heroSpec(this.opts.seed).palette, face()),
    };
  }

  /** Draw the poses as images; they replace the ones shown once all have loaded. */
  private loadSprites() {
    const next = Object.fromEntries(Object.entries(this.poses()).map(([name, pose]) => [name, realmiteImage(pose.spec, pose.state, `game-${name}`)]));
    void Promise.all(Object.values(next).map((img) => img.decode())).then(() => { this.sprites = next; this.paint(); }, () => {});
  }

  /** Draw the game as it stands. Cheap enough to call on any change while the loop is stopped. */
  paint() {
    const ctx = this.ctx;
    if (!ctx || !this.width || this.destroyed) return;
    this.palette ??= this.readPalette();
    if (!this.spritesAsked) { this.spritesAsked = true; this.loadSprites(); }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    this.draw(ctx, this.palette);
  }

  /** The words over a game at rest, in CSS pixels: a headline, and a line or two under it. */
  protected drawTitle(ctx: CanvasRenderingContext2D, p: Palette, title: string, lines: readonly string[]) {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const cx = this.width / 2, cy = this.height * 0.3;
    ctx.font = `600 16px ${p.font}`;
    ctx.fillStyle = p.ink;
    ctx.fillText(title, cx, cy);
    ctx.font = `400 12px ${p.font}`;
    ctx.fillStyle = p.ink2;
    lines.forEach((line, i) => ctx.fillText(line, cx, cy + 22 + i * 18));
  }
}

/**
 * Stamp a Realmite standing on (x, y) — its feet on the point — `size` across, squashed or stretched
 * about its feet by `sx`/`sy`, tipped by `tilt`, and mirrored when `flip`.
 */
export function stamp(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, size: number, o: { sx?: number; sy?: number; tilt?: number; flip?: boolean } = {}) {
  ctx.save();
  ctx.translate(x, y);
  if (o.tilt) ctx.rotate(o.tilt);
  ctx.scale((o.sx ?? 1) * (o.flip ? -1 : 1), o.sy ?? 1);
  // The drawing's feet stand 58 of its 64 units down.
  ctx.drawImage(img, -size / 2, -size * (58 / 64), size, size);
  ctx.restore();
}
