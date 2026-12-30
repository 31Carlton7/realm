import waveDark from "../assets/hero-backdrops/wave-dark.jpg";
import waveLight from "../assets/hero-backdrops/wave-light.jpg";
import { THREAD_LOOK, WallRenderer, wallLevels, wallSample, wallTones } from "../panes/session/wall-gl";
import type { Rgb } from "./timeline";

/** The theme's colours the wall is toned from, 0..1, as `readPalette` reads them. */
export type WallPalette = { ground: Rgb; ink: Rgb; accent: Rgb; dark: boolean };

/** The width the picture is sampled at for its levels, as WallBackdrop samples it. */
const LEVELS_WIDTH = 480;

const decoded = new Map<string, Promise<HTMLImageElement>>();
function decode(url: string): Promise<HTMLImageElement> {
  let hit = decoded.get(url);
  if (!hit) {
    hit = (async () => { const img = new Image(); img.src = url; await img.decode(); return img; })();
    decoded.set(url, hit);
  }
  return hit;
}

/** The wall's dot tone for a palette, 0..1: where a grain ends as it becomes the wall. */
export function wallFar(p: WallPalette): Rgb {
  const look = THREAD_LOOK[p.dark ? "dark" : "light"];
  return wallTones(p.ground, p.ink, look.lift).far.map((v) => v / 255) as Rgb;
}

/**
 * The wall the opening ends on, drawn into `canvas` at `w` × `h` CSS px: the default picture, through
 * the wall's own dither at one CSS px a cell, in the theme's tones, still. The layer draws it into the
 * window's rectangle and the window draws it full size, through this one function, so the handover
 * moves not a single cell.
 */
export async function drawOpeningWall(canvas: HTMLCanvasElement, w: number, h: number, dpr: number, palette: WallPalette): Promise<void> {
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  canvas.width = W;
  canvas.height = H;
  canvas.style.width = `${W / dpr}px`;
  canvas.style.height = `${H / dpr}px`;
  const img = await decode(palette.dark ? waveDark : waveLight);
  // Made here first, keeping its buffer, so the one still frame can be read back and compared; the
  // renderer is then handed this same context.
  canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  const r = new WallRenderer(canvas);
  r.use(img);
  const look = THREAD_LOOK[palette.dark ? "dark" : "light"];
  const levels = wallLevels(wallSample(img, LEVELS_WIDTH, Math.max(1, Math.round((LEVELS_WIDTH * H) / W))));
  r.draw(look, wallTones(palette.ground, palette.ink, look.lift), levels, dpr, 0, { w: W, h: H });
}
