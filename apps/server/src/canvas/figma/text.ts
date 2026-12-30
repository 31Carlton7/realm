import { fontFamily } from "./names";
import { isVisible, linearGradient, px, rgba, type Css } from "./paint";
import type { FigmaNode, FigmaPaint, FigmaTypeStyle } from "./types";

const TEXT_CASE: Record<string, [string, string]> = {
  UPPER: ["text-transform", "uppercase"], LOWER: ["text-transform", "lowercase"], TITLE: ["text-transform", "capitalize"],
  SMALL_CAPS: ["font-variant-caps", "small-caps"], SMALL_CAPS_FORCED: ["font-variant-caps", "all-small-caps"],
};
const TEXT_DECORATION: Record<string, string> = { UNDERLINE: "underline", STRIKETHROUGH: "line-through" };
const TEXT_ALIGN: Record<string, string> = { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" };

/** The families a text node draws with: its own and those of its styled runs. */
export function textFamilies(node: FigmaNode): string[] {
  const out = new Set<string>();
  if (node.style?.fontFamily) out.add(node.style.fontFamily);
  for (const s of Object.values(node.styleOverrideTable ?? {})) if (s.fontFamily) out.add(s.fontFamily);
  return [...out];
}

/** The type of one style: family, weight, size, spacing, line height, case, decoration, features, colour. */
export function typeCss(style: FigmaTypeStyle, fills: FigmaPaint[] | undefined, color: string | null, notes: Set<string>): Css {
  const css: Css = {};
  if (style.fontFamily) css["font-family"] = `${fontFamily(style.fontFamily)}, sans-serif`;
  if (style.fontWeight) css["font-weight"] = String(Math.round(style.fontWeight));
  if (style.italic) css["font-style"] = "italic";
  if (style.fontSize) css["font-size"] = px(style.fontSize);
  if (style.letterSpacing) css["letter-spacing"] = px(style.letterSpacing);
  // Figma lays text on whole-pixel lines: 160% of 14 px reports 22.4 but each line is 22.
  if (style.lineHeightPx && style.lineHeightUnit !== "INTRINSIC_%") css["line-height"] = px(Math.round(style.lineHeightPx));
  const textCase = style.textCase ? TEXT_CASE[style.textCase] : undefined;
  if (textCase) css[textCase[0]] = textCase[1];
  const decoration = style.textDecoration ? TEXT_DECORATION[style.textDecoration] : undefined;
  if (decoration) css["text-decoration"] = decoration;
  const features = Object.entries(style.opentypeFlags ?? {}).filter(([tag]) => /^[A-Za-z0-9]{4}$/.test(tag));
  if (features.length) css["font-feature-settings"] = features.map(([tag, on]) => `'${tag.toLowerCase()}' ${Math.round(on) || 0}`).join(", ");
  const paint = (fills ?? []).filter(isVisible).at(-1);
  if (paint?.type === "SOLID") css.color = color ?? rgba(paint.color, paint.opacity ?? 1);
  else if (paint) {
    const gradient = paint.type === "GRADIENT_LINEAR" ? linearGradient(paint, 100, 20) : null;
    if (gradient) {
      notes.add("Gradient text is drawn across each line's box, not Figma's text box.");
      Object.assign(css, { "background-image": gradient, "-webkit-background-clip": "text", "background-clip": "text", color: "transparent" });
    } else notes.add(`Text painted with ${paint.type.toLowerCase()} is drawn in the default colour.`);
  }
  return css;
}

/** The text box's own CSS: alignment, wrapping, vertical alignment and truncation. */
export function textBoxCss(node: FigmaNode): Css {
  const s = node.style ?? {};
  const css: Css = {
    "text-align": TEXT_ALIGN[s.textAlignHorizontal ?? "LEFT"] ?? "left",
    "white-space": s.textAutoResize === "WIDTH_AND_HEIGHT" ? "pre" : "pre-wrap",
  };
  if (s.textAlignVertical && s.textAlignVertical !== "TOP") {
    Object.assign(css, { display: "flex", "flex-direction": "column", "justify-content": s.textAlignVertical === "CENTER" ? "center" : "flex-end" });
  }
  if (s.textTruncation === "ENDING") Object.assign(css, { overflow: "hidden", "text-overflow": "ellipsis" });
  return css;
}

export type Run = { style: number; from: number; to: number };

/** `characterStyleOverrides` gives a style id per UTF-16 unit, 0 for the node's own; runs of one id are one span. */
export function runsOf(node: FigmaNode, from: number, to: number): Run[] {
  const ids = node.characterStyleOverrides ?? [];
  const runs: Run[] = [];
  for (let i = from; i < to; i++) {
    const id = ids[i] ?? 0;
    const last = runs.at(-1);
    if (last && last.style === id) last.to = i + 1;
    else runs.push({ style: id, from: i, to: i + 1 });
  }
  return runs;
}

export type Line = { type: string; indent: number; from: number; to: number };

/** The text's lines with the list each is in: `ORDERED`, `UNORDERED` or `NONE`. */
export function linesOf(node: FigmaNode): Line[] {
  const chars = node.characters ?? "";
  const out: Line[] = [];
  let from = 0;
  for (let i = 0; i <= chars.length; i++) {
    if (i < chars.length && chars[i] !== "\n") continue;
    const n = out.length;
    out.push({ type: node.lineTypes?.[n] ?? "NONE", indent: node.lineIndentations?.[n] ?? 0, from, to: i });
    from = i + 1;
  }
  return out;
}
