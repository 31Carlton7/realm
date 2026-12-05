import { basenameOf } from "@realm/contracts";
import type { Mark, MarkColour, MarkTool, Marking } from "../../state/viewer";
import type { Size } from "./zoom";

/**
 * Marks drawn over a picture in the viewer, made into a picture of their own: the file as macOS
 * renders it for a page, with the marks laid over it — what goes beside the file on the next
 * question, so the agent sees what was circled rather than reading where.
 *
 * Drawn from Quick Look's render (`files.preview`, a data URL), never from the `realm-media://` frame
 * on the stage: a canvas that draws a picture from another origin is tainted and will not give its
 * pixels back, and the media scheme is another origin by design.
 */

/** How wide each tool's mark looks on screen while it is drawn, in CSS pixels (text: its size).
 *  Stored in the picture's own pixels (`Mark.width`), so a mark drawn zoomed in is a fine line and
 *  one drawn at fit a bold one. */
const SCREEN_WIDTH: Record<MarkTool, number> = { pen: 3, highlighter: 16, arrow: 3, box: 3, text: 20 };
export const markWidth = (tool: MarkTool, scale: number): number => Math.round((SCREEN_WIDTH[tool] / scale) * 10) / 10;

export const MARK_TOOLS: readonly { tool: MarkTool; label: string }[] = [
  { tool: "pen", label: "Pen" }, { tool: "highlighter", label: "Highlighter" }, { tool: "arrow", label: "Arrow" },
  { tool: "box", label: "Box" }, { tool: "text", label: "Text" },
];
export const MARK_COLOURS: readonly { colour: MarkColour; label: string }[] = [
  { colour: "red", label: "Red" }, { colour: "yellow", label: "Yellow" }, { colour: "green", label: "Green" },
  { colour: "blue", label: "Blue" }, { colour: "white", label: "White" },
];
/** A highlighter is ink you read through. */
export const HIGHLIGHTER_ALPHA = 0.4;

/** What the stylesheet's palette resolves a colour to (`--mark-*`, media.css), so the composed
 *  picture says what the stage said. The fallbacks are Apple's system colours. */
const FALLBACK: Record<MarkColour, string> = { red: "#ff3b30", yellow: "#ffcc00", green: "#34c759", blue: "#007aff", white: "#ffffff" };
function markInk(colour: MarkColour = "red"): string {
  if (typeof document === "undefined") return FALLBACK[colour];
  return getComputedStyle(document.documentElement).getPropertyValue(`--mark-${colour}`).trim() || FALLBACK[colour];
}

/** The two wings and the tip of an arrow from `from` to `to`, its head sized to the line. */
export function arrowHead(from: [number, number], to: [number, number], width: number): [number, number][] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const length = Math.min(Math.max(width * 4, 6), Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.6);
  const wing = (turn: number): [number, number] => [to[0] - length * Math.cos(angle + turn), to[1] - length * Math.sin(angle + turn)];
  return [wing(Math.PI / 7), to, wing(-Math.PI / 7)];
}

/** The box a drag spans, whichever way it was dragged. */
export function boxOf(m: Mark): { x: number; y: number; w: number; h: number } {
  const [a, b] = [m.points[0]!, m.points[m.points.length - 1]!];
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
}

/** Whether a finished mark is worth keeping: an arrow or a box needs a drag a person meant (a few
 *  screen pixels), and text needs words. A pen's tap is a dot, and a dot is a mark. */
export function keepable(m: Mark, scale: number): boolean {
  const tool = m.tool ?? "pen";
  if (tool === "text") return (m.text ?? "").trim() !== "";
  if (tool === "arrow" || tool === "box") {
    const [a, b] = [m.points[0]!, m.points[m.points.length - 1]!];
    return Math.hypot(b[0] - a[0], b[1] - a[1]) * scale >= 4;
  }
  return m.points.length > 0;
}

export const addMark = (marking: Marking, mark: Mark): Marking => ({ ...marking, marks: [...marking.marks, mark] });
/** Undo takes the newest mark back, and nothing past the first. */
export const undoMark = (marking: Marking): Marking => ({ ...marking, marks: marking.marks.slice(0, -1) });

/** `hero.png` → `hero-marked.png`: the copy's name says what it is and which file it is of. */
export function markedName(path: string): string {
  const name = basenameOf(path);
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}-marked.png`;
}

/** An SVG/canvas polyline's points, as the `points` attribute takes them. */
export const pointsAttr = (m: Mark): string => m.points.map(([x, y]) => `${x},${y}`).join(" ");

/**
 * The marked copy, as a File the prompter's paste path writes out and attaches like any picture;
 * null when there is nothing of the file to draw on or the canvas will not draw. `natural` is the
 * size the marks were drawn against. It is drawn on the file's own pixels where Chromium decodes
 * them, and on Quick Look's smaller render otherwise.
 */
export async function composeMarks(path: string, natural: Size, marks: readonly Mark[]): Promise<File | null> {
  if (marks.length === 0 || natural.w <= 0) return null;
  const picture = (await originalPixels(path)) ?? (await quickLookRender(path));
  if (!picture) return null;
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(picture, 0, 0);
  // Either picture may be a resize of what the marks were drawn on, so they are carried across by the same factor.
  const k = picture.width / natural.w;
  for (const m of marks) drawMark(ctx, m, k);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new File([blob], markedName(path), { type: "image/png" }) : null;
}

/** The file decoded at full size. Read through the bridge, not the stage's media URL, which would taint the canvas. */
async function originalPixels(path: string): Promise<ImageBitmap | null> {
  const files = window.realm?.files;
  const stat = await files?.stat(path).catch(() => null);
  if (!files?.readRange || !stat || stat.size <= 0) return null;
  const parts: Uint8Array[] = [];
  for (let at = 0; at < stat.size;) {
    const chunk = await files.readRange(path, at, 1024 * 1024).catch(() => null);
    if (!chunk || chunk.length === 0) return null;
    parts.push(chunk);
    at += chunk.length;
  }
  return createImageBitmap(new Blob(parts as BlobPart[])).catch(() => null);
}

async function quickLookRender(path: string): Promise<HTMLImageElement | null> {
  const url = await (window.realm?.files?.preview?.(path, "page") ?? Promise.resolve(null)).catch(() => null);
  if (!url) return null;
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img, () => null);
}

/** One mark onto the copy, as the stage's SVG draws it (ViewerStage `MarkShape`). */
function drawMark(ctx: CanvasRenderingContext2D, m: Mark, k: number) {
  const tool = m.tool ?? "pen";
  const ink = markInk(m.colour);
  const at = (p: [number, number]): [number, number] => [p[0] * k, p[1] * k];
  ctx.save();
  ctx.strokeStyle = ink; ctx.fillStyle = ink;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.lineWidth = m.width * k;
  if (tool === "text") {
    const [x, y] = at(m.points[0]!);
    ctx.font = `600 ${m.width * k}px ${getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() || "system-ui, sans-serif"}`;
    ctx.fillText(m.text ?? "", x, y);
  } else if (tool === "box") {
    const b = boxOf(m);
    ctx.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
  } else if (tool === "arrow") {
    const from = m.points[0]!, to = m.points[m.points.length - 1]!;
    ctx.beginPath(); ctx.moveTo(...at(from)); ctx.lineTo(...at(to)); ctx.stroke();
    const [l, tip, r] = arrowHead(from, to, m.width);
    ctx.beginPath(); ctx.moveTo(...at(l!)); ctx.lineTo(...at(tip!)); ctx.lineTo(...at(r!)); ctx.stroke();
  } else {
    if (tool === "highlighter") ctx.globalAlpha = HIGHLIGHTER_ALPHA;
    const [first, ...rest] = m.points;
    if (first) {
      ctx.beginPath();
      ctx.moveTo(...at(first));
      // A tap is a dot: a line to itself, which a round cap draws as one.
      for (const p of rest.length > 0 ? rest : [first]) ctx.lineTo(...at(p));
      ctx.stroke();
    }
  }
  ctx.restore();
}
