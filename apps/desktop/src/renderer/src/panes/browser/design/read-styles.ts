import type { DesignEdit, DesignElement } from "@realm/contracts";

export const WEIGHTS: Record<string, string> = {
  "100": "Thin", "200": "Extra light", "300": "Light", "400": "Regular", "500": "Medium",
  "600": "Semibold", "700": "Bold", "800": "Extra bold", "900": "Black",
};

/** `rgb(47, 107, 223)` → `2F6BDF`; null for a colour with no alpha to show (transparent). */
export function hexOf(css: string): string | null {
  const m = css.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  if (alpha === 0) return null;
  return [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** A computed length as the bare number the mock shows: `15px` → `15`, `normal` stays. */
export function px(css: string): string {
  const n = parseFloat(css);
  return Number.isFinite(n) && /px$/.test(css) ? String(Math.round(n * 10) / 10) : css;
}

/** The computed `padding` shorthand as vertical and horizontal: two numbers when the sides agree. */
export function paddingVH(padding: string): { v: string; h: string } {
  const sides = padding.split(/\s+/).filter(Boolean).map(px);
  const [t = "0", r = t, b = t, l = r] = sides;
  return { v: t === b ? t : `${t} ${b}`, h: r === l ? r : `${r} ${l}` };
}

export function firstFont(family: string): string {
  return (family.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

export function weightName(weight: string): string {
  return WEIGHTS[weight] ?? weight;
}

/** What a person calls the element: the mock's "Button", "Heading", not the tag. */
/** "button" and "#trial" read as "Button"; the chip shows the selector's last step, led by its tag. */
export function elementName(selector: string, tagName?: string): { name: string; tag: string } {
  const step = (selector.split(" > ").pop() ?? selector).replace(/:nth-of-type\(\d+\)/, "");
  const tag = tagName && /^[#.[]/.test(step) ? tagName + step : step;
  const bare = /^[a-z][a-z0-9-]*/i.exec(tag)?.[0].toLowerCase() ?? "element";
  const names: Record<string, string> = { a: "Link", button: "Button", p: "Text", img: "Image", ul: "List", li: "List item", nav: "Navigation", section: "Section", span: "Text", input: "Input" };
  const name = /^h[1-6]$/.test(bare) ? "Heading" : names[bare] ?? (bare === "element" ? "Element" : bare.charAt(0).toUpperCase() + bare.slice(1));
  return { name, tag };
}

export function radiusLabel(radius: string, rect: DesignElement["rect"]): string {
  const n = parseFloat(radius);
  if (!Number.isFinite(n)) return radius;
  return n >= Math.min(rect.w, rect.h) / 2 && n > 0 ? "Full" : px(radius);
}

/** The first side that draws a border (else the top), from computed shorthands like `1px solid rgb(…)`.
 *  `width` is "0" for an element with no border. */
export function borderOf(border: DesignElement["styles"]["shape"]["border"]): { width: string; style: string; colour: string | null } {
  const side = border.find((b) => parseFloat(b) > 0) ?? border[0];
  const [, width = "0px", style = "none", colour = ""] = /^(\S+)\s+(\S+)\s*(.*)$/.exec(side) ?? [];
  return { width: parseFloat(width) > 0 ? px(width) : "0", style, colour: hexOf(colour) };
}

/** A border width typed in. On an element whose border style draws nothing, a width also sets it solid,
 *  or the width would change nothing on the page. */
export function borderWidthEdits(typed: string, style: string): DesignEdit[] | null {
  if (!/^\d+(\.\d+)?$/.test(typed)) return null;
  const edits: DesignEdit[] = [{ prop: "border-width", value: `${typed}px` }];
  if (parseFloat(typed) > 0 && /^(none|hidden)$/.test(style)) edits.push({ prop: "border-style", value: "solid" });
  return edits;
}

/** Letter spacing as the bare number of pixels; `normal` is none. */
export function trackingPx(tracking: string): string {
  return tracking === "normal" ? "0" : px(tracking);
}

export type TextAlign = "left" | "center" | "right" | "justify";
export const TEXT_ALIGNS: TextAlign[] = ["left", "center", "right", "justify"];

/** Computed `text-align` as one of the four the inspector offers; `start` reads as left. */
export function textAlignOf(align = "start"): TextAlign {
  if (/center$/.test(align)) return "center";
  if (/^(end|right|-webkit-right)$/.test(align)) return "right";
  if (align.startsWith("justify")) return "justify";
  return "left";
}

/** Computed opacity as a whole percentage. */
export function opacityPercent(opacity = "1"): string {
  const n = parseFloat(opacity);
  return String(Math.round((Number.isFinite(n) ? n : 1) * 100));
}

export function opacityEdits(typed: string): DesignEdit[] | null {
  if (!/^\d+(\.\d+)?$/.test(typed) || parseFloat(typed) > 100) return null;
  return [{ prop: "opacity", value: String(parseFloat(typed) / 100) }];
}

export type Layout = NonNullable<DesignElement["styles"]["layout"]>;
export type Direction = "none" | "row" | "column" | "wrap";
export const DIRECTIONS: Direction[] = ["none", "row", "column", "wrap"];

/** A size typed into W or H: a number of pixels, `fill` or `hug`. */
export function sizeEdits(prop: "width" | "height", typed: string): DesignEdit[] | null {
  if (/^fill$/i.test(typed)) return [{ prop, value: "100%" }];
  if (/^hug$/i.test(typed)) return [{ prop, value: "fit-content" }];
  return /^\d+(\.\d+)?$/.test(typed) ? [{ prop, value: `${typed}px` }] : null;
}

export function directionOf(layout: Layout): Direction {
  if (!/(^|-)flex$/.test(layout.display)) return "none";
  if (layout.direction.startsWith("column")) return "column";
  return layout.wrap && layout.wrap !== "nowrap" ? "wrap" : "row";
}

/** Row, column and wrap make the element a flex container (inline when it was inline); none puts back
 *  the display it had, or a block when it was already flex. */
export function directionEdits(direction: Direction, display: string): DesignEdit[] {
  if (direction === "none") return [{ prop: "display", value: /(^|-)flex$/.test(display) ? "block" : display }];
  return [
    { prop: "display", value: display.startsWith("inline") ? "inline-flex" : "flex" },
    { prop: "flex-direction", value: direction === "column" ? "column" : "row" },
    { prop: "flex-wrap", value: direction === "wrap" ? "wrap" : "nowrap" },
  ];
}

const PLACES = ["flex-start", "center", "flex-end"] as const;
const placeOf = (value: string): number | null =>
  /^(normal|stretch|start|flex-start|left|self-start|baseline)$/.test(value) ? 0
    : value === "center" ? 1
      : /^(end|flex-end|right|self-end)$/.test(value) ? 2 : null;

/** The alignment grid's dot for a flex container, counted across then down from the top left: the main
 *  axis runs across in a row and down in a column. Null when the content is spread (`space-between`). */
export function alignCell(layout: Layout, direction: Direction): number | null {
  const main = placeOf(layout.justify), cross = placeOf(layout.align);
  if (main === null || cross === null) return null;
  return direction === "column" ? main * 3 + cross : cross * 3 + main;
}

export function alignEdits(cell: number, direction: Direction): DesignEdit[] {
  const across = PLACES[cell % 3]!, down = PLACES[Math.floor(cell / 3)]!;
  return direction === "column"
    ? [{ prop: "justify-content", value: down }, { prop: "align-items", value: across }]
    : [{ prop: "justify-content", value: across }, { prop: "align-items", value: down }];
}
