import { describe, expect, it } from "vitest";
import { applyPdfShow, clearPdfMarks, clearPdfMarksBy, landPdfGoto, pendingPdfGoto, readPdfAgent } from "./pdf-agent";

const mark = (id: string, by: string, page = 4) => ({ id, by, page, quote: "lighthouse" });

describe("an agent's PDF asks, held in memory", () => {
  it("goes to a page until a viewer lands there, however often one mounts first", () => {
    applyPdfShow("d1", "book.pdf", { page: 299 });
    const first = pendingPdfGoto("d1", "book.pdf")!;
    expect(first).toMatchObject({ page: 299, at: 0 });
    expect(pendingPdfGoto("d1", "book.pdf")).toEqual(first);
    landPdfGoto("d1", "book.pdf", first.seq);
    expect(pendingPdfGoto("d1", "book.pdf")).toBeNull();
    applyPdfShow("d1", "book.pdf", { page: 119 });
    expect(pendingPdfGoto("d1", "book.pdf")).toMatchObject({ page: 119 });
    expect(pendingPdfGoto("d1", "other.pdf")).toBeNull();
  });

  it("lands a quote's page on the quote, once the viewer finds it", () => {
    applyPdfShow("d1", "q.pdf", { page: 3, mark: mark("m", "s", 3) });
    expect(pendingPdfGoto("d1", "q.pdf")).toMatchObject({ page: 3, quoteOf: "m" });
  });

  it("lands a box's page at the box", () => {
    applyPdfShow("d1", "scan.pdf", { page: 2, mark: { id: "b", by: "s", page: 2, box: { x: 0.1, y: 0.6, w: 0.2, h: 0.1 } } });
    expect(pendingPdfGoto("d1", "scan.pdf")).toMatchObject({ page: 2, at: 0.6 });
  });

  it("an agent's clear drops its own marks only, and the person's clear drops them all", () => {
    applyPdfShow("d2", "a.pdf", { page: 4, mark: mark("1", "s1") });
    applyPdfShow("d2", "a.pdf", { page: 4, mark: mark("2", "s2") });
    clearPdfMarksBy("d2", "a.pdf", "s1");
    expect(readPdfAgent("d2", "a.pdf").marks.map((m) => m.id)).toEqual(["2"]);
    clearPdfMarks("d2", "a.pdf");
    expect(readPdfAgent("d2", "a.pdf").marks).toEqual([]);
  });

  it("keeps each file's marks to itself", () => {
    applyPdfShow("d3", "a.pdf", { page: 0, mark: mark("x", "s") });
    expect(readPdfAgent("d3", "b.pdf").marks).toEqual([]);
    expect(readPdfAgent("d4", "a.pdf").marks).toEqual([]);
  });
});
