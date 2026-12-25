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
    expect(rule(".main::before")).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame);`);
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

describe("the panes' sheet", () => {
  it("wears the pane's corner on all four, with the frame's line and lift", () => {
    // THE MUTANT: the sheet's bottom corners back to square (`border-radius: var(--pane-corner) var(--pane-corner) 0 0`).
    for (const box of [".main::before", ".main::after"]) {
      expect(rule(box), box).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame);`);
    }
    const line = rule(".main::after");
    expect(line).toContain("border: var(--frame-border) solid var(--line-strong); box-shadow: var(--shadow-frame);");
    expect(line).toContain("z-index: var(--z-page);");
  });

  it("stands the gap off the window's foot, and off its right edge unless the floating panel is there", () => {
    // THE MUTANT: the sheet's bottom inset back to 0, or its end left at the anchor alone, so with the
    // panel away the sheet runs to the window's edge with no gap.
    expect(rule(".main::before")).toContain("--sheet-end: calc(var(--pane-gap) - var(--frame-border));");
    expect(rule(".main::before")).toContain("inset: var(--frame-top) var(--sheet-end) var(--pane-gap) calc(0px - var(--frame-border));");
    expect(rule(".main::before")).toContain("right: max(anchor(--main-panes right, 0px), var(--sheet-end));");
    // The frame's colour is laid into the gaps and the corner cutouts, inside `.main`'s own box.
    expect(rule(".main::before")).toContain("box-shadow: var(--shadow-pane-ground);");
    expect(token("--shadow-pane-ground")).toBe("0 0 0 calc(var(--pane-gap) + var(--pane-corner)) var(--chrome-ground)");
    // What the sheet holds stops at the same gaps.
    expect(rule('.panehost:not([data-panel="beside"])')).toContain("margin: 0 calc(var(--pane-gap) - var(--frame-border)) var(--pane-gap) 0;");
    expect(rule('.panehost[data-panel="beside"] > .view-main')).toContain("margin-bottom: var(--pane-gap);");
    expect(rule(".main > .page-overlay")).toContain("inset: 0 calc(var(--pane-gap) - var(--frame-border)) var(--pane-gap) 0;");
  });

  it("ends beside the floating panel where the main panes do, placed by layout with no script writing it", () => {
    // THE MUTANT: the anchor dropped from the main panes, or not scoped to its own `.main`: the sheet runs
    // under the floating panel, or follows another window's panes. A ResizeObserver writing a variable
    // here instead costs a second style pass on every move of the divider.
    expect(rule('.panehost[data-panel="beside"] > .view-main')).toContain("anchor-name: --main-panes;");
    expect(rule(".main")).toContain("anchor-scope: --main-panes;");
    expect(css).not.toContain("--rim-end");
  });

  it("leaves the sidebar its own rim, ended at the column's edge", () => {
    // THE MUTANT: the frame's rim back to the window's full width: its line runs on across the sheet's top
    // and squares off the sheet's top-left corner.
    expect(rule(".sidebar")).toContain("anchor-name: --sidebar-column;");
    for (const box of [".workspace-frame::before", ".workspace-frame::after"]) {
      expect(rule(box), box).toContain("right: anchor(--sidebar-column right, 0px); border-right: 0; border-top-right-radius: 0;");
      expect(rule(`.app[data-sidebar-folded] ${box}`), box).toContain("display: none;");
    }
  });
});

describe("a page over a split", () => {
  it("takes the sheet's outline to the window's gap, so no stray line stands where the split was", () => {
    // THE MUTANT: the sheet kept at the chat's anchor under a page: its edge runs down the page at the chat's end.
    for (const box of [".main::before", ".main::after"]) {
      expect(rule(`.app[data-page-open] ${box}`), box).toContain("right: var(--sheet-end);");
    }
  });
});

describe("a picture at the pane's corner", () => {
  it("is clipped to the sheet's corners, beside the floating panel, at its foot and under a page", () => {
    // THE MUTANT: any of these left unclipped: the picture, or text scrolled to the foot, runs square past
    // the sheet's round corner.
    for (const box of [".panel[data-top-right] > .panel-body", ".panel[data-rim-right] > .panel-body"]) {
      expect(rule(box), box).toContain(`border-top-right-radius: ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
    }
    for (const box of [".panel[data-first-leaf] > .panel-body", ".view-panel[data-full] > .panel > .panel-body"]) {
      expect(rule(box), box).toContain(`border-top-left-radius: ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
    }
    for (const box of [".panehost > .view-main", ".panehost > .view-panel[data-full]"]) {
      expect(rule(box), box).toContain(`border-radius: 0 0 ${corner} ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
      expect(rule(box), box).toContain("--pane-view-radius: calc(var(--pane-corner) / var(--frame-extent) - var(--frame-border));");
    }
    expect(rule(".page-overlay .page-wall-host")).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame); overflow: clip;`);
  });
});

describe("the bar under the window's top-right buttons", () => {
  it("keeps room for as many as the trail shows, on the Mac and with the system's controls", () => {
    // THE MUTANT: one rule for any trail (`.app[data-trail]`) at one button's room: with the panel put
    // away the chat's ⋯ sits exactly under "Hide session" and cannot be clicked.
    const bar = ".panel[data-top-right]:not([data-tabbed]) > .panel-bar";
    expect(rule(`.app[data-trail="1"] ${bar}`)).toContain("padding-right: calc(14px + 28px + 2px - var(--pane-gap));");
    expect(rule(`.app[data-trail="2"] ${bar}`)).toContain("padding-right: calc(14px + 2 * 28px + 2px + 2px - var(--pane-gap));");
    const overlay = ':root[data-window-controls="overlay"]';
    expect(rule(`${overlay} .app[data-trail="2"] ${bar}`)).toContain("padding-right: calc(14px + 2 * 28px + 2px + 2px + var(--controls-w) - var(--pane-gap));");
    expect(css).not.toContain(":has(> .window-trail)");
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
