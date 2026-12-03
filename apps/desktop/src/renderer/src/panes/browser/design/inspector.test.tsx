// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DesignElement } from "@realm/contracts";
import { Inspector } from "./Inspector";

const element: DesignElement = {
  selector: "main > div > a", url: "http://localhost:3000/", text: "Start free trial", rect: { x: 0, y: 0, w: 168, h: 44 }, parents: ["body"],
  source: { file: "src/Hero.tsx", line: 42, column: null },
  styles: {
    type: { family: '"Inter", sans-serif', size: "15px", weight: "600", leading: "20px", tracking: "0px" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
    spacing: { padding: "12px 20px", margin: "0px" },
    shape: { radius: "10px", border: ["0px none", "0px none", "0px none", "0px none"] },
  },
};

describe("the design inspector", () => {
  it("asks for a click before anything is selected", () => {
    render(<Inspector element={null} />);
    expect(screen.getByText("Click to select")).toBeTruthy();
  });
  it("reads the picked element into Text, Type, Colour, Spacing and Shape", () => {
    const { container } = render(<Inspector element={element} />);
    for (const title of ["Text", "Type", "Colour", "Spacing", "Shape"]) expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText("Link")).toBeTruthy();
    expect(screen.getByText("Start free trial")).toBeTruthy();
    expect(screen.getByText("Inter")).toBeTruthy();
    expect(screen.getByText("Semibold")).toBeTruthy();
    expect(screen.getByText("2F6BDF")).toBeTruthy();
    expect(screen.getByText("FFFFFF")).toBeTruthy();
    expect(container.querySelector('[title="Padding, top and bottom"]')?.textContent).toBe("V12");
    expect(container.querySelector('[title="Padding, left and right"]')?.textContent).toBe("H20");
    expect(screen.getByText("10")).toBeTruthy();
    expect(container.textContent).toContain("Hero.tsx:42");
  });
});
