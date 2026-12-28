import { css, luminance, parseOklch, srgb, srgbLuminance, type Oklch } from "@realm/contracts";
import type { AccentFill } from "./accent-fill";

const share = (alpha: number): string => `${+(Number(alpha.toFixed(3)) * 100).toFixed(1)}%`;

/** Ink overlays are shared by both theme derivations. Codex keeps its measured light ramp. Each fill
 *  also states its alpha as a share of the ink, which tokens/colour.css mixes into the canvas for the
 *  solid fill a surface takes over a wallpaper. */
export function neutralOverlays(ink: Oklch, alpha: readonly [number, number, number, number, number], scale = 1) {
  const [fill1, fill2, fill3, line, strong] = alpha;
  return {
    "--fill-1": css(ink, fill1 * scale),
    "--fill-2": css(ink, fill2 * scale),
    "--fill-3": css(ink, fill3 * scale),
    "--fill-1-mix": share(fill1 * scale),
    "--fill-2-mix": share(fill2 * scale),
    "--fill-3-mix": share(fill3 * scale),
    "--line": css(ink, line * scale),
    "--line-strong": css(ink, strong * scale),
  };
}

export function accentProperties({ label, fill, hover, press }: AccentFill) {
  return {
    "--on-accent": css(label),
    "--accent-fill": css(fill),
    "--accent-hover-delta": (hover.l - fill.l).toFixed(3),
    "--accent-press-delta": (press.l - fill.l).toFixed(3),
  };
}

const blend = (under: readonly number[], fill: string): number[] => {
  const alpha = Number(/\/ ([\d.]+)\)/.exec(fill)?.[1] ?? 1);
  const overlay = srgb(parseOklch(fill));
  return under.map((channel, i) => channel * (1 - alpha) + overlay[i]! * alpha);
};

/** An ink's contrast on a ground with fills laid over it, in the order they are painted. */
export function stackedContrast(ink: Oklch, ground: string, fills: readonly string[]): number {
  const fg = luminance(ink);
  const bg = srgbLuminance(fills.reduce(blend, srgb(parseOklch(ground))));
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}

function colourLuminance(value: string, canvas: string): number {
  const colour = parseOklch(value);
  if (!value.includes("/")) return luminance(colour);
  return srgbLuminance(blend(srgb(parseOklch(canvas)), value));
}

export function paletteContrast(ink: Oklch, value: string, canvas: string): number {
  const fg = luminance(ink);
  const bg = colourLuminance(value, canvas);
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}
