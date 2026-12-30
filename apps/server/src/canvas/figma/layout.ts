import { isVisible, px, type Css } from "./paint";
import type { FigmaBox, FigmaNode } from "./types";

const JUSTIFY: Record<string, string> = { MIN: "flex-start", CENTER: "center", MAX: "flex-end", SPACE_BETWEEN: "space-between" };
const ALIGN: Record<string, string> = { MIN: "flex-start", CENTER: "center", MAX: "flex-end", BASELINE: "baseline" };
/** A track list Figma wrote, when it is plain enough to pass on as it is. */
const PLAIN_TRACKS = /^[\w\s().,%-]{1,200}$/;

export const hasAutoLayout = (node: FigmaNode): boolean => !!node.layoutMode && node.layoutMode !== "NONE";

/** Auto layout as flex, or grid; wrap as flex-wrap with its own row gap. */
export function autoLayoutCss(node: FigmaNode): Css {
  if (!hasAutoLayout(node)) return {};
  const padding = [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].map((v) => px(v ?? 0)).join(" ");
  if (node.layoutMode === "GRID") {
    const tracks = (given: string | undefined, count: number | undefined) =>
      given && PLAIN_TRACKS.test(given) ? given : `repeat(${Math.max(1, Math.floor(count ?? 1))}, minmax(0, 1fr))`;
    return {
      display: "grid", padding,
      "grid-template-columns": tracks(node.gridColumnsSizing, node.gridColumnCount),
      "grid-template-rows": tracks(node.gridRowsSizing, node.gridRowCount),
      "column-gap": px(node.gridColumnGap ?? 0), "row-gap": px(node.gridRowGap ?? 0),
    };
  }
  const css: Css = {
    display: "flex",
    "flex-direction": node.layoutMode === "HORIZONTAL" ? "row" : "column",
    "justify-content": JUSTIFY[node.primaryAxisAlignItems ?? "MIN"] ?? "flex-start",
    "align-items": ALIGN[node.counterAxisAlignItems ?? "MIN"] ?? "flex-start",
    padding,
  };
  const wrap = node.layoutWrap === "WRAP";
  if (wrap) {
    css["flex-wrap"] = "wrap";
    css["row-gap"] = px(node.counterAxisSpacing ?? 0);
    css["align-content"] = node.counterAxisAlignContent === "SPACE_BETWEEN" ? "space-between" : "flex-start";
  }
  // CSS gap cannot be negative: a negative spacing is a margin on each item after the first (placementCss).
  if (node.primaryAxisAlignItems !== "SPACE_BETWEEN" && (node.itemSpacing ?? 0) > 0) css[wrap ? "column-gap" : "gap"] = px(node.itemSpacing!);
  return css;
}

const inFlow = (node: FigmaNode, parent: FigmaNode): boolean =>
  hasAutoLayout(parent) && node.layoutPositioning !== "ABSOLUTE";

/** Min and max sizes, as Figma's auto layout keeps them. */
function limitsCss(node: FigmaNode): Css {
  const css: Css = {};
  const put = (prop: string, v: number | null | undefined) => { if (typeof v === "number" && Number.isFinite(v)) css[prop] = px(v); };
  put("min-width", node.minWidth);
  put("max-width", node.maxWidth);
  put("min-height", node.minHeight);
  put("max-height", node.maxHeight);
  return css;
}

/**
 * Where a node sits: the root at its size (or hugging what it holds), a flex or grid item of an
 * auto-layout parent, or placed by its constraints inside a plain frame.
 */
export function placementCss(node: FigmaNode, parent: FigmaNode | null, box: FigmaBox): Css {
  const limits = limitsCss(node);
  if (!parent) {
    const css: Css = { position: "relative" };
    css.width = node.layoutSizingHorizontal === "HUG" && hasAutoLayout(node) ? "max-content" : px(box.width);
    if (!(node.layoutSizingVertical === "HUG" && hasAutoLayout(node))) css.height = px(box.height);
    return { ...css, ...limits };
  }
  if (inFlow(node, parent) && parent.layoutMode === "GRID") {
    const css: Css = { position: "relative", "min-width": "0" };
    const line = (anchor: number | undefined, span: number | undefined) => `${Math.floor(anchor ?? 0) + 1} / span ${Math.max(1, Math.floor(span ?? 1))}`;
    if (node.gridRowAnchorIndex !== undefined) css["grid-row"] = line(node.gridRowAnchorIndex, node.gridRowSpan);
    if (node.gridColumnAnchorIndex !== undefined) css["grid-column"] = line(node.gridColumnAnchorIndex, node.gridColumnSpan);
    if (node.layoutSizingHorizontal !== "FILL") css.width = px(box.width);
    if (node.layoutSizingVertical !== "FILL") css.height = px(box.height);
    return { ...css, ...limits };
  }
  if (inFlow(node, parent)) {
    const row = parent.layoutMode === "HORIZONTAL";
    const css: Css = { position: "relative", "flex-shrink": "0" };
    const main = row ? "width" : "height";
    const cross = row ? "height" : "width";
    const mainSizing = row ? node.layoutSizingHorizontal : node.layoutSizingVertical;
    const crossSizing = row ? node.layoutSizingVertical : node.layoutSizingHorizontal;
    if (mainSizing === "FILL" || node.layoutGrow === 1) { css.flex = "1 1 0"; css[`min-${main}`] = "0"; }
    else if (mainSizing === "FIXED" || !mainSizing) css[main] = px(box[main]);
    // Figma rounds text that grows with its words up to whole pixels. Its width is kept as a floor, so
    // the same text lines up and edited text can still grow (rows drifted 1 to 2 px without it).
    if (node.type === "TEXT" && node.style?.textAutoResize === "WIDTH_AND_HEIGHT") css["min-width"] = px(box.width);
    if (crossSizing === "FILL" || node.layoutAlign === "STRETCH") css["align-self"] = "stretch";
    else if (crossSizing === "FIXED" || !crossSizing) css[cross] = px(box[cross]);
    const flow = (parent.children ?? []).filter((c) => isVisible(c) && c.layoutPositioning !== "ABSOLUTE");
    if (flow.indexOf(node) > 0 && (parent.itemSpacing ?? 0) < 0 && parent.primaryAxisAlignItems !== "SPACE_BETWEEN") {
      css[row ? "margin-left" : "margin-top"] = px(parent.itemSpacing!);
    }
    return { ...css, ...limits };
  }
  const pb = parent.absoluteBoundingBox ?? box;
  const start = { x: box.x - pb.x, y: box.y - pb.y };
  const end = { x: pb.x + pb.width - (box.x + box.width), y: pb.y + pb.height - (box.y + box.height) };
  const css: Css = { position: "absolute" };
  const axis = (kind: string | undefined, s: number, e: number, size: number, parentSize: number, [startProp, endProp, sizeProp]: [string, string, string]) => {
    if (kind === "RIGHT" || kind === "BOTTOM") { css[endProp] = px(e); css[sizeProp] = px(size); }
    else if (kind === "LEFT_RIGHT" || kind === "TOP_BOTTOM") { css[startProp] = px(s); css[endProp] = px(e); }
    else if (kind === "CENTER") { css[startProp] = `calc(50% + ${px(s - parentSize / 2)})`; css[sizeProp] = px(size); }
    else if (kind === "SCALE" && parentSize > 0) {
      css[startProp] = `${+((s / parentSize) * 100).toFixed(3)}%`;
      css[sizeProp] = `${+((size / parentSize) * 100).toFixed(3)}%`;
    } else { css[startProp] = px(s); css[sizeProp] = px(size); }
  };
  axis(node.constraints?.horizontal, start.x, end.x, box.width, pb.width, ["left", "right", "width"]);
  axis(node.constraints?.vertical, start.y, end.y, box.height, pb.height, ["top", "bottom", "height"]);
  return { ...css, ...limits };
}

/** Rotation smaller than this is Figma's rounding, not a turn. */
const TURN = 1e-4;
/** An angle in (-pi, pi], or 0 when it is no turn at all. */
export function turnOf(angle: number): number {
  const a = Math.atan2(Math.sin(angle), Math.cos(angle));
  return Math.abs(a) > TURN ? a : 0;
}

/**
 * A turned node's own size, from its bounding box: W = w|cos| + h|sin| and H = w|sin| + h|cos|.
 * Null at 45 degrees (and close to it), where the box does not say. The REST API gives `size` only
 * with geometry, so this is what is left.
 */
export function unturnedSize(box: FigmaBox, rotation: number): { width: number; height: number } | null {
  const c = Math.abs(Math.cos(rotation));
  const s = Math.abs(Math.sin(rotation));
  const det = c * c - s * s;
  if (Math.abs(det) < 0.05) return null;
  const width = (box.width * c - box.height * s) / det;
  const height = (box.height * c - box.width * s) / det;
  return width > 0 && height > 0 ? { width, height } : null;
}
