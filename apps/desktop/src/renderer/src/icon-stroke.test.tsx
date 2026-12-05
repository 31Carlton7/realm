import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Icon, iconSvg, TeammateIcon } from "@realm/ui";
import { SubagentModelMark } from "./panes/agents-tab/StateMark";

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

describe("art in the chrome", () => {
  it("keeps a teammate's eyes and star at their own weight under the chrome's 24-unit stroke rule", () => {
    // sidebar.css sets `.panel-bar svg [stroke-width] { stroke-width: 1.5 }`: 0.56px in a 64-unit square at 24px.
    const { container } = render(<div className="panel-bar"><TeammateIcon icon={{ shape: "circle", color: "blue" }} size={24} lead /></div>);
    const eyes = container.querySelector<SVGPathElement>("path[stroke-linecap]")!;
    const [cut, star] = [...container.querySelectorAll<SVGPathElement>("path[stroke-linejoin]")];
    expect(container.querySelector("[stroke-width]")).toBeNull();
    expect(Number(eyes.style.strokeWidth)).toBeCloseTo(5.333, 2);
    expect(Number(star!.style.strokeWidth)).toBeCloseTo(2.176, 2);
    expect(Number(cut!.style.strokeWidth)).toBeCloseTo(7.509, 2);
  });

  it("draws the Claude sub-agent mark as Claude's own spark, not an asterisk of strokes", () => {
    const { container } = render(<SubagentModelMark kind="claude" />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("data-brand", "claude");
    expect(svg.querySelector("[stroke]")).toBeNull();
  });
});
