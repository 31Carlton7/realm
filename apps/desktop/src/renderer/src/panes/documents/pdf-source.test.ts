import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* pdf.js's TextLayer, as far as the seam uses it: it appends one span per run to the container it is
   given, and notes whether that container was in the document while it did. */
const seen = vi.hoisted(() => ({ connected: [] as boolean[], drawing: [] as { canvas: HTMLCanvasElement; finish: () => void }[], runs: ["x", "y"] }));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "worker.mjs" }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => {
  class TextLayer {
    textDivs: HTMLElement[] = [];
    constructor(private readonly o: { textContentSource: ReadableStream<{ items: { str: string }[] }>; container: HTMLElement }) {
      o.container.style.setProperty("--min-font-size", "1");
    }
    async render() {
      const reader = this.o.textContentSource.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        for (const it of r.value.items) {
          const span = document.createElement("span");
          span.textContent = it.str;
          this.o.container.append(span);
          this.textDivs.push(span);
          seen.connected.push(this.o.container.isConnected);
        }
      }
    }
    update() {}
    cancel() {}
  }
  const page = {
    view: [0, 0, 612, 792], rotate: 0,
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
    getTextContent: async () => ({ items: seen.runs.map((str, k) => ({ str, hasEOL: k === seen.runs.length - 1 })), styles: {} }),
    /* A draw that lasts until the test finishes it. */
    render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
      let finish = () => {};
      const promise = new Promise<void>((r) => { finish = r; });
      seen.drawing.push({ canvas, finish });
      return { promise, cancel: finish };
    },
  };
  const doc = { numPages: 1, getPage: async () => page, loadingTask: { destroy: async () => {} } };
  return {
    GlobalWorkerOptions: {}, PDFDataRangeTransport: class {}, PDFWorker: class {}, TextLayer,
    getDocument: () => ({ promise: Promise.resolve(doc), destroy: async () => {} }),
  };
});

import { openPdf, shownBox, texPoint } from "./pdf-source";

/* The PDF's work goes a piece a task, after the typing rests: the clock is the test's. */
let hour = 0;
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); vi.setSystemTime(Date.now() + 3_600_000 * ++hour); seen.drawing.length = 0; seen.runs = ["x", "y"]; });
// The queue is the module's: what a test left in it goes before the next test's clock.
afterEach(async () => { await vi.runAllTimersAsync(); vi.useRealTimers(); });
const settle = () => vi.advanceTimersByTimeAsync(10);
const microtasks = async () => { for (let k = 0; k < 50; k++) await Promise.resolve(); };

describe("a page's text layer", () => {
  it("is laid out off the document and put in the page's box once, whole", async () => {
    // pdf.js measures every run on a canvas in the document, and each font it sets there recalculates
    // the style of everything connected: thousands of runs laid out in place froze the window.
    const doc = await openPdf("http://127.0.0.1/p/t/d/sheet.pdf").promise;
    const box = document.createElement("div");
    document.body.append(box);
    const made = doc.textLayer(0, box, 1, new AbortController().signal);
    await settle();
    const layer = (await made)!;
    expect(seen.connected).toEqual([false, false]);
    expect([...box.children].map((s) => s.textContent)).toEqual(["x", "y"]);
    expect(layer.spans.every((s) => box.contains(s))).toBe(true);
    expect(box.style.getPropertyValue("--min-font-size")).toBe("1");
  });
});

describe("drawing pages", () => {
  /* THE mutant (#1130): every page in reach drawn at once, in the order the pages mounted, each on the
     window's own thread — a fling or a zoom held the window for whole frames. */
  it("draws two at a time, nearest the reader first, and never one let go while it waited", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/book.pdf").promise;
    const canvases = Array.from({ length: 6 }, () => document.createElement("canvas"));
    const aborts = canvases.map(() => new AbortController());
    const started = () => seen.drawing.map((d) => canvases.indexOf(d.canvas));
    doc.drawFrom(5);
    const all = canvases.map((c, i) => doc.render(i, c, 1, aborts[i]!.signal));
    await settle();
    expect(started()).toEqual([0, 1]);
    aborts[4]!.abort();
    seen.drawing[0]!.finish(); await settle();
    expect(started()).toEqual([0, 1, 5]);
    seen.drawing[1]!.finish(); await settle();
    expect(started()).toEqual([0, 1, 5, 3]);
    for (let k = 2; k < 5; k++) { seen.drawing[k]!.finish(); await settle(); }
    await Promise.all(all);
    expect(started()).toEqual([0, 1, 5, 3, 2]);
  });
});

describe("a new PDF put in beside typing", () => {
  const boxes = (n: number) => Array.from({ length: n }, () => { const b = document.createElement("div"); document.body.append(b); return b; });
  const key = (name = "a", tag = "textarea") => {
    const el = document.createElement(tag);
    document.body.append(el);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    el.remove();
  };
  const filled = (bs: HTMLElement[]) => bs.filter((b) => b.childElementCount > 0).length;

  /* THE mutant: every page's text layer built and put in at once, one long stretch on the thread that
     types (220 to 690 ms a swap). */
  it("puts the text layers in a page at a time, each in a task of its own", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/a.pdf").promise;
    const bs = boxes(3);
    const all = bs.map((b, i) => doc.textLayer(i, b, 1, new AbortController().signal));
    await microtasks();
    expect(filled(bs)).toBe(0);
    let was = 0;
    for (let k = 0; k < 50 && filled(bs) < 3; k++) {
      await vi.advanceTimersToNextTimerAsync();
      expect(filled(bs) - was).toBeLessThanOrEqual(1);
      was = filled(bs);
    }
    expect((await Promise.all(all)).every((l) => l !== null)).toBe(true);
  });

  it("lays a long page's text out a batch a task", async () => {
    seen.runs = Array.from({ length: 1000 }, (_, k) => `r${k}`);
    seen.connected.length = 0;
    const doc = await openPdf("http://127.0.0.1/p/t/d/b.pdf").promise;
    const made = doc.textLayer(0, boxes(1)[0]!, 1, new AbortController().signal);
    await microtasks();
    expect(seen.connected).toHaveLength(0);
    await vi.advanceTimersToNextTimerAsync();
    expect(seen.connected.length).toBeGreaterThan(0);
    expect(seen.connected.length).toBeLessThan(1000);
    expect(seen.connected.length % 400).toBe(0);
    await settle();
    expect((await made)!.spans).toHaveLength(1000);
  });

  /* THE mutant: a piece started while keys are arriving, so the next key waits behind it. */
  it("starts nothing while keys are arriving, and catches up once they rest", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/c.pdf").promise;
    const [box] = boxes(1);
    key();
    void doc.textLayer(0, box!, 1, new AbortController().signal);
    void doc.render(1, document.createElement("canvas"), 1, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(60);
    key();
    await vi.advanceTimersByTimeAsync(100);
    expect(filled([box!])).toBe(0);
    expect(seen.drawing).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(filled([box!])).toBe(1);
    expect(seen.drawing).toHaveLength(1);
  });

  /* THE mutant: every key taken for typing, so a held Page Down draws one piece each 400 ms and the
     pages go by blank. */
  it("does not wait on the keys that move through the PDF", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/f.pdf").promise;
    key("PageDown", "div");
    key("Enter", "input");
    void doc.render(0, document.createElement("canvas"), 1, new AbortController().signal);
    await settle();
    expect(seen.drawing).toHaveLength(1);
  });

  it("does not starve while the typing never rests", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/d.pdf").promise;
    key();
    void doc.render(0, document.createElement("canvas"), 1, new AbortController().signal);
    for (let t = 0; t < 600 && seen.drawing.length === 0; t += 40) { key(); await vi.advanceTimersByTimeAsync(40); }
    expect(seen.drawing).toHaveLength(1);
  });

  it("leaves the box as it was when the page is let go before its text is in", async () => {
    const doc = await openPdf("http://127.0.0.1/p/t/d/e.pdf").promise;
    const [box] = boxes(1);
    box!.append(document.createElement("i"));
    const stop = new AbortController();
    const made = doc.textLayer(0, box!, 1, stop.signal);
    stop.abort();
    await settle();
    expect(await made).toBeNull();
    expect(box!.innerHTML).toBe("<i></i>");
  });
});

/** pdf.js's PageViewport at scale 1, as its constructor builds the transform for each rotation. */
function viewport(view: number[], rotation: 0 | 90 | 180 | 270) {
  const [x0, y0, x1, y1] = view as [number, number, number, number];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const turns: Record<number, [number, number, number, number]> = { 0: [1, 0, 0, -1], 90: [0, 1, 1, 0], 180: [-1, 0, 0, 1], 270: [0, -1, -1, 0] };
  const [a, b, c, d] = turns[rotation]!;
  const turned = a === 0;
  const ox = turned ? Math.abs(cy - y0) : Math.abs(cx - x0), oy = turned ? Math.abs(cx - x0) : Math.abs(cy - y0);
  const m: [number, number, number, number, number, number] = [a, b, c, d, ox - a * cx - c * cy, oy - b * cx - d * cy];
  const det = m[0] * m[3] - m[1] * m[2];
  return {
    width: turned ? y1 - y0 : x1 - x0, height: turned ? x1 - x0 : y1 - y0,
    convertToViewportPoint: (x: number, y: number) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]],
    convertToPdfPoint: (x: number, y: number) => [((x - m[4]) * m[3] - (y - m[5]) * m[2]) / det, ((y - m[5]) * m[0] - (x - m[4]) * m[1]) / det],
  };
}

describe("TeX's page points and the page as shown", () => {
  const letter = [0, 0, 612, 792];
  const box = { x: 72, y: 72, w: 100, h: 10 };

  it("puts a box TeX laid out at the top left where it is shown on an upright page", () => {
    const at = shownBox(viewport(letter, 0), letter, box);
    expect(at.x).toBeCloseTo(72 / 612);
    expect(at.y).toBeCloseTo(72 / 792);
    expect(at.w).toBeCloseTo(100 / 612);
  });

  it("turns the box with a page rotated a quarter turn, so it shows at the top right", () => {
    const at = shownBox(viewport(letter, 90), letter, box);
    expect(at.x + at.w).toBeCloseTo(720 / 792);
    expect(at.y).toBeCloseTo(72 / 612);
    expect(at.h).toBeCloseTo(100 / 612);
  });

  it("reads a point back to the same TeX place at every rotation and with a crop box off the origin", () => {
    for (const view of [letter, [18, 36, 630, 828]]) {
      for (const r of [0, 90, 180, 270] as const) {
        const vp = viewport(view, r);
        const shown = shownBox(vp, view, box);
        const back = texPoint(vp, view, shown.x + shown.w / 2, shown.y + shown.h / 2);
        expect(back.x).toBeCloseTo(box.x + box.w / 2);
        expect(back.y).toBeCloseTo(box.y + box.h / 2);
      }
    }
  });
});
