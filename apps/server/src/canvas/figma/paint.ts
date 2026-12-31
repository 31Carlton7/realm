import type { FigmaColor, FigmaEffect, FigmaNode, FigmaPaint } from "./types";

/**
 * Figma's paints, strokes and effects as CSS. Each rule here was found by drawing a real kit and
 * comparing with Figma's own PNGs (spike X5); the comments say what went wrong without it.
 */

export type Css = Record<string, string>;

export const px = (v: number): string => `${Number.isFinite(v) ? +v.toFixed(3) : 0}px`;
export const isVisible = (p: { visible?: boolean }): boolean => p.visible !== false;
const unit = (v: number | undefined): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v!)) : 1);

export function rgba(color: FigmaColor | undefined, extraOpacity = 1): string {
  const c = (v: number) => Math.round(unit(v) * 255);
  const a = unit(color?.a) * unit(extraOpacity);
  const [r, g, b] = color ? [c(color.r), c(color.g), c(color.b)] : [0, 0, 0];
  return a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${+a.toFixed(4)})`;
}

/**
 * Figma's gradient handles p0, p1, p2 sit in the node's unit square and make an affine frame: colour
 * runs along p0 to p1 and stays the same along p0 to p2. Stretched to the node's size that is still a
 * linear gradient, but not one at right angles to p0 to p1 in pixels, so t(x, y) is solved in pixels
 * and the stops are placed along CSS's own gradient line. (A 4 by 154 bar's gradient ran along it,
 * not across, when read as an angle.)
 */
export function linearGradient(paint: FigmaPaint, w: number, h: number): string | null {
  const [p0, p1, p2] = paint.gradientHandlePositions ?? [];
  const stops = paint.gradientStops ?? [];
  if (!p0 || !p1 || !p2 || !stops.length) return null;
  const a = { x: (p1.x - p0.x) * w, y: (p1.y - p0.y) * h };
  const b = { x: (p2.x - p0.x) * w, y: (p2.y - p0.y) * h };
  const cross = a.x * b.y - a.y * b.x;
  if (!cross) return null;
  const grad = { x: b.y / cross, y: -b.x / cross };
  const gLen = Math.hypot(grad.x, grad.y);
  const angle = Math.atan2(grad.x, -grad.y);
  const len = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
  const tCentre = (w / 2 - p0.x * w) * grad.x + (h / 2 - p0.y * h) * grad.y;
  const at = (t: number) => 0.5 + (t - tCentre) / (len * gLen);
  const list = stops.map((s) => `${rgba(s.color, paint.opacity ?? 1)} ${+(at(s.position) * 100).toFixed(2)}%`);
  return `linear-gradient(${+((angle * 180) / Math.PI).toFixed(2)}deg, ${list.join(", ")})`;
}

export function radialGradient(paint: FigmaPaint, w: number, h: number): string | null {
  const [p0, p1, p2] = paint.gradientHandlePositions ?? [];
  const stops = paint.gradientStops ?? [];
  if (!p0 || !p1 || !p2 || !stops.length) return null;
  const rx = Math.hypot((p1.x - p0.x) * w, (p1.y - p0.y) * h);
  const ry = Math.hypot((p2.x - p0.x) * w, (p2.y - p0.y) * h);
  const list = stops.map((s) => `${rgba(s.color, paint.opacity ?? 1)} ${+(s.position * 100).toFixed(2)}%`);
  return `radial-gradient(${px(rx)} ${px(ry)} at ${px(p0.x * w)} ${px(p0.y * h)}, ${list.join(", ")})`;
}

export type Layer = { image: string; size?: string; position?: string; repeat?: string };

/**
 * An image fill. A cropped one (`CROP` from the plugin, `STRETCH` from the REST API) carries the
 * transform from the node's unit square into the picture's: its scale is how much of the picture
 * shows, so the picture is drawn that much larger and moved back by its offset.
 */
export function imageLayer(paint: FigmaPaint, url: string, w: number, h: number, notes: Set<string>): Layer {
  if ((paint.opacity ?? 1) < 1) notes.add("An image fill's opacity is left out: CSS has no opacity for one background layer.");
  const mode = paint.scaleMode ?? "FILL";
  if (mode === "CROP" || mode === "STRETCH") {
    const [row0, row1] = paint.imageTransform ?? [];
    const [sx, kx, tx] = row0 ?? [1, 0, 0];
    const [ky, sy, ty] = row1 ?? [0, 1, 0];
    if (kx || ky) notes.add("A cropped image's rotation is left out.");
    if (sx && sy) {
      return {
        image: `url(${url})`, repeat: "no-repeat",
        size: `${px(w / sx)} ${px(h / sy)}`, position: `${px((-(tx ?? 0) * w) / sx)} ${px((-(ty ?? 0) * h) / sy)}`,
      };
    }
  }
  if (mode === "TILE") {
    if (paint.scalingFactor && paint.scalingFactor !== 1) notes.add("A tiled image is drawn at its own size, not Figma's tile scale.");
    return { image: `url(${url})`, repeat: "repeat", size: "auto", position: "0 0" };
  }
  return { image: `url(${url})`, repeat: "no-repeat", size: mode === "FIT" ? "contain" : "cover", position: "center" };
}

export function layersCss(layers: Layer[]): Css {
  if (!layers.length) return {};
  return {
    "background-image": layers.map((l) => l.image).join(", "),
    "background-size": layers.map((l) => l.size ?? "auto").join(", "),
    "background-position": layers.map((l) => l.position ?? "center").join(", "),
    "background-repeat": layers.map((l) => l.repeat ?? "no-repeat").join(", "),
  };
}

const solid = (color: string) => `linear-gradient(${color}, ${color})`;
export const solidLayer = (color: string): Layer => ({ image: solid(color) });

const strokePaint = (node: FigmaNode): FigmaPaint | undefined => (node.strokes ?? []).filter(isVisible).at(-1);
const strokeAlign = (node: FigmaNode): string => node.strokeAlign ?? "INSIDE";
const sideWeights = (node: FigmaNode) => node.individualStrokeWeights
  ?? { top: node.strokeWeight ?? 1, right: node.strokeWeight ?? 1, bottom: node.strokeWeight ?? 1, left: node.strokeWeight ?? 1 };

/** Figma paints a node's stroke above its children; a box-shadow paints below them. */
export const strokeAboveChildren = (node: FigmaNode): boolean => (node.children ?? []).some(isVisible);

/**
 * The stroke as box-shadows: the outside part always, the inside part only when no child could cover
 * it. A clipping frame cuts its own overlay, so the outside part stays a shadow (the glass badge's
 * outside stroke vanished as an overlay).
 */
export function strokeShadows(node: FigmaNode, color: string | null): string[] {
  const paint = strokePaint(node);
  if (!paint || paint.type !== "SOLID" || !color) return [];
  const align = strokeAlign(node);
  const overlay = strokeAboveChildren(node);
  const out: string[] = [];
  if (node.individualStrokeWeights) {
    const s = node.individualStrokeWeights;
    const inside = overlay ? 0 : { INSIDE: 1, CENTER: 0.5, OUTSIDE: 0 }[align] ?? 1;
    const outside = { INSIDE: 0, CENTER: 0.5, OUTSIDE: 1 }[align] ?? 0;
    // An inset shadow moves in from a side; an outside one is the box moved out past it.
    for (const [share, kind] of [[inside, "inset "], [-outside, ""]] as const) {
      if (!share) continue;
      if (s.top) out.push(`${kind}0 ${px(s.top * share)} 0 0 ${color}`);
      if (s.bottom) out.push(`${kind}0 ${px(-s.bottom * share)} 0 0 ${color}`);
      if (s.left) out.push(`${kind}${px(s.left * share)} 0 0 0 ${color}`);
      if (s.right) out.push(`${kind}${px(-s.right * share)} 0 0 0 ${color}`);
    }
    return out;
  }
  const w = node.strokeWeight ?? 1;
  const inner = { INSIDE: w, CENTER: w / 2, OUTSIDE: 0 }[align] ?? w;
  const outer = { INSIDE: 0, CENTER: w / 2, OUTSIDE: w }[align] ?? 0;
  if (inner && !overlay) out.push(`inset 0 0 0 ${px(inner)} ${color}`);
  if (outer) out.push(`0 0 0 ${px(outer)} ${color}`);
  return out;
}

/**
 * The stroke as an element painted last, above the children: the inside part of a solid stroke on a
 * node with children, or the whole of a gradient stroke, which no box-shadow can draw. It is painted
 * with the stroke and masked to a ring as wide as each side's stroke, and inherits the corner radius
 * (`border-image` squared the button's corners).
 */
export function strokeOverlayCss(node: FigmaNode, color: string | null, w: number, h: number, notes: Set<string>): Css | null {
  const paint = strokePaint(node);
  if (!paint) return null;
  if (paint.type === "SOLID" && !strokeAboveChildren(node)) return null;
  if (paint.type !== "SOLID" && paint.type !== "GRADIENT_LINEAR" && paint.type !== "GRADIENT_RADIAL") {
    notes.add(`A ${paint.type.toLowerCase()} stroke is left out.`);
    return null;
  }
  const align = strokeAlign(node);
  const isSolid = paint.type === "SOLID";
  const inside = isSolid ? ({ INSIDE: 1, CENTER: 0.5, OUTSIDE: 0 }[align] ?? 1) : 1;
  if (!inside) return null;
  const out = isSolid ? 0 : ({ INSIDE: 0, CENTER: 0.5, OUTSIDE: 1 }[align] ?? 0);
  const all = sideWeights(node);
  const s = { top: all.top * inside, right: all.right * inside, bottom: all.bottom * inside, left: all.left * inside };
  const image = isSolid ? (color ? solid(color) : null)
    : paint.type === "GRADIENT_LINEAR" ? linearGradient(paint, w, h) : radialGradient(paint, w, h);
  if (!image) return null;
  const ring = "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)";
  return {
    position: "absolute", "pointer-events": "none", "box-sizing": "border-box", "border-radius": "inherit",
    top: px(-s.top * out), right: px(-s.right * out), bottom: px(-s.bottom * out), left: px(-s.left * out),
    padding: [s.top, s.right, s.bottom, s.left].map(px).join(" "),
    "background-image": image,
    "-webkit-mask": ring, "-webkit-mask-composite": "xor", mask: ring, "mask-composite": "exclude",
  };
}

/** Whether `strokeOverlayCss` paints past the node's box, where the node's own clip would cut it. */
export function strokeReachesOut(node: FigmaNode): boolean {
  const paint = strokePaint(node);
  return !!paint && paint.type !== "SOLID" && strokeAlign(node) !== "INSIDE";
}

/**
 * Shadows and blurs. A node with no paint of its own casts the shadow of what it holds, as Figma does,
 * so its shadow is `filter: drop-shadow`, which has no spread.
 */
export function effectsCss(effects: FigmaEffect[], hasOwnPaint: boolean, notes: Set<string>): { shadows: string[]; filter: string[]; backdrop?: string } {
  const shadows: string[] = [];
  const filter: string[] = [];
  let backdrop: string | undefined;
  for (const e of effects.filter(isVisible)) {
    const color = rgba(e.color);
    const o = e.offset ?? { x: 0, y: 0 };
    const r = e.radius ?? 0;
    if (e.type === "DROP_SHADOW") {
      if (hasOwnPaint) shadows.push(`${px(o.x)} ${px(o.y)} ${px(r)} ${px(e.spread ?? 0)} ${color}`);
      else filter.push(`drop-shadow(${px(o.x)} ${px(o.y)} ${px(r / 2)} ${color})`);
    } else if (e.type === "INNER_SHADOW") {
      shadows.push(`inset ${px(o.x)} ${px(o.y)} ${px(r)} ${px(e.spread ?? 0)} ${color}`);
    } else if (e.type === "LAYER_BLUR") {
      filter.push(`blur(${px(r / 2)})`);
    } else if (e.type === "BACKGROUND_BLUR") {
      backdrop = `blur(${px(r / 2)})`;
    } else {
      notes.add(`A ${e.type.toLowerCase().replace(/_/g, " ")} effect is left out.`);
    }
  }
  // Figma lists effects bottom first; CSS lists the top shadow first.
  return { shadows: shadows.reverse(), filter, backdrop };
}

export function radiusCss(node: FigmaNode): Css {
  if (node.type === "ELLIPSE") return { "border-radius": "50%" };
  const r = node.rectangleCornerRadii;
  if (r && r.length === 4 && r.some((v) => v)) return { "border-radius": r.map(px).join(" ") };
  if (node.cornerRadius) return { "border-radius": px(node.cornerRadius) };
  return {};
}

export const CSS_BLEND: Record<string, string> = {
  PASS_THROUGH: "normal", NORMAL: "normal", MULTIPLY: "multiply", SCREEN: "screen", OVERLAY: "overlay",
  DARKEN: "darken", LIGHTEN: "lighten", COLOR_DODGE: "color-dodge", COLOR_BURN: "color-burn",
  HARD_LIGHT: "hard-light", SOFT_LIGHT: "soft-light", DIFFERENCE: "difference", EXCLUSION: "exclusion",
  HUE: "hue", SATURATION: "saturation", COLOR: "color", LUMINOSITY: "luminosity",
};
