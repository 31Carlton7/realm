import { describe, expect, it } from "vitest";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** The window's corner is the Mac's own (the owner, 12-24): 16 pt, drawn as superellipse(1.89) over
 *  1.71 times the radius, which matched the system's mask to 0.27 px at 2x (macOS 27.3). The sidebar,
 *  the panes and the floating side panel read that one value, so they cannot drift apart.
 *  THE MUTANTS: the side panel's corner on its own number or curve; the frame back on the painter's
 *  60% curve; the edge corners not nested by the gap; the native view's radius off the panel's. */
const tokens = readTokens();
const css = readStyles();

const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1]?.replace(/\s+/g, " ").trim();
const px = (name: string) => Number(/^([\d.]+)px$/.exec(token(name) ?? "")?.[1]);
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for \`${selector}\``).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at)).replace(/\s+/g, " ").trim();
};

const panel = '.panehost[data-panel="beside"] > .view-panel > .panel > .panel-body';

describe("the window's corner", () => {
  it("is 16 pt on the Mac's curve, as one value", () => {
    expect(token("--r-frame")).toBe("16px");
    expect(token("--frame-extent")).toBe("1.71");
    expect(token("--corner-frame")).toBe("superellipse(1.89)");
    expect(token("--sq-frame")).toBe("calc(var(--r-frame) * var(--frame-extent))");
  });

  it("is the sidebar's and the panes' corner", () => {
    expect(rule(".sidebar::before")).toContain("border-top-left-radius: var(--sq-frame); corner-shape: var(--corner-frame);");
    expect(rule(".panel[data-top-right] > .panel-body")).toContain("border-top-right-radius: var(--sq-frame); corner-shape: var(--corner-frame);");
  });
});

describe("the floating side panel's corners", () => {
  it("are the window's, on the window's curve", () => {
    expect(token("--pane-corner")).toBe("var(--sq-frame)");
    const body = rule(panel);
    expect(body).toContain("border-radius: var(--pane-corner) var(--pane-corner-edge) var(--pane-corner-edge) var(--pane-corner);");
    expect(body).toContain("corner-shape: var(--corner-frame);");
  });

  it("beside the window's edge, sit concentric in its corner when nested, the gap taken off", () => {
    expect(token("--pane-corner-edge")).toBe("calc((var(--r-frame) - var(--pane-gap) * var(--pane-nest)) * var(--frame-extent))");
    const edge = px("--r-frame") - px("--pane-gap") * Number(token("--pane-nest"));
    expect([px("--pane-gap"), edge]).toEqual([8, 8]);
  });

  it("cut the web page's native view to the panel's larger corner, inside its line", () => {
    expect(rule(panel)).toContain("--pane-view-radius: calc(var(--pane-corner) / var(--frame-extent) - var(--frame-border));");
  });
});
