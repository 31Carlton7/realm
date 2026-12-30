import type { DesignEdit, DesignElement } from "@realm/contracts";
import type { DesignChange } from "./use-design-mode";
import { hexOf, paddingVH, px, radiusLabel, trackingPx } from "./read-styles";

/** One value the frame and the selected element disagree on. `key` is the Element tab's field, so Use
 *  is the same edit as typing the frame's value there, and the Changes tab keeps and undoes it. */
export type Difference = { key: string; label: string; field: string; page: string; frame: string; change: DesignChange };

type Read = { key: string; label: string; field: string; page(e: DesignElement): string | null; edits(value: string): DesignEdit[] };

const pxEdit = (...props: DesignEdit["prop"][]) => (v: string): DesignEdit[] => props.map((prop) => ({ prop, value: `${v}px` }));
const hexEdit = (prop: DesignEdit["prop"]) => (v: string): DesignEdit[] => [{ prop, value: `#${v}` }];

/** What each Tailwind utility in Figma's code says, read only where it states the value itself:
 *  an arbitrary `[…]` length or hex (a variable's own fallback counts), or `rounded-full`. */
const READS: Record<string, Read> = {
  size: { key: "size", label: "Size", field: "size", page: (e) => px(e.styles.type.size), edits: pxEdit("font-size") },
  ink: { key: "ink", label: "Text colour", field: "colour", page: (e) => hexOf(e.styles.colour.ink), edits: hexEdit("color") },
  fill: { key: "fill", label: "Fill", field: "fill", page: (e) => hexOf(e.styles.colour.fill), edits: hexEdit("background-color") },
  radius: { key: "radius", label: "Radius", field: "radius", page: (e) => radiusLabel(e.styles.shape.radius, e.rect), edits: (v) => [{ prop: "border-radius", value: v === "Full" ? "9999px" : `${v}px` }] },
  gap: { key: "gap", label: "Gap", field: "gap", page: (e) => (e.styles.layout ? px(e.styles.layout.gap === "normal" ? "0px" : e.styles.layout.gap) : null), edits: pxEdit("gap") },
  leading: { key: "leading", label: "Line height", field: "line height", page: (e) => px(e.styles.type.leading), edits: pxEdit("line-height") },
  tracking: { key: "tracking", label: "Tracking", field: "tracking", page: (e) => trackingPx(e.styles.type.tracking), edits: pxEdit("letter-spacing") },
  padV: { key: "padV", label: "Padding, top and bottom", field: "padding y", page: (e) => paddingVH(e.styles.spacing.padding).v, edits: pxEdit("padding-top", "padding-bottom") },
  padH: { key: "padH", label: "Padding, left and right", field: "padding x", page: (e) => paddingVH(e.styles.spacing.padding).h, edits: pxEdit("padding-left", "padding-right") },
};

/** The utility's prefix → which value it states, and whether that value is a length or a colour. */
const UTILITIES: [prefix: string, key: keyof typeof READS, kind: "px" | "hex"][] = [
  ["text", "size", "px"], ["text", "ink", "hex"], ["bg", "fill", "hex"], ["rounded", "radius", "px"], ["gap", "gap", "px"],
  ["leading", "leading", "px"], ["tracking", "tracking", "px"], ["py", "padV", "px"], ["px", "padH", "px"],
];

/** `[…]`'s value: the literal, or a variable's fallback (`var(--brand\/600,#2563eb)` → `#2563eb`). */
function literal(inside: string): string {
  const bare = inside.replace(/^(length|color):/, "");
  const v = /^var\(--[^,]+,(.+)\)$/.exec(bare);
  return (v ? v[1]! : bare).trim();
}

/** The class list on the element Figma marks as the frame's own node, or null when the code does not mark it. */
function rootClasses(context: string, nodeId: string): string[] | null {
  const tag = new RegExp(`<[a-zA-Z][\\w.]*\\b[^>]*\\bdata-node-id=["']${nodeId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`).exec(context)?.[0];
  if (!tag) return null;
  const cls = /\bclassName=(?:"([^"]*)"|'([^']*)'|\{`([^`$]*)`\})/.exec(tag);
  return cls ? (cls[1] ?? cls[2] ?? cls[3] ?? "").split(/\s+/).filter(Boolean) : [];
}

/** The frame's values that its code states outright, by the Element tab's field. */
export function frameValues(context: string, nodeId: string): Partial<Record<keyof typeof READS, string>> | null {
  const classes = rootClasses(context, nodeId);
  if (!classes) return null;
  const out: Partial<Record<keyof typeof READS, string>> = {};
  for (const c of classes) {
    if (c === "rounded-full") { out.radius = "Full"; continue; }
    const m = /^([a-z]+)-\[(.+)\]$/.exec(c);
    if (!m) continue;
    const value = literal(m[2]!.replace(/\\/g, ""));
    const length = /^(-?\d+(?:\.\d+)?)px$/.exec(value)?.[1];
    const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1]?.toUpperCase();
    for (const [prefix, key, kind] of UTILITIES) {
      if (m[1] !== prefix) continue;
      if (kind === "px" && length !== undefined) out[key] = String(Number(length));
      if (kind === "hex" && hex) out[key] = hex;
    }
  }
  return out;
}

const same = (a: string, b: string) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Math.abs(Number(a) - Number(b)) < 0.05 : a.toUpperCase() === b.toUpperCase());

/**
 * What the frame and the selected element disagree on, only where both can be read for certain: the
 * frame's value from Figma's code for the frame's own node, the page's from the element's computed
 * style. Null when the frame's code cannot be read for it at all (a picture alone, or code that does
 * not mark the node).
 */
export function differences(element: DesignElement, frame: { context: string | null; nodeId: string | null }): Difference[] | null {
  if (!frame.context || !frame.nodeId) return null;
  const values = frameValues(frame.context, frame.nodeId);
  if (!values) return null;
  const out: Difference[] = [];
  for (const read of Object.values(READS)) {
    const want = values[read.key as keyof typeof READS];
    const page = read.page(element);
    if (want === undefined || page === null || same(page, want)) continue;
    out.push({ key: read.key, label: read.label, field: read.field, page, frame: want, change: { label: read.label, from: page, to: want, edits: read.edits(want) } });
  }
  return out;
}
