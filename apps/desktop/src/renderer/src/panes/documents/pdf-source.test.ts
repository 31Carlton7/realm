import { describe, expect, it, vi } from "vitest";

/* pdf.js's TextLayer, as far as the seam uses it: it appends one span per run to the container it is
   given, and notes whether that container was in the document while it did. */
const seen = vi.hoisted(() => ({ connected: [] as boolean[] }));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url", () => ({ default: "worker.mjs" }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => {
  class TextLayer {
    textDivs: HTMLElement[] = [];
    constructor(private readonly o: { textContentSource: { items: { str: string }[] }; container: HTMLElement }) {
      o.container.style.setProperty("--min-font-size", "1");
    }
    async render() {
      for (const it of this.o.textContentSource.items) {
        const span = document.createElement("span");
        span.textContent = it.str;
        this.o.container.append(span);
        this.textDivs.push(span);
        seen.connected.push(this.o.container.isConnected);
      }
    }
    update() {}
    cancel() {}
  }
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
    getTextContent: async () => ({ items: [{ str: "x", hasEOL: false }, { str: "y", hasEOL: true }] }),
  };
  const doc = { numPages: 1, getPage: async () => page, loadingTask: { destroy: async () => {} } };
  return {
    GlobalWorkerOptions: {}, PDFDataRangeTransport: class {}, PDFWorker: class {}, TextLayer,
    getDocument: () => ({ promise: Promise.resolve(doc), destroy: async () => {} }),
  };
});

import { openPdf } from "./pdf-source";

describe("a page's text layer", () => {
  it("is laid out off the document and put in the page's box once, whole", async () => {
    // pdf.js measures every run on a canvas in the document, and each font it sets there recalculates
    // the style of everything connected: thousands of runs laid out in place froze the window.
    const doc = await openPdf("http://127.0.0.1/p/t/d/sheet.pdf").promise;
    const box = document.createElement("div");
    document.body.append(box);
    const layer = await doc.textLayer(0, box, 1);
    expect(seen.connected).toEqual([false, false]);
    expect([...box.children].map((s) => s.textContent)).toEqual(["x", "y"]);
    expect(layer.spans.every((s) => box.contains(s))).toBe(true);
    expect(box.style.getPropertyValue("--min-font-size")).toBe("1");
  });
});
