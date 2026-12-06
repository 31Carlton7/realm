import type { DesignElement } from "@realm/contracts";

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

export function borderLabel(border: DesignElement["styles"]["shape"]["border"]): string {
  const widths = border.map((b) => parseFloat(b));
  const w = widths.find((n) => n > 0);
  return w === undefined ? "No border" : `${px(`${w}px`)} border`;
}
