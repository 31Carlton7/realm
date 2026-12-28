import { describe, expect, it } from "vitest";
import { placeNote } from "./pdf-notes";

/** A page of text: lines across 10% to 90%, each 2% tall with 1% between, from 10% down. */
const lines = Array.from({ length: 25 }, (_, i) => ({ x: 0.1, y: 0.1 + i * 0.03, w: 0.8, h: 0.02 }));
const note = { w: 0.3, h: 0.05 };

describe("an agent's note on the page", () => {
  /* THE mutant: the note under the quote, over the lines the reader goes on to read. */
  it("goes where it covers the fewest words: a margin beside a full-width line", () => {
    const quote = lines[5]!;
    const at = placeNote({ w: 0.08, h: 0.05 }, quote, quote, lines);
    expect(at.x).toBeGreaterThan(0.9);
    expect(at.y).toBeCloseTo(quote.y, 5);
  });

  it("goes right of the marked words when the line ends there", () => {
    const short = [...lines.slice(0, 5), { x: 0.1, y: 0.25, w: 0.3, h: 0.02 }, ...lines.slice(6)];
    const quote = { x: 0.2, y: 0.25, w: 0.2, h: 0.02 };
    const at = placeNote({ w: 0.3, h: 0.02 }, quote, quote, short);
    expect(at.x).toBeCloseTo(0.41, 5);
  });

  it("stays clear of a note already placed", () => {
    const quote = { x: 0.1, y: 0.5, w: 0.2, h: 0.02 };
    const first = placeNote(note, quote, quote, []);
    const second = placeNote(note, quote, quote, [{ ...first, ...note }]);
    expect(second).not.toEqual(first);
  });

  it("stays on the page, and sits at the top with nothing to be about", () => {
    const corner = { x: 0.85, y: 0.95, w: 0.14, h: 0.04 };
    const at = placeNote(note, corner, corner, []);
    expect(at.x + note.w).toBeLessThanOrEqual(1);
    expect(at.y + note.h).toBeLessThanOrEqual(1);
    expect(placeNote(note, null, null, lines)).toEqual({ x: 0.04, y: 0.03 });
  });
});
