import {
  GlobalWorkerOptions, PDFDataRangeTransport, PDFWorker, TextLayer, getDocument,
  type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { isField } from "../../components/tab-strip";
import { PT_TO_PX, type PageSize, type PdfPlace } from "./pdf-layout";
import { rangeAnswerer } from "./range-reads";

/**
 * The one seam onto pdf.js. Everything the viewer asks of a PDF — its pages' sizes, a page drawn into
 * a canvas, its text, its links — goes through here, so PdfView is tested against a fake of this file
 * and never loads pdf.js into jsdom.
 *
 * The LEGACY build, deliberately: the modern one calls `Math.sumPrecise`, `Map#getOrInsertComputed`
 * and `Uint8Array#toHex`, none of which the Chromium this app ships (138) has. The legacy build carries
 * them; the server reads PDFs through the same build for the same reason.
 *
 * Where pdf.js reads files at run time — CMaps, the standard fonts, the JPX/JBIG2 decoders — it reads
 * them from `pdfjs/` beside index.html (electron.vite.config.ts copies them there), and it reads them
 * IN THE WORKER (`useWorkerFetch`). In the built app the page is a file:// document whose
 * `connect-src` names only the loopback servers, so a fetch of `file://…/cmaps/` from the page is
 * refused; a module worker runs without the page's policy, so it can read its own files and
 * instantiate its WASM decoders without the page ever being given `'wasm-unsafe-eval'`. Measured in
 * this Electron: the same fetch is refused on the page and answered in the worker.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

const assets = (dir: string): string => new URL(`pdfjs/${dir}/`, document.baseURI).href;

export type PdfLink = {
  /** The link's box as fractions of its page, so it needs no redrawing at another zoom. */
  box: { left: number; top: number; width: number; height: number };
  /** Out of the app, through the route a link in prose takes. */
  url?: string;
  /** Somewhere in this document. */
  dest?: unknown;
};

/** One run of text as pdf.js lays it out; a page's runs are what find searches and what the text
 *  layer draws, one span each and in the same order. `y` is the run's middle as a fraction of the
 *  page's height, which is where the page map draws a hit in it. */
export type PdfTextRun = { str: string; eol: boolean; y?: number };

export type PdfTextLayer = {
  /** The text layer's spans, aligned one to one with the page's runs. */
  spans: HTMLElement[];
  rescale(scale: number): void;
  cancel(): void;
};

export interface PdfDocument {
  readonly pages: number;
  /** A page's size at 100%, in CSS pixels. */
  size(index: number): Promise<PageSize>;
  /** Draw a page at `scale` into a canvas sized for the screen's pixel density. Pages wait their turn,
   *  nearest the reader's first; one aborted while it waits is never drawn. */
  render(index: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal): Promise<void>;
  /** The page the reader is on, which the pages waiting to be drawn are ordered by. */
  drawFrom(index: number): void;
  /** A page's text laid out, waiting its turn as drawing does, then put in the container in place of
   *  what it held. Null if `signal` aborted it first, and the container is left as it was. */
  textLayer(index: number, container: HTMLElement, scale: number, signal: AbortSignal): Promise<PdfTextLayer | null>;
  /** The same string for two pages whose text layers would be the same, across two documents. */
  textKey(index: number): Promise<string>;
  text(index: number): Promise<PdfTextRun[]>;
  links(index: number): Promise<PdfLink[]>;
  /** Where an internal link goes, as a place in the document. */
  resolve(dest: unknown): Promise<PdfPlace | null>;
  /** A point on a page, as fractions of the page as shown, in TeX's terms: PDF points from the top
   *  left of the page as laid out, before any rotation the page has (what SyncTeX records). */
  toTexPoint(index: number, fx: number, fy: number): Promise<{ x: number; y: number }>;
  /** A box in TeX's terms as fractions of the page as shown. */
  fromTexBox(index: number, box: TexBox): Promise<TexBox>;
  /** Let go of a page's decoded resources once it is out of reach. */
  release(index: number): void;
  destroy(): void;
}

/** A box: `x`, `y` its top left corner. */
export type TexBox = { x: number; y: number; w: number; h: number };

/** What the conversions need of a pdf.js page viewport at scale 1. */
type Viewport = { width: number; height: number; convertToPdfPoint(x: number, y: number): number[]; convertToViewportPoint(x: number, y: number): number[] };

/** A point shown at fractions `fx`, `fy` of a page, in PDF points from the top left of the page's
 *  box (`view`, the crop box pdf.js shows) as TeX laid it out. The viewport undoes any /Rotate. */
export function texPoint(vp: Viewport, view: number[], fx: number, fy: number): { x: number; y: number } {
  const [px, py] = vp.convertToPdfPoint(fx * vp.width, fy * vp.height);
  return { x: px! - view[0]!, y: view[3]! - py! };
}

/** A box in TeX's terms as fractions of the page as shown, its corners turned with the page. */
export function shownBox(vp: Viewport, view: number[], box: TexBox): TexBox {
  const [x1, y1] = vp.convertToViewportPoint(view[0]! + box.x, view[3]! - box.y);
  const [x2, y2] = vp.convertToViewportPoint(view[0]! + box.x + box.w, view[3]! - box.y - box.h);
  const left = Math.min(x1!, x2!), top = Math.min(y1!, y2!);
  return { x: left / vp.width, y: top / vp.height, w: Math.abs(x2! - x1!) / vp.width, h: Math.abs(y2! - y1!) / vp.height };
}

/** Why a PDF did not open, in the three ways a reader is told apart. */
export class PdfOpenError extends Error {
  constructor(readonly kind: "password" | "corrupt" | "missing", reason: string) { super(reason); }
}

/** The most pixels one page's canvas may hold. A Letter page at 800% on a Retina screen is 220 million;
 *  past this cap the bitmap is drawn smaller and stretched, which reads fine while zoomed that far. */
const MAX_CANVAS_PIXELS = 4096 * 4096 * 2;

/** Where a PDF's bytes come from: the preview server's URL for a file in the pane's folder, or reads off
 *  disk for one anywhere else, which that server cannot reach. */
export type PdfSource = string | { length: number; read: (start: number, length: number) => Promise<Uint8Array | null> };

export function openPdf(source: PdfSource): { promise: Promise<PdfDocument>; cancel: () => void } {
  const { promise, resolve, reject } = Promise.withResolvers<PdfDocument>();
  const task: PDFDocumentLoadingTask = getDocument({
    ...(typeof source === "string" ? { url: source } : {
      range: new ReadTransport(source.length, source.read, () => { reject(new PdfOpenError("missing", "the file could not be read")); void task.destroy(); }),
      rangeChunkSize: RANGE_CHUNK, disableStream: true,
    }),
    cMapUrl: assets("cmaps"), cMapPacked: true,
    standardFontDataUrl: assets("standard_fonts"),
    wasmUrl: assets("wasm"), iccUrl: assets("iccs"),
    useWorkerFetch: true,
    // pdf.js 5 compiles nothing with `eval` (the option to forbid it is gone with the code), and a PDF's
    // own JavaScript runs only in a scripting sandbox Realm never creates. XFA forms stay undrawn.
    enableXfa: false,
  });
  // A password-protected file asks; Realm has no field to answer with, so the ask ends the load.
  task.onPassword = () => { reject(new PdfOpenError("password", "password-protected")); void task.destroy(); };
  task.promise.then((doc) => resolve(wrap(doc)), (e: unknown) => reject(openError(e)));
  return { promise, cancel: () => { void task.destroy(); } };
}

/** How many bytes pdf.js asks for at once while it finds the first page: its own default chunk. */
const RANGE_CHUNK = 64 * 1024;

/** pdf.js's range transport, answered by `read` instead of an HTTP server (`rangeAnswerer`): a range
 *  read in pieces, and `fail` when one cannot be. */
class ReadTransport extends PDFDataRangeTransport {
  private readonly answer: (begin: number, end: number) => void;
  constructor(length: number, read: (start: number, length: number) => Promise<Uint8Array | null>, fail: () => void) {
    super(length, new Uint8Array(0));
    this.answer = rangeAnswerer(read, (begin, chunk) => this.onDataRange(begin, chunk), fail);
  }
  override requestDataRange(begin: number, end: number): void { this.answer(begin, end); }
}

/** One worker for every card's first page, made when the first one is drawn: a PDF viewer opened
 *  beside them keeps its own. */
let cardWorker: PDFWorker | null = null;

/**
 * A PDF's first page as a picture `width` CSS pixels wide, for a card, as a data: URL. The file is
 * read in the pieces pdf.js asks for — its cross-reference at the end, then the first page's objects
 * — and never fetched whole (`disableAutoFetch`), so a large scan costs only the reads its first page
 * needs. Null for a file that does not open, asks for a password, cannot be read or would cost more
 * than its budget to draw: each of those ends the task, so a card never waits on a page that will
 * not come.
 */
export async function firstPagePicture(length: number, read: (start: number, length: number) => Promise<Uint8Array | null>,
  width: number): Promise<string | null> {
  cardWorker ??= new PDFWorker();
  const gone = Promise.withResolvers<never>();
  gone.promise.catch(() => {});
  const task = getDocument({
    range: new ReadTransport(length, read, () => gone.reject(new Error("unreadable"))), rangeChunkSize: RANGE_CHUNK, disableAutoFetch: true, disableStream: true,
    worker: cardWorker, cMapUrl: assets("cmaps"), cMapPacked: true, standardFontDataUrl: assets("standard_fonts"),
    wasmUrl: assets("wasm"), iccUrl: assets("iccs"), useWorkerFetch: true, enableXfa: false,
  });
  task.onPassword = () => gone.reject(new Error("password"));
  // Whichever comes first: the page, or the reason it never will.
  const until = <T,>(p: Promise<T>): Promise<T> => Promise.race([p, gone.promise]);
  try {
    const doc = await until(task.promise);
    const page = await until(doc.getPage(1));
    const vp = page.getViewport({ scale: 1 });
    const canvas = document.createElement("canvas");
    const scaled = page.getViewport({ scale: (width * (window.devicePixelRatio || 1)) / vp.width });
    canvas.width = Math.floor(scaled.width);
    canvas.height = Math.floor(scaled.height);
    await until(page.render({ canvas, viewport: scaled }).promise);
    // Encoded off the main thread (`toBlob`; `toDataURL` encodes in the frame, about 20ms for a scanned
    // page), then read as a data: URL, as every thumbnail is: the page's `img-src` admits no blob:.
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) return null;
    return await new Promise<string | null>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => done(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  } finally {
    void task.destroy();
  }
}

function openError(e: unknown): PdfOpenError {
  const err = e as { name?: string; message?: string; status?: number };
  if (err?.name === "PasswordException") return new PdfOpenError("password", "password-protected");
  if (err?.name === "ResponseException" && err.status === 404) return new PdfOpenError("missing", "the file is not on disk");
  return new PdfOpenError("corrupt", err?.message?.replace(/\.$/, "") || String(e));
}

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;

/** How long after a typed key the PDF holds its next piece of work, so a key never waits behind one. */
const QUIET_MS = 120;
/** The longest a held piece waits for the typing to rest: past it, one goes anyway. */
const STARVE_MS = 400;
/** Runs of a page's text laid out in one piece. */
const TEXT_BATCH = 400;

// Only typing holds the PDF back. An arrow or Page Down on the pages, and Return in the find or page
// field, ask for the very page being drawn.
let lastKey = -Infinity;
window.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && isField(e.target as Element | null)) lastKey = Date.now();
}, true);
const held: (() => void)[] = [];
let heldSince = 0;
let pumping: ReturnType<typeof setTimeout> | null = null;

/**
 * Resolves in a task of its own once no key has come for `QUIET_MS`, one waiter a task, so the PDF's
 * work (a page drawn a chunk at a time, a text layer a batch at a time) gives way to typing beside it.
 * A new PDF lands inside a pause in the typing; done in one go, the next key waited for all of it.
 */
function whenQuiet(): Promise<void> {
  return new Promise((go) => {
    if (held.length === 0) heldSince = Date.now();
    held.push(go);
    pump();
  });
}

function pump() {
  if (pumping || held.length === 0) return;
  const wait = Math.max(0, Math.min(lastKey + QUIET_MS, heldSince + STARVE_MS) - Date.now());
  pumping = setTimeout(() => {
    pumping = null;
    const now = Date.now();
    if (now - lastKey >= QUIET_MS || now - heldSince >= STARVE_MS) {
      heldSince = now;
      held.shift()!();
    }
    pump();
  }, wait);
}

/** A page's text handed to pdf.js's TextLayer `TEXT_BATCH` runs at a time, each after `whenQuiet`. */
function inPieces(content: TextContent, signal: AbortSignal): ReadableStream {
  let at = 0;
  return new ReadableStream({
    async pull(stream) {
      if (at > 0) await whenQuiet();
      if (signal.aborted || at >= content.items.length) { stream.close(); return; }
      stream.enqueue({ ...content, items: content.items.slice(at, at + TEXT_BATCH) });
      at += TEXT_BATCH;
    },
  }, { highWaterMark: 0 });
}

/** Pages drawn at once. pdf.js paints on this thread, and a fling or a zoom otherwise starts every page
 *  in reach together, all painting into the same frames (#1130). */
const DRAWING_AT_ONCE = 2;

function wrap(doc: PDFDocumentProxy): PdfDocument {
  const pages = new Map<number, Promise<PDFPageProxy>>();
  const page = (i: number) => {
    let p = pages.get(i);
    if (!p) { p = doc.getPage(i + 1); pages.set(i, p); }
    return p;
  };
  let drawing = 0, reader = 0;
  const waiting: { index: number; start: () => void }[] = [];
  /** Resolves true once the page may draw, or false if it was aborted while it waited. */
  const turn = (index: number, signal: AbortSignal) => new Promise<boolean>((resolve) => {
    if (drawing < DRAWING_AT_ONCE) { drawing++; resolve(true); return; }
    const entry = { index, start: () => resolve(true) };
    waiting.push(entry);
    signal.addEventListener("abort", () => {
      const at = waiting.indexOf(entry);
      if (at >= 0) { waiting.splice(at, 1); resolve(false); }
    }, { once: true });
  });
  const drawn = () => {
    if (waiting.length === 0) { drawing--; return; }
    let best = 0;
    for (let k = 1; k < waiting.length; k++) {
      if (Math.abs(waiting[k]!.index - reader) < Math.abs(waiting[best]!.index - reader)) best = k;
    }
    waiting.splice(best, 1)[0]!.start();
  };
  const texts = new Map<number, Promise<TextContent>>();
  const textOf = (i: number) => {
    let t = texts.get(i);
    if (!t) { t = page(i).then((p) => p.getTextContent()); texts.set(i, t); }
    return t;
  };
  return {
    pages: doc.numPages,
    async size(i) {
      const vp = (await page(i)).getViewport({ scale: PT_TO_PX });
      return { w: vp.width, h: vp.height };
    },
    async toTexPoint(i, fx, fy) {
      const p = await page(i);
      return texPoint(p.getViewport({ scale: 1 }), p.view, fx, fy);
    },
    async fromTexBox(i, box) {
      const p = await page(i);
      return shownBox(p.getViewport({ scale: 1 }), p.view, box);
    },
    async render(i, canvas, scale, signal) {
      if (!(await turn(i, signal))) return;
      try {
        const p = await page(i);
        await whenQuiet();
        if (signal.aborted) return;
        const css = p.getViewport({ scale: scale * PT_TO_PX });
        let ratio = window.devicePixelRatio || 1;
        ratio = Math.min(ratio, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, css.width * css.height)));
        const vp = p.getViewport({ scale: scale * PT_TO_PX * ratio });
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const job = p.render({ canvas, viewport: vp });
        job.onContinue = (next: () => void) => { void whenQuiet().then(next); };
        const stop = () => job.cancel();
        signal.addEventListener("abort", stop);
        try { await job.promise; } finally { signal.removeEventListener("abort", stop); }
      } finally {
        drawn();
      }
    },
    drawFrom(i) { reader = i; },
    async textLayer(i, container, scale, signal) {
      const [p, content] = await Promise.all([page(i), textOf(i)]);
      if (!(await turn(i, signal))) return null;
      try {
        await whenQuiet();
        if (signal.aborted) return null;
        // Laid out off the document, then put in whole. pdf.js measures every run by setting a font on a
        // canvas in the document, and each set recalculates the style of everything connected: a math
        // sheet's six thousand runs laid out in place held the window for close to a minute.
        const detached = container.cloneNode(false) as HTMLElement;
        const layer = new TextLayer({ textContentSource: inPieces(content, signal), container: detached, viewport: p.getViewport({ scale: scale * PT_TO_PX }) });
        await layer.render();
        await whenQuiet();
        if (signal.aborted) { layer.cancel(); return null; }
        container.style.cssText = detached.style.cssText;
        container.replaceChildren(...detached.childNodes);
        return {
          spans: layer.textDivs,
          rescale: (s) => layer.update({ viewport: p.getViewport({ scale: s * PT_TO_PX }) }),
          cancel: () => layer.cancel(),
        };
      } finally {
        drawn();
      }
    },
    async textKey(i) {
      const [content, p] = await Promise.all([textOf(i), page(i)]);
      // Font names are numbered per document, so a run's font is its family and metrics, not its name.
      const runs = content.items.map((it: TextContent["items"][number]) => {
        if (!("str" in it)) return `${it.type}:${it.id ?? ""}`;
        const f = content.styles[it.fontName];
        return [it.str, it.dir, it.width, it.height, it.transform.join(" "), it.hasEOL, f?.fontFamily, f?.ascent, f?.descent, f?.vertical].join("\u0001");
      });
      return [p.view.join(" "), p.rotate, ...runs].join("\u0002");
    },
    async text(i) {
      const [content, p] = await Promise.all([textOf(i), page(i)]);
      const vp = p.getViewport({ scale: 1 });
      return content.items.flatMap((it: TextContent["items"][number]) => {
        if (!("str" in it)) return [];
        const [, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5] + it.height / 2);
        return [{ str: it.str, eol: it.hasEOL, y: Math.min(1, Math.max(0, y! / vp.height)) }];
      });
    },
    async links(i) {
      const p = await page(i);
      const vp = p.getViewport({ scale: 1 });
      const notes = await p.getAnnotations({ intent: "display" });
      return notes.flatMap((a: { subtype?: string; rect?: number[]; url?: string; dest?: unknown }): PdfLink[] => {
        if (a.subtype !== "Link" || !a.rect || (!a.url && a.dest == null)) return [];
        const [x1, y1] = vp.convertToViewportPoint(a.rect[0]!, a.rect[1]!);
        const [x2, y2] = vp.convertToViewportPoint(a.rect[2]!, a.rect[3]!);
        const box = {
          left: Math.min(x1!, x2!) / vp.width, top: Math.min(y1!, y2!) / vp.height,
          width: Math.abs(x2! - x1!) / vp.width, height: Math.abs(y2! - y1!) / vp.height,
        };
        return [a.url ? { box, url: a.url } : { box, dest: a.dest }];
      });
    },
    async resolve(dest) {
      const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
      if (!Array.isArray(explicit) || explicit.length === 0) return null;
      const ref = explicit[0];
      const index = typeof ref === "object" && ref !== null ? await doc.getPageIndex(ref) : Number.isInteger(ref) ? ref as number : null;
      if (index === null || index < 0 || index >= doc.numPages) return null;
      // An XYZ or FitH destination names a line on the page; the rest name the page.
      const kind = (explicit[1] as { name?: string } | undefined)?.name;
      const y = kind === "XYZ" ? explicit[3] : kind === "FitH" || kind === "FitBH" ? explicit[2] : null;
      if (typeof y !== "number") return { page: index, fraction: 0 };
      const vp = (await page(index)).getViewport({ scale: 1 });
      const [, top] = vp.convertToViewportPoint(0, y);
      return { page: index, fraction: Math.max(0, Math.min(1, top! / vp.height)) };
    },
    release(i) {
      void pages.get(i)?.then((p) => p.cleanup());
    },
    destroy() { void doc.loadingTask.destroy(); },
  };
}
