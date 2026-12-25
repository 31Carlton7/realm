import { describe, expect, it } from "vitest";
import { readStyles, readTokens } from "../test-utils/read-styles";

/** Every pane's corner is one value (the owner, 12-24): 8 pt on the Mac's window curve, superellipse(1.89)
 *  over 1.71 times the radius, so 13.68 px. The rim, the sidebar, the session and the floating side panel
 *  read it, and a page's wall and a pane's picture are clipped to it.
 *  THE MUTANTS: any pane corner on its own number or curve; the value back at the window's 16 pt; a
 *  second switch for the panel's edge corners; the panel's top off the rim's line; its line off the
 *  rim's; the rim ending at the chat under a page; a picture running past the corner. */
const tokens = readTokens();
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");

const token = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)?.[1]?.replace(/\s+/g, " ").trim();
/** The declarations of every flat rule that lists `selector` among its comma-separated parts. */
const rule = (selector: string) => {
  const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()).includes(selector))
    .map((m) => m[2]!.replace(/\s+/g, " ").trim());
  expect(bodies.length, `no rule for \`${selector}\``).toBeGreaterThan(0);
  return bodies.join(" ");
};

const panel = '.panehost[data-panel="beside"] > .view-panel > .panel > .panel-body';
const corner = "var(--pane-corner)";

describe("the panes' corner", () => {
  it("is 8 pt on the window's curve, as one value", () => {
    expect(token("--pane-corner")).toBe("calc(8px * var(--frame-extent))");
    expect(token("--frame-extent")).toBe("1.71");
    expect(token("--corner-frame")).toBe("superellipse(1.89)");
    expect(8 * Number(token("--frame-extent"))).toBeCloseTo(13.68);
    // The window's own corner is the Mac's and stays as measured.
    expect(token("--r-frame")).toBe("16px");
  });

  it("is the one corner the rim, the sidebar, the session and the side panel read", () => {
    expect(rule(".workspace-frame::before")).toContain(`border-radius: ${corner} ${corner} 0 0; corner-shape: var(--corner-frame);`);
    expect(rule(".workspace-frame::after")).toContain(`border-radius: ${corner} ${corner} 0 0; corner-shape: var(--corner-frame);`);
    expect(rule(".sidebar::before")).toContain(`border-top-left-radius: ${corner}; corner-shape: var(--corner-frame);`);
    expect(rule(".main::before")).toContain(`border-top-right-radius: ${corner}; corner-shape: var(--corner-frame);`);
    expect(rule(".panel[data-top-right] > .panel-body")).toContain(`border-top-right-radius: ${corner}; corner-shape: var(--corner-frame);`);
    const body = rule(panel);
    expect(body).toContain(`border-radius: ${corner};`);
    expect(body).toContain("corner-shape: var(--corner-frame);");
  });

  it("has no second value or switch left beside it", () => {
    for (const gone of ["--pane-nest", "--pane-corner-edge", "--sq-frame"]) {
      expect(tokens, gone).not.toContain(gone);
      expect(css, gone).not.toContain(gone);
    }
  });
});

describe("the floating side panel's edge", () => {
  it("starts on the rim's line, level with the sidebar, and keeps the gap on its other sides", () => {
    expect(rule(panel)).toContain("margin: calc(0px - var(--frame-border)) calc(var(--pane-gap) - var(--frame-border)) var(--pane-gap) calc(var(--pane-gap) - var(--frame-border));");
  });

  it("draws the rim's line over the rim's ground, so it reads as the sidebar's top in either mode", () => {
    expect(rule(".workspace-frame::after")).toContain("border: var(--frame-border) solid var(--line-strong);");
    expect(rule(".workspace-frame::before")).toContain("border: var(--frame-border) solid var(--page);");
    const body = rule(panel);
    expect(body).toContain("border: var(--frame-border) solid var(--line-strong);");
    expect(body).toContain("background: linear-gradient(var(--canvas) 0 0) padding-box, linear-gradient(var(--page) 0 0) border-box;");
  });

  it("cuts the web page's native view to the panel's corner, inside its line", () => {
    expect(rule(panel)).toContain("--pane-view-radius: calc(var(--pane-corner) / var(--frame-extent) - var(--frame-border));");
  });
});

describe("a page over a split", () => {
  it("takes the rim's outline full width, so no stray line stands where the split was", () => {
    // THE MUTANT: the rim kept at `--rim-end` under a page: its edge runs down the page at the chat's end.
    for (const box of [".workspace-frame::before", ".workspace-frame::after", ".main::before"]) {
      expect(rule(box)).toContain("right: var(--rim-end);");
      expect(rule(`.app[data-page-open] ${box}`), box).toContain("right: 0;");
    }
  });
});

describe("a picture at the pane's corner", () => {
  it("is clipped to the corner, beside the floating panel and under a page", () => {
    // THE MUTANT: the session beside the floating panel, or a page's wall, left unclipped: the picture
    // runs square past the rim's round corner.
    for (const box of [".panel[data-top-right] > .panel-body", ".panel[data-rim-right] > .panel-body", ".page-overlay .page-wall-host"]) {
      const body = rule(box);
      expect(body, box).toContain(`border-top-right-radius: ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
    }
    for (const box of [".app[data-sidebar-folded] .panel[data-first-leaf] > .panel-body", ".app[data-sidebar-folded] .page-overlay .page-wall-host"]) {
      expect(rule(box), box).toContain(`border-top-left-radius: ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
    }
  });
});

describe("the floating side panel's divider", () => {
  it("lights a round-ended line down the gap's middle, clear of the corners, and takes the whole gap", () => {
    // THE MUTANTS: the line back on the chat's edge (inset-inline -1px), squaring off its corner; the
    // line run into the corners; the hit area left at the chat's edge; the box lit on hover.
    const edge = '.panehost[data-panel="beside"] > .panel-edge';
    expect(rule(`${edge}::before`)).toContain("inset: calc(var(--frame-top) + var(--pane-corner)) auto calc(var(--pane-gap) + var(--pane-corner)) calc((var(--pane-gap) - 3px) / 2); width: 3px; border-radius: var(--r-pill);");
    expect(rule(`${edge}::after`)).toContain("inset: 0 calc(var(--frame-border) - var(--pane-gap)) 0 -3px;");
    expect(rule(edge)).toContain("background: var(--chrome-ground);");
    expect(rule(edge)).toContain("clip-path: inset(var(--frame-top) calc(0px - var(--pane-gap)) 0 -4px);");
  });
});
