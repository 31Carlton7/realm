import { THREAD_LOOK } from "../panes/session/wall-gl";
import { GrainRenderer } from "./grain-gl";
import { markCells } from "./mark-cells";
import { drawOpeningWall, wallFar } from "./opening-wall";
import { DIM_ALPHA, MARK_PLANES, frameAt, layoutGrains, makeFrame, revealInset, stillFrameAt, type Frame, type Grains, type Stage, type Tones } from "./timeline";
import type { OpeningPalette, OpeningRect } from "./types";

/** The Mac's window corner (design.md, `--r-frame`): the wall in the layer is cut to it, as the window is. */
export const WINDOW_CORNER = 16;

/**
 * The opening drawn into `host`, which fills the layer (or, on Linux, the window): the dim, the wall in
 * the window's rectangle, revealed from the mark's centre, and the grains over both. `render` draws the
 * frame at `t`; everything it needs is made before the first frame. `expected` is where the window will
 * be, when that is known before the window is.
 */
export type OpeningStage = {
  render(t: number, alive?: number): Frame;
  /** Reduce Motion's frame: the dim, then the wall fading in. */
  renderStill(t: number, readyAt: number | null): Frame;
  /** The window's rectangle and colours: the wall is drawn there, and the burst aims at its edges. */
  ready(rect: OpeningRect, palette: OpeningPalette, t: number): Promise<void>;
  /** The grain's colour before it lands; the clip's, which draws a theme this page cannot load. */
  setAccent(accent: [number, number, number]): void;
  /** The window is showing its wall: clear the wall, hole the dim round the window, and fade the dim. */
  release(fadeMs: number): Promise<void>;
  /** The release at one moment, for the clip: the dim round the window at `alpha` of its depth. */
  releasedAt(alpha: number): void;
  destroy(): void;
};

export async function createStage(host: HTMLElement, accent: [number, number, number], expected: OpeningRect | null = null, seed = 1): Promise<OpeningStage> {
  const doc = host.ownerDocument;
  const screen = { w: host.clientWidth, h: host.clientHeight };
  const dpr = Math.min(doc.defaultView?.devicePixelRatio || 1, 2);
  const cell = THREAD_LOOK.dark.cell;
  const dim = doc.createElement("div");
  dim.className = "opening-dim";
  const wall = doc.createElement("canvas");
  wall.className = "opening-wall";
  wall.hidden = true;
  const grain = doc.createElement("canvas");
  grain.className = "opening-grain";
  grain.width = Math.round(screen.w * dpr);
  grain.height = Math.round(screen.h * dpr);
  host.append(dim, wall, grain);

  const mark = await markCells();
  const stage: Stage = { screen, cell, window: expected, mark, seed };
  let grains: Grains = layoutGrains(stage);
  let frame = makeFrame(grains);
  const tones: Tones = { accent, planes: MARK_PLANES, far: accent };
  const renderer = new GrainRenderer(grain, grains.n);
  let rect: OpeningRect | null = null;

  const paintDim = (f: Frame) => { dim.style.opacity = String(f.dim / DIM_ALPHA); };
  const paintWall = (f: Frame) => {
    if (!rect) return;
    wall.hidden = f.wall <= 0 || f.reveal <= 0;
    wall.style.opacity = String(f.wall);
    if (f.reveal === 1) { wall.style.clipPath = "none"; return; }
    const at = revealInset(f.reveal, rect, f.cx, f.cy, WINDOW_CORNER);
    wall.style.clipPath = `inset(${at.top}px ${at.right}px ${at.bottom}px ${at.left}px round ${at.radius}px)`;
  };

  return {
    render(t, alive = t) {
      frameAt(t, grains, tones, frame, alive);
      paintDim(frame);
      paintWall(frame);
      renderer.draw(frame, screen, cell);
      return frame;
    },
    renderStill(t, readyAt) {
      stillFrameAt(t, readyAt, frame);
      paintDim(frame);
      paintWall(frame);
      renderer.draw(frame, screen, cell);
      return frame;
    },
    async ready(r, palette, t) {
      rect = r;
      Object.assign(wall.style, { left: `${r.x}px`, top: `${r.y}px`, borderRadius: `${WINDOW_CORNER}px` });
      await drawOpeningWall(wall, r.w, r.h, dpr, palette);
      tones.far = wallFar(palette);
      // Known before a grain has left: the mark centres on the window. Known later: only the burst is
      // aimed, so no landed grain moves.
      if (t < 600) { stage.window = r; grains = layoutGrains(stage); frame = makeFrame(grains); }
      else { stage.window = r; const aimed = layoutGrains(stage); grains.ex.set(aimed.ex); grains.ey.set(aimed.ey); }
    },
    setAccent(a) { tones.accent = a; },
    async release(fadeMs) {
      hole();
      dim.style.transition = `opacity ${fadeMs}ms ease-out`;
      dim.style.opacity = "0";
      await new Promise((r) => setTimeout(r, fadeMs));
    },
    releasedAt(alpha) { hole(); dim.style.opacity = String(alpha); },
    destroy() { renderer.destroy(); dim.remove(); wall.remove(); grain.remove(); },
  };

  /** The dim holed round the window, which keeps darkening the desktop and none of the window. */
  function hole() {
    if (rect) {
      dim.style.background = "transparent";
      Object.assign(dim.style, { inset: "auto", left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px`,
        borderRadius: `${WINDOW_CORNER}px`, boxShadow: `0 0 0 100vmax rgb(0 0 0 / ${DIM_ALPHA})` });
    }
    wall.hidden = true;
    grain.hidden = true;
  }
}
