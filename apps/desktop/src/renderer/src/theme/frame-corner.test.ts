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
    expect(rule(".workspace-frame::before")).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame);`);
    expect(rule(".workspace-frame::after")).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame);`);
    expect(rule(".sidebar::before")).toContain(`border-radius: ${corner}; corner-shape: var(--corner-frame);`);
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

  it("draws its line over the rim's ground, so the pane's edge reads as the sidebar's at any translucency", () => {
    // THE MUTANT: the sheet's border dropped, so the line lies on the see-through pane ground and a pane at
    // 0 shows the window's material through it, near black along the top and left in light mode.
    expect(rule(".main::before")).toContain("border: var(--frame-border) solid var(--page);");
  });

  it("stands the gap off the window's foot, and off its right edge unless the floating panel is there", () => {
    // THE MUTANT: the sheet's bottom inset back to 0, or its end left at `--rim-end` alone, so with the
    // panel away the sheet runs to the window's edge with no gap.
    expect(rule(".main::before")).toContain("--sheet-end: max(calc(var(--rim-end) + var(--rim-edge)), calc(var(--pane-gap) - var(--frame-border)));");
    expect(rule(".main::before")).toContain("inset: var(--frame-top) var(--sheet-end) var(--pane-gap) calc(0px - var(--frame-border));");
    // The frame's colour is laid into the gaps and the corner cutouts, inside `.main`'s own box.
    expect(rule(".main::before")).toContain("box-shadow: var(--shadow-pane-ground);");
    expect(token("--shadow-pane-ground")).toBe("0 0 0 calc(var(--pane-gap) + var(--pane-corner)) var(--chrome-ground)");
    // What the sheet holds stops at the same gaps.
    expect(rule('.panehost:not([data-panel="beside"])')).toContain("margin: 0 calc(var(--pane-gap) - var(--frame-border)) var(--pane-gap) 0;");
    expect(rule('.panehost[data-panel="beside"] > .view-main')).toContain("margin-bottom: var(--pane-gap);");
    expect(rule(".main > .page-overlay")).toContain("inset: 0 calc(var(--pane-gap) - var(--frame-border)) var(--pane-gap) 0;");
  });

  it("leaves the sidebar a sheet of its own, ended where the column's gap begins", () => {
    // THE MUTANTS: the frame's rim back to the window's full width, so its line runs on across the chat's
    // top; or ended at the column's box, so the sidebar's sheet runs into the gap with no space to the chat.
    for (const box of [".workspace-frame::before", ".workspace-frame::after"]) {
      expect(rule(box), box).toContain("right: calc(100% - var(--frame-border) - var(--rim-w) * var(--rim-open));");
      expect(rule(box), box).toContain("inset: var(--frame-top) 0 var(--pane-gap);");
      expect(rule(`.app[data-sidebar-folded] ${box}`), box).toContain("display: none;");
    }
    // The frame's colour fills the gap beside the sheet and the gap below it, and nothing over the rail.
    expect(rule(".workspace-frame::before")).toContain("clip-path: inset(0 calc(0px - var(--pane-gap)) calc(0px - var(--pane-gap)) 0);");
    // The gap is the column's: its resize handle, with the lit line down the gap's middle.
    expect(rule(".sb-resize")).toContain("width: var(--sidebar-gap);");
    expect(rule(".sb-resize::after")).toContain("inset-inline-start: calc((var(--pane-gap) - 3px) / 2); width: 3px; border-radius: var(--r-pill);");
  });
});

describe("the rims' ends, from numbers rather than from the laid-out boxes", () => {
  it("has no anchor on either rim, which cost the side panel's drag a layout pass on every move", () => {
    // THE MUTANT: the frame's rim ended at an anchor on the column's gap again, or the panes' at one on
    // the chat: measured over eight launches, either kept a layout pass a move that both gone saves.
    for (const box of [".workspace-frame::before", ".workspace-frame::after", ".main::before", ".main::after", ".sb-resize", ".panehost > .view-main"]) {
      expect(css.includes(box) ? rule(box) : "", box).not.toMatch(/anchor/);
    }
    expect(css).not.toMatch(/anchor-name:\s*--sidebar-gap/);
  });

  it("folds the frame's rim on the column's own curve, from the column's width, without restyling inside the frame", () => {
    // THE MUTANTS: the copy of the fold on another curve or length, so the rim and the column part mid-fold
    // (the cut takes it with the column: styles.test.ts, "on the column's clock"); or either number
    // inherited, so a fold or a sidebar drag restyles every element of a long chat.
    const fold = /transition: --sidebar-open ([^;]+);/.exec(rule(".sidebar"))?.[1];
    expect(fold).toBe("var(--dur-move) var(--ease-in-out-strong)");
    expect(rule(".workspace-frame")).toContain(`transition: --rim-open ${fold};`);
    expect(rule(".app[data-sidebar-collapsed] > .workspace-frame")).toContain("--rim-open: 0;");
    for (const box of [".workspace-frame::before", ".workspace-frame::after"]) expect(rule(box), box).toContain("--rim-w: inherit; --rim-open: inherit;");
    expect(css).toMatch(/@property --rim-w \{ syntax: "<length>"; inherits: false;/);
    expect(css).toMatch(/@property --rim-open \{ syntax: "<number>"; inherits: false;/);
  });

  it("moves the panes' rim on the panel's own transition, and only while the panel floats beside them", () => {
    // THE MUTANTS: the rim's end on another curve or length than the panel's width, so the chat's corner
    // and the panel part mid-move; or run when the panel goes, so the sheet creeps to the gap instead of
    // standing there at once; or its end inherited, so a drag restyles every element of a long chat.
    const width = /transition: width ([^;]+);/.exec(rule(".panehost > .view-panel"))?.[1];
    expect(width).toBe("var(--dur-move) var(--ease-drawer)");
    expect(rule('.main:has(> .panehost[data-panel="beside"])')).toContain(`transition: --rim-end ${width};`);
    expect(rule(".panehost[data-session-away] > .view-panel")).toContain("transition-duration: var(--dur-enter);");
    expect(rule(".main:has(> .panehost[data-session-away])")).toContain("transition-duration: var(--dur-enter);");
    expect(rule(".main")).not.toMatch(/transition/);
    for (const box of [".main::before", ".main::after"]) expect(rule(box), box).toContain("--rim-end: inherit; --rim-edge: inherit;");
    expect(css).toMatch(/@property --rim-end \{ syntax: "<length-percentage>"; inherits: false;/);
    expect(css).toMatch(/@property --rim-edge \{ syntax: "<length>"; inherits: false;/);
  });
});

describe("a page over a split", () => {
  it("takes the sheet's outline to the window's gap, so no stray line stands where the split was", () => {
    // THE MUTANT: the sheet kept at `--rim-end` under a page: its edge runs down the page at the chat's end.
    for (const box of [".main::before", ".main::after"]) {
      expect(rule(`.app[data-page-open] ${box}`), box).toContain("--sheet-end: calc(var(--pane-gap) - var(--frame-border));");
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

  it("lays the line's ground a line's width on inside it over a background, so a picture's corner meets no see-through sliver", () => {
    // THE MUTANTS: the band dropped: between the picture's corner and the line's inner edge the see-through
    // ground shows the window's material, a dark arc at Pane translucency 0 (12-26); or the band laid with
    // the background Off too, where the panes paint nothing over it and it reads as a second line.
    expect(token("--shadow-pane-seat")).toBe("inset 0 0 0 var(--frame-border) var(--page)");
    expect(rule(":root:not([data-background-off]) body:not([data-media-viewer]) .main::before")).toContain("box-shadow: var(--shadow-pane-ground), var(--shadow-pane-seat);");
    const laid = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[2]!.includes("--shadow-pane-seat")).map((m) => m[1]!.replace(/\s+/g, " ").trim());
    expect(laid).toEqual([":root:not([data-background-off]) body:not([data-media-viewer]) .main::before"]);
  });

  it("keeps the band out of the media viewer's sheet, where its stage paints nothing over it", () => {
    // THE MUTANT: the viewer left out of the band's selector. Its sheet is the opaque canvas, and over a
    // video, a sound or a text file the stage is clear, so the band stood beside the line as a second one
    // (in default light a #f6f6f6 strip on white, the line read twice as thick).
    expect(rule("body[data-media-viewer] .main::before")).toContain("background: var(--canvas);");
    const band = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[2]!.includes("--shadow-pane-seat"))![1]!.replace(/\s+/g, " ").trim();
    const main = document.createElement("div"); main.className = "main"; document.body.append(main);
    const laid = () => main.matches(band.replace(/::before$/, ""));
    try {
      expect(laid(), "the band under the panes").toBe(true);
      document.body.dataset["mediaViewer"] = "";
      expect(laid(), "the band under the media viewer").toBe(false);
    } finally { delete document.body.dataset["mediaViewer"]; main.remove(); }
  });
});

describe("the bar under the window's top-right buttons", () => {
  it("keeps room for as many as the trail shows, on the Mac and with the system's controls", () => {
    // THE MUTANT: one rule for any trail (`.app[data-trail]`) at one button's room: with the panel put
    // away the chat's ⋯ sits exactly under "Hide session" and cannot be clicked.
    const bar = ".panel[data-top-right]:not([data-tabbed]) > .panel-bar";
    expect(rule(`.app[data-trail="1"] ${bar}`)).toContain("padding-right: calc(28px + 2px);");
    expect(rule(`.app[data-trail="2"] ${bar}`)).toContain("padding-right: calc(2 * 28px + 2px + 2px);");
    const overlay = ':root[data-window-controls="overlay"]';
    expect(rule(`${overlay} .app[data-trail="2"] ${bar}`)).toContain("padding-right: calc(14px + 2 * 28px + 2px + 2px + var(--controls-w) - var(--pane-gap));");
    expect(css).not.toContain(":has(> .window-trail)");
  });

  it("ends the trail's last button on the right edge of the sheet under it (12-25)", () => {
    // THE MUTANT: the trail back at the bar's own 14px, about 6 pt short of the pane's edge.
    expect(rule(".window-trail")).toContain("right: var(--pane-gap);");
  });
});

describe("the title row's ticks", () => {
  it("stand on the centre of the gutter between the sheets under them", () => {
    // THE MUTANTS: the left tick back on the first pane's bar, at the chat's edge rather than the gap's
    // centre; the side panel's tick back at its column's left, 3 px short of the gap's centre.
    expect(rule(".panel[data-first-leaf] > .panel-bar::before")).toContain("content: none;");
    expect(rule(".sb-resize::before")).toContain("left: calc((var(--sidebar-gap) - var(--frame-border) - var(--hairline-w)) / 2);");
    expect(rule(".sidebar[data-collapsed] .sb-resize::before")).toContain("content: none;");
    expect(rule('.panehost[data-panel="beside"] > .view-panel > .panel[data-window-top] > .panel-bar::before'))
      .toContain("left: calc(var(--pane-gap) / 2 - var(--frame-border) - var(--hairline-w) / 2);");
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
