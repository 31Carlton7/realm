import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Icon, iconSvg } from "@realm/ui";

afterEach(cleanup);

/** The stroke a rendered glyph is ACTUALLY drawn with, in CSS px: its stroke-width in the 24-unit
 *  grid, scaled to the size it is drawn at. */
function drawnStroke(size: number): number {
  const { container } = render(<Icon name="settings" size={size} />);
  const svg = container.querySelector("svg")!;
  const stroked = svg.querySelector("[stroke-width]")!;
  const units = Number(stroked.getAttribute("stroke-width"));
  const grid = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
  cleanup();
  return (units * size) / grid;
}

describe("icon stroke", () => {
  it.each([
    [9, 0.5625], [10, 0.625], [12, 0.75], [14, 0.875], [15, 0.9375],
    [16, 1], [18, 1.125], [20, 1.25], [21, 1.3125],
  ])("scales the approved 1.5-unit stroke at %ipx", (size, stroke) => {
    expect(drawnStroke(size)).toBeCloseTo(stroke, 4);
  });

  it("gives inline HTML the same path data and stroke as React", () => {
    const { container } = render(<Icon name="chat" size={12} />);
    const markup = document.createElement("div");
    markup.innerHTML = iconSvg("chat", 12);
    const paths = (root: Element) => [...root.querySelectorAll("path")].map(
      (path) => [path.getAttribute("d"), path.getAttribute("stroke-width")],
    );
    expect(paths(markup)).toEqual(paths(container));
    expect(paths(markup).every(([, width]) => width === "1.5")).toBe(true);
  });
});
