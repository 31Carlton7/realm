import { describe, expect, it } from "vitest";
import { marginWidth, placeNote, type Box } from "./pdf-notes";

/* A lecture page as the live check draws it: 30 lines from 12% to 70% across, one every 2.55% down
   from 10%, each 1.5% tall; the fifth is short ("The lighthouse on page 5 is a word find can count."). */
const lines: Box[] = Array.from({ length: 30 }, (_, i) => ({ x: 0.117, y: 0.1 + i * 0.0255, w: i === 4 ? 0.33 : 0.58, h: 0.015 }));
const covers = (b: Box) => lines.some((l) => b.x < l.x + l.w && l.x < b.x + b.w && b.y < l.y + l.h && l.y < b.y + b.h);

describe("an agent's note on the page", () => {
  /* THE mutant: the note at its natural width over the ends of the lines under the quote. */
  it("narrows into the empty right margin beside a quote rather than cover the lines after it", () => {
    const quote = { x: 0.157, y: lines[4]!.y, w: 0.17, h: 0.015 };
    const narrow = marginWidth(lines, 0.1)!;
    expect(narrow).toBeGreaterThan(0.2);
    const at = placeNote([{ w: 0.4, h: 0.125 }, { w: narrow, h: 0.2 }], quote, quote, lines);
    expect(covers(at)).toBe(false);
    expect(at.x).toBeGreaterThan(0.7);
  });

  /* THE mutant: the note below a box sitting on the page's last line, with empty paper under it. */
  it("slides below the last line under a box near the foot of the page", () => {
    const box = { x: 0.09, y: lines[24]!.y - 0.005, w: 0.82, h: 0.13 };
    const at = placeNote([{ w: 0.4, h: 0.075 }], box, box, [...lines, box]);
    expect(covers(at)).toBe(false);
    expect(at.y).toBeGreaterThan(lines[29]!.y + lines[29]!.h);
    expect(at.y - (box.y + box.h)).toBeLessThanOrEqual(0.16);
  });

  it("goes right of the marked words when the line ends there", () => {
    const quote = { x: 0.2, y: lines[4]!.y, w: 0.24, h: 0.015 };
    const at = placeNote([{ w: 0.2, h: 0.015 }], quote, quote, lines);
    expect(at.x).toBeCloseTo(0.45, 5);
  });

  it("covers least where nothing is free, and stays clear of a note already placed", () => {
    const full = Array.from({ length: 60 }, (_, i) => ({ x: 0, y: i / 60, w: 1, h: 1 / 120 }));
    const quote = { x: 0.1, y: 0.5, w: 0.2, h: 0.01 };
    const at = placeNote([{ w: 0.3, h: 0.05 }], quote, quote, full);
    expect(at.x + at.w).toBeLessThanOrEqual(1);
    const first = placeNote([{ w: 0.3, h: 0.05 }], quote, quote, []);
    expect(placeNote([{ w: 0.3, h: 0.05 }], quote, quote, [first])).not.toEqual(first);
  });

  it("sits at the top with nothing to be about, and has no margin to offer on a page without one", () => {
    expect(placeNote([{ w: 0.3, h: 0.05 }], null, null, lines)).toEqual({ x: 0.04, y: 0.03, w: 0.3, h: 0.05 });
    expect(marginWidth([{ x: 0.02, y: 0, w: 0.96, h: 0.1 }], 0.1)).toBeNull();
  });
});
