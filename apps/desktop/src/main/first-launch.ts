import type { OpeningPalette, OpeningRect, OpeningSound } from "../renderer/src/opening/types";

type Bounds = { x: number; y: number; width: number; height: number };

/**
 * The opening: on a first launch a see-through layer over the display plays
 * the grain, the mark and the burst while Realm starts, then hands over to Realm's own window, held
 * behind it and shown only then.
 *
 * It can never trap anyone: a click or a key clears the layer at once, and it clears on a hard deadline
 * whatever its page does. It goes at once when its page dies or fails to load, when the displays
 * change, and when a notice or a failure has to be seen. Each of those shows the window as it would
 * have shown without the layer.
 */

/** The one switch that plays the opening where it is otherwise off: unpackaged, quiet or a scratch home.
 *  Set only by a check's own script (first-launch-live.mjs), on a runner. */
export const OPENING_ENV = "REALM_OPENING";
/** Written in userData when the opening ends or is skipped, so a crash halfway plays it again. */
export const PLAYED_FILE = "opening-played";

/**
 * Whether this launch plays the opening. Every live script starts Realm on a fresh scratch home, which
 * looks exactly like a first launch, so an unpackaged, quiet or scratch Realm never plays it unless its
 * script asks. Then: only a first launch, which is no played mark, no database in the home and no
 * window an earlier Realm saved. Someone updating from 3.x has both of the last two.
 */
export function openingOn(d: {
  packaged: boolean; quiet: boolean; scratch: boolean; env: Record<string, string | undefined>;
  played: boolean; homeHasDatabase: boolean; ranBefore: boolean;
}): boolean {
  const asked = d.env[OPENING_ENV] === "1";
  if (!asked && (!d.packaged || d.quiet || d.scratch)) return false;
  return !d.played && !d.homeHasDatabase && !d.ranBefore;
}

/**
 * A check's say over the layer's motion, which otherwise follows the system: GitHub's Macs have Reduce
 * Motion on, and the layer reads it before anything can attach to its page. Heard only with
 * OPENING_ENV, so nothing but a check's own run can set it.
 */
export function openingMotionAsked(env: Record<string, string | undefined>): { reduced?: "0" | "1" } {
  if (env[OPENING_ENV] !== "1") return {};
  const motion = env.REALM_OPENING_MOTION;
  return motion === "full" ? { reduced: "0" } : motion === "reduced" ? { reduced: "1" } : {};
}

/** The layer's window: frameless, see-through, over everything on its display, and allowed to make a
 *  sound with no gesture behind it. */
export const OPENING_LAYER_OPTIONS = {
  frame: false, show: false, transparent: true, hasShadow: false, roundedCorners: false, backgroundColor: "#00000000",
  resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
  skipTaskbar: true, title: "", enableLargerThanScreen: true, focusable: true,
} as const;

/** How close the first window may come to the work area's edges, in points. */
const FIRST_WINDOW_MARGIN = 24;
/**
 * Where a first launch's window opens: `size` centred in the work area, smaller where it would touch
 * the edges. Worked out before the window exists, so the mark gathers in its middle from the first
 * grain and the burst ends exactly on it.
 */
export function firstWindowPlace(area: Bounds, size: { width: number; height: number; minWidth: number; minHeight: number }): Bounds {
  const width = Math.max(size.minWidth, Math.min(size.width, area.width - 2 * FIRST_WINDOW_MARGIN));
  const height = Math.max(size.minHeight, Math.min(size.height, area.height - 2 * FIRST_WINDOW_MARGIN));
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
}

/**
 * The longest the layer may stand, from opening, if the window never becomes ready; it then clears and
 * the window shows its last frame when it is. GitHub's Macs, the slowest first starts measured, had the
 * window ready 5.6 to 12.9 s after the layer's page was up.
 */
export const OPENING_DEADLINE_MS = 15_000;
/** The longest it may stand once the window is ready and its page is up: the rest of the show and a margin. */
export const READY_DEADLINE_MS = 8_000;
/** How long main waits for the window to say its wall is on screen before letting the layer go anyway. */
export const SHOWN_WAIT_MS = 600;
/** How long the layer may take to clear and finish its sound once released. */
export const RELEASE_DEADLINE_MS = 4_000;

/** The layer as the controller needs it, so a test can stand in for the window. */
export type LayerHandle = {
  send(channel: string, payload?: unknown): void;
  loaded: Promise<void>;
  /** Let clicks through to the window under it, once it is clearing. */
  passThrough(): void;
  destroy(): void;
};

/** Realm's window, held behind the layer. */
export type HeldWindow = {
  send(channel: string, payload?: unknown): void;
  show(): void;
  /** Its content's rectangle, in the layer's CSS px. */
  rect(): OpeningRect;
};

export type OpeningDeps = {
  openLayer(sound: OpeningSound | null): LayerHandle;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
  markPlayed(): void;
  log(...parts: unknown[]): void;
};

type State = "idle" | "playing" | "handing" | "releasing";

/**
 * The opening's course in main. `start` opens the layer (a first launch); `replay` asks a window to
 * draw its wall unseen, and its `drawn` opens the layer over it (Help ▸ Play the Intro). The layer's
 * page and the window then move it on: `handover` or `skip`, `shown`, `finished`.
 */
export class Opening {
  private state: State = "idle";
  private layer: LayerHandle | null = null;
  private win: HeldWindow | null = null;
  private timer: unknown = null;
  private skipped = false;
  /** Whether the layer has gone, or is clearing, without handing over. */
  private gone = false;

  constructor(private deps: OpeningDeps) {}

  /** Whether a layer is up, or a window is waiting on one. */
  get active(): boolean { return this.state !== "idle"; }

  start(): void {
    if (this.state !== "idle") return;
    this.gone = false;
    this.open(null);
  }

  /** Ask `win` to play the intro over itself. The layer opens once its wall is drawn. */
  replay(win: HeldWindow): void {
    if (this.state !== "idle") return;
    this.gone = false;
    this.win = win;
    win.send("opening:replay");
  }

  /** The window's wall is drawn: the layer is told where and in what colours, and the show can end. */
  drawn(win: HeldWindow, palette: OpeningPalette, sound: OpeningSound): void {
    if (this.state === "idle" && this.win === win) this.open(sound);
    this.win = win;
    // The layer went early: the window shows its last frame at once.
    if (this.gone || !this.layer) { this.handTo(true); return; }
    const layer = this.layer;
    // The show's own deadline counts from the page that plays it: on a replay the layer has only just
    // been asked for, and until its page is up the longer one stands.
    void layer.loaded.then(() => {
      if (this.layer !== layer || this.state !== "playing") return;
      layer.send("opening:ready", { rect: win.rect(), palette });
      this.arm(READY_DEADLINE_MS, "the show outlasted its deadline after the window was ready");
    });
  }

  /** The layer's burst has ended in the window's rectangle. */
  handover(): void { if (this.state === "playing" && this.win) this.handTo(false); }

  /** A key or a click in the layer, or the layer's page giving up. Before the window is ready the layer
   *  clears at once and the window shows its last frame when it is. */
  skip(): void {
    if (this.state !== "playing" || this.gone) return;
    if (this.win) this.handTo(true);
    else this.clear("skipped before the window was ready");
  }

  /** `win` has painted its wall: the layer clears, gives the desktop back and finishes its sound. */
  shown(win: HeldWindow): void { if (this.win === win) this.release(); }

  private release() {
    if (this.state !== "handing" || !this.layer) return;
    this.state = "releasing";
    this.layer.passThrough();
    this.layer.send("opening:release", { skipped: this.skipped });
    this.arm(RELEASE_DEADLINE_MS, "the layer did not finish clearing");
  }

  finished(): void {
    if (this.state === "releasing") this.end();
    else if (this.gone) this.destroyLayer();
  }

  /** Get started. The mark is down already; written again in case it could not be then. */
  done(): void { this.deps.markPlayed(); }

  /**
   * Take the layer down now, for `why`, and show the window as it would have shown without it: its
   * last frame, the line and the button. A window not made yet shows that way when it is.
   */
  close(why: string): void {
    if (this.state === "idle") return;
    this.deps.log(`[opening] closed: ${why}`);
    if (this.state === "playing") {
      this.gone = true;
      this.destroyLayer();
      if (this.win) this.handTo(true);
      return;
    }
    this.end();
  }

  private open(sound: OpeningSound | null) {
    this.state = "playing";
    this.skipped = false;
    this.layer = this.deps.openLayer(sound);
    this.arm(OPENING_DEADLINE_MS, "", () => this.clear("the window was not ready in time"));
  }

  /**
   * Clear the layer the way it clears for a skip, before the window is ready: the dim and the mark go
   * and the sound stops within its usual exit time, and clicks reach what is under it at once. The
   * window, when it is ready, shows its last frame. Not counted as played until Get started.
   */
  private clear(why: string) {
    const layer = this.layer;
    if (!layer) return;
    this.deps.log(`[opening] cleared: ${why}`);
    this.gone = true;
    layer.passThrough();
    layer.send("opening:release", { skipped: true });
    this.arm(RELEASE_DEADLINE_MS, "the layer did not finish clearing");
  }

  /** Show the window and tell it to play its part. Counted as played only when the show got there,
   *  by its end or a skip; a layer that went early plays again next launch. */
  private handTo(skipped: boolean) {
    const win = this.win;
    if (!win) return;
    if (!this.gone) this.deps.markPlayed();
    this.skipped = skipped;
    win.send("opening:handed", { skipped });
    win.show();
    if (!this.layer) { this.end(); return; }
    // Already clearing: it finishes as it was, and is not released twice.
    if (this.gone) { this.state = "releasing"; return; }
    this.state = "handing";
    this.arm(SHOWN_WAIT_MS, "", () => this.release());
  }

  private arm(ms: number, why: string, then: () => void = () => this.close(why)) {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => { this.timer = null; then(); }, ms);
  }

  private destroyLayer() {
    if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null; }
    const layer = this.layer;
    this.layer = null;
    layer?.destroy();
  }

  private end() {
    this.destroyLayer();
    this.state = "idle";
    this.win = null;
    this.gone = false;
  }
}
