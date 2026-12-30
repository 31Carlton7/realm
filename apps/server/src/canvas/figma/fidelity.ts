import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { LibraryFileSchema, type LibraryFile } from "@realm/contracts";
import { escapeAttribute } from "./names";
import { px } from "./paint";
import { pngSize, readPng, tooBig } from "./png";
import { scorePictures, textBoxesOf, type Score, type TextBox } from "./score";
import { cleanSvg, svgSize } from "./svg";
import type { FigmaBox, FigmaNode, FigmaNodes } from "./types";

/*
 * K4's fidelity check: every variant of an imported component is drawn as Realm draws it and set
 * against Figma's own picture of it. A component whose drawing does not look like Figma's comes in
 * as Figma's picture instead, marked so the Library panel can say "Picture", never passed off as
 * editable.
 */

/** One pair of pictures to score: ours and Figma's PNG, both at `scale`, and the live text in them. */
export type ScoreJob = { ours: Uint8Array; figma: Uint8Array; scale: number; texts: TextBox[] };
export type Scorer = (job: ScoreJob) => Promise<Score>;

/** Scores on the calling thread, once the loop has run. A big component holds it for 100 ms or more. */
export const scoreHere: Scorer = async (job) => {
  await new Promise<void>((r) => setImmediate(r));
  return scorePictures(readPng(job.ours), readPng(job.figma), job);
};

/**
 * Scores on a thread of its own (`score-worker.ts`, built beside the server as
 * `figma-score-worker.js`), one pair at a time. The thread starts with the first pair and goes once it
 * has been idle a while; one that dies fails what it held, and the next pair starts another.
 */
export class ScoreThread {
  private worker: Worker | null = null;
  private next = 0;
  private readonly waiting = new Map<number, { resolve: (s: Score) => void; reject: (e: Error) => void }>();
  private closer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly file: URL, private readonly closeAfterMs = 30_000) {}

  readonly score: Scorer = (job) => new Promise<Score>((resolve, reject) => {
    clearTimeout(this.closer);
    const id = ++this.next;
    this.waiting.set(id, { resolve, reject });
    this.open().postMessage({ id, ...job });
  });

  /** Whether the thread is running, for tests. */
  get running(): boolean { return this.worker !== null; }

  private open(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.file);
    w.unref();
    w.on("message", (m: { id: number; score?: Score; error?: string }) => {
      const p = this.waiting.get(m.id);
      if (!p) return;
      this.waiting.delete(m.id);
      if (m.score) p.resolve(m.score); else p.reject(new Error(m.error ?? "the picture could not be scored"));
      if (!this.waiting.size) this.closer = setTimeout(() => this.close(), this.closeAfterMs).unref();
    });
    const gone = (e: Error) => {
      if (this.worker !== w) return;
      this.worker = null;
      for (const p of this.waiting.values()) p.reject(e);
      this.waiting.clear();
    };
    w.on("error", gone);
    w.on("exit", (code) => gone(new Error(`the scoring thread stopped (${code})`)));
    return (this.worker = w);
  }

  close(): void {
    const w = this.worker;
    this.worker = null;
    if (w) void w.terminate();
  }
}

const WORKER_FILE = new URL("./figma-score-worker.js", import.meta.url);
let shared: ScoreThread | null = null;

/**
 * The server's scorer: its own thread where the build put the worker beside it, which it always does
 * for the server Realm runs. Run from source (the tests), there is none, and it scores here.
 */
export function serverScorer(): Scorer {
  if (!existsSync(fileURLToPath(WORKER_FILE))) return scoreHere;
  return (shared ??= new ScoreThread(WORKER_FILE)).score;
}

/** What `draw` is asked for: one variant of a component, the size of Figma's picture of it. */
export type DrawJob = {
  /** The component's name in the library, and the variant's axes. */
  component: string;
  props: Record<string, string>;
  /** The variant's body, by its path in the library folder. */
  file: string;
  /** The variant's own size in CSS px. */
  w: number;
  h: number;
  /** The picture: Figma's render bounds (shadows included), with the variant's box at `x`, `y` inside it. */
  bounds: { w: number; h: number; x: number; y: number };
  scale: number;
};

/** One variant: `picture` when it did not look like Figma's or could not be drawn or read, `unscored` when Figma gave nothing to set it against. */
export type VariantFidelity = { file: string; node: string; kind: "editable" | "picture" | "unscored"; score: Score | null; why: string };

export type ComponentFidelity = {
  name: string;
  /**
   * `editable`: every variant looks like Figma's. `picture`: one did not, and the component came in as
   * Figma's picture. `unscored`: a variant could not be set against Figma's, so it came in as drawn.
   */
  kind: "editable" | "picture" | "unscored";
  why: string;
  variants: VariantFidelity[];
};

export type FidelityInput = {
  /** The converter's library and files (`convertFigma`). */
  library: LibraryFile;
  files: ReadonlyMap<string, Uint8Array | string>;
  /** The nodes the library was converted from. */
  nodes: FigmaNodes;
  /** Figma's PNG of each variant at `scale`, by node id. */
  pngs: Readonly<Record<string, Uint8Array>>;
  /** Figma's SVG of a variant, by node id: a component that comes in as a picture uses it when it is clean. */
  svgs?: Readonly<Record<string, string>>;
  /** The nodes the converter drew as picture islands, by id: their text is not live text. */
  islands?: ReadonlySet<string>;
  /** Device pixels a CSS px in Figma's PNGs. 2 unless the import asked for another. */
  scale?: number;
  /** Our picture of one variant, as a PNG the size of Figma's. */
  draw(job: DrawJob): Promise<Uint8Array>;
  /** Where the scoring runs; `serverScorer()` unless a test hands another. */
  score?: Scorer;
  signal?: AbortSignal;
  /** After each component, for the import's progress: components checked of all of them. */
  progress?(done: number, total: number): void;
};

export type FidelityResult = {
  library: LibraryFile;
  /** The library's files with every Picture component's bodies and pictures in place. */
  files: Map<string, Uint8Array | string>;
  components: ComponentFidelity[];
};

type Ref = { node?: string };
const figmaNode = (o: unknown): string | undefined => (o as { figma?: Ref }).figma?.node;

/**
 * Draws every variant through `draw`, scores it against Figma's picture, and turns each component that
 * fails into Figma's picture: same name, same axes, same files, each body Figma's clean SVG or else its
 * PNG, its text slots gone, and `picture: { why }` on it in `library.json`. A variant that cannot be
 * drawn or read counts as failing; one Figma gave no picture of is left as drawn and reported. Only
 * `signal` stops it.
 */
export async function scoreImport(input: FidelityInput): Promise<FidelityResult> {
  const scale = input.scale ?? 2;
  const score = input.score ?? serverScorer();
  const islands = input.islands ?? new Set<string>();
  const byId = new Map<string, FigmaNode>();
  for (const entry of Object.values(input.nodes)) {
    const doc = entry?.document;
    if (!doc) continue;
    byId.set(doc.id, doc);
    for (const child of doc.children ?? []) byId.set(child.id, child);
  }
  const ctx: Ctx = { input, byId, islands, scale, score };
  const files = new Map(input.files);
  const library = structuredClone(input.library);
  const out: ComponentFidelity[] = [];

  for (const component of library.components) {
    const results: Promise<VariantFidelity>[] = [];
    for (const variant of component.variants) {
      input.signal?.throwIfAborted();
      // Drawn one at a time; each is scored while the next is drawn.
      const drawn = await drawVariant(variant.file, figmaNode(variant), component.name, variant.props, ctx);
      results.push("ours" in drawn ? scoreVariant(drawn, ctx) : Promise.resolve(drawn));
    }
    const variants = await Promise.all(results);
    input.signal?.throwIfAborted();
    const failed = variants.filter((v) => v.kind === "picture");
    const unscored = variants.filter((v) => v.kind === "unscored");
    const label = (v: VariantFidelity) => {
      const props = component.variants.find((x) => x.file === v.file)?.props ?? {};
      return Object.values(props).join(", ") || component.name;
    };
    if (failed.length) {
      const why = failed.map((v) => `${label(v)}: ${v.why}`).join(" ");
      let kept = 0;
      for (const v of variants) if (pictureBody(v, component.name, { input, byId, files, scale })) kept++;
      (component as Record<string, unknown>).picture = { why };
      out.push({
        name: component.name, kind: "picture", variants,
        why: `${mismatch(failed.map(label), component.name)}, so Figma's picture is used. Its text and layers cannot be changed here.${kept < variants.length ? ` Figma gave no picture of ${variants.length - kept} of its variants, so Realm draws those.` : ""}`,
      });
    } else if (unscored.length) {
      out.push({ name: component.name, kind: "unscored", variants, why: unscored.map((v) => `${label(v)}: ${v.why}`).join(" ") });
    } else {
      out.push({ name: component.name, kind: "editable", variants, why: "Every variant looks like Figma's." });
    }
    input.progress?.(out.length, library.components.length);
  }

  const parsed = LibraryFileSchema.parse(library);
  files.set("library.json", `${JSON.stringify(parsed, null, 2)}\n`);
  return { library: parsed, files, components: out };
}

/** Which variants failed, in words for the person: the numbers stay in `library.json` and each variant's own `why`. */
function mismatch(names: readonly string[], component: string): string {
  if (names.length === 1) return `${names[0] === component ? "It" : names[0]} does not match Figma when Realm draws it`;
  const who = names.length === 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  return `${who} do not match Figma when Realm draws them`;
}

type Ctx = { input: FidelityInput; byId: Map<string, FigmaNode>; islands: ReadonlySet<string>; scale: number; score: Scorer };

/** A box as Figma's JSON gives it, or null when any side of it is not a number. */
const boxOf = (b: FigmaBox | null | undefined): FigmaBox | null =>
  b && [b.x, b.y, b.width, b.height].every(Number.isFinite) ? b : null;

/** The variant's box and Figma's render bounds round it, the picture's size taken from Figma's PNG. Null without a box. */
function placement(node: FigmaNode | undefined, figma: { width: number; height: number }, scale: number) {
  const box = boxOf(node?.absoluteBoundingBox);
  if (!box) return null;
  const rb = boxOf(node!.absoluteRenderBounds) ?? box;
  return { box, bounds: { w: figma.width / scale, h: figma.height / scale, x: box.x - rb.x, y: box.y - rb.y } };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Drawn = { file: string; node: FigmaNode; ours: Uint8Array; figma: Uint8Array };

/** Our picture of the variant beside Figma's, or what kept it from being drawn. */
async function drawVariant(file: string, nodeId: string | undefined, component: string, props: Record<string, string>, c: Ctx): Promise<Drawn | VariantFidelity> {
  const node = nodeId ? c.byId.get(nodeId) : undefined;
  const base = { file, node: nodeId ?? "", score: null };
  if (!node || !boxOf(node.absoluteBoundingBox)) return { ...base, kind: "unscored", why: "Figma gave no node for it, so it was not checked." };
  const figma = c.input.pngs[node.id];
  const size = figma ? pngSize(figma) : null;
  if (!figma || !size) return { ...base, kind: "unscored", why: "Figma gave no picture of it, so it was not checked." };
  const { box, bounds } = placement(node, size, c.scale)!;
  // Before the drawing, which would open a window that size.
  if (tooBig(size) || tooBig({ width: box.width * c.scale, height: box.height * c.scale })) {
    return { ...base, kind: "unscored", why: `Figma's picture of it is too big to check (${size.width} × ${size.height}).` };
  }
  try {
    return { file, node, figma, ours: await c.input.draw({ component, props, file, w: box.width, h: box.height, bounds, scale: c.scale }) };
  } catch (e) {
    c.input.signal?.throwIfAborted();
    return { ...base, kind: "picture", why: `It could not be drawn: ${message(e)}.` };
  }
}

async function scoreVariant(d: Drawn, c: Ctx): Promise<VariantFidelity> {
  const base = { file: d.file, node: d.node.id };
  try {
    const score = await c.score({ ours: d.ours, figma: d.figma, scale: c.scale, texts: textBoxesOf(d.node, c.islands) });
    return { ...base, kind: score.kind, score, why: score.why };
  } catch (e) {
    return { ...base, kind: "picture", score: null, why: `Its picture could not be read: ${message(e)}.` };
  }
}

/** Puts Figma's picture of the variant in place of its body. False when Figma gave none. */
function pictureBody(v: VariantFidelity, name: string, c: { input: FidelityInput; byId: Map<string, FigmaNode>; files: Map<string, Uint8Array | string>; scale: number }): boolean {
  const node = c.byId.get(v.node);
  const png = node ? c.input.pngs[node.id] : undefined;
  const size = png ? pngSize(png) : null;
  const placed = size && placement(node, size, c.scale);
  if (!node || !png || !placed || tooBig(size)) return false;
  const { box, bounds } = placed;
  const raw = c.input.svgs?.[node.id];
  const svg = raw === undefined ? null : cleanSvg(raw);
  let src: string, w = bounds.w, h = bounds.h, left = -bounds.x, top = -bounds.y;
  if (svg) {
    // Figma's SVG of a node is its box grown by outside strokes, or its render bounds with effects.
    const s = svgSize(svg) ?? { width: box.width, height: box.height };
    const near = (a: number, b: number) => Math.abs(a - b) < 0.6;
    w = s.width; h = s.height;
    if (near(w, box.width) && near(h, box.height)) { left = 0; top = 0; }
    else if (!(near(w, bounds.w) && near(h, bounds.h))) { left = (box.width - w) / 2; top = (box.height - h) / 2; }
    src = asset(c.files, svg, "svg");
  } else {
    src = asset(c.files, png, "png");
  }
  c.files.set(v.file, `<div data-figma-picture style="position: relative; width: ${px(box.width)}; height: ${px(box.height)}">` +
    `<img alt="${escapeAttribute(name)}" src="${src}" style="position: absolute; left: ${px(left)}; top: ${px(top)}; width: ${px(w)}; height: ${px(h)}; max-width: none">` +
    `</div>\n`);
  return true;
}

/** A picture named by its content's hash, as the converter names its own. */
function asset(files: Map<string, Uint8Array | string>, content: Uint8Array | string, ext: string): string {
  const path = `assets/${createHash("sha256").update(content).digest("hex").slice(0, 16)}.${ext}`;
  files.set(path, content);
  return path;
}
