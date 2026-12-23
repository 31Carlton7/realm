import { describe, expect, it } from "vitest";
import { readStyles } from "./test-utils/read-styles";

/* Buttons are one component: `.btn` with a variant (primary, secondary, ghost, danger) and a size (sm,
   md, lg, icon), as the approved redesigns/tokens.css draws them. These read the real stylesheet. */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");

type Rule = { selectors: string[]; body: string };
const RULES: Rule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(/,(?![^()]*\))/).map((s) => s.trim().replace(/\s+/g, " ")),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));
const bodyOf = (selector: string) => RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join(" ");

/** The class names a rule paints as a button of its own: a `btn` or `button` class in the selector's
 *  last compound, with no `.btn` beside it, on a rule that sets a fill, a corner or a shadow. */
function buttonSkins(): Set<string> {
  const skins = new Set<string>();
  for (const { selectors, body } of RULES) {
    if (!/(^|;|\s)(background(-color)?|border-radius|box-shadow)\s*:/.test(body)) continue;
    for (const selector of selectors) {
      const last = selector.replace(/\([^()]*\)/g, "").split(/[\s>+~]+/).pop() ?? "";
      if (/\.btn(?![\w-])/.test(last)) continue;
      for (const m of last.matchAll(/\.([\w-]*(?:btn|button)[\w-]*)/g)) skins.add(m[1]!);
    }
  }
  return skins;
}

/* Skins that predate the component and have not been folded into it yet. The list only shrinks: a new
   button is a `.btn` with a variant and a size, never a class of its own. */
const UNFOLDED = [
  "ap-btn", "btn-quiet", "cx-btn", "delegation-wait-button", "dm-v-btn", "icon-btn", "ip-emoji-group-btn", "ob-btn",
  "rail-btn", "sf-btn", "sp-btn", "tile-button", "wn-button",
];

describe("buttons are one component", () => {
  it("no new button skin: every button outside the list below is a .btn", () => {
    const extra = [...buttonSkins()].filter((s) => !UNFOLDED.includes(s)).sort();
    expect(extra, "a new button skin; use .btn with a variant and a size").toEqual([]);
  });

  it("the list only names skins that still exist, so a fold has to take its name off it", () => {
    const skins = buttonSkins();
    expect(UNFOLDED.filter((s) => !skins.has(s))).toEqual([]);
  });

  it("the window's back and forward, the video bar and the context meter are folded in", () => {
    const skins = buttonSkins();
    for (const gone of ["rail-nav-btn", "video-btn", "session-usage-btn"]) expect(skins.has(gone), gone).toBe(false);
  });
});

describe("the .btn port of redesigns/tokens.css", () => {
  it("one shape: the small rung's squircle, the md rung's on lg", () => {
    const base = bodyOf(".btn");
    expect(base).toContain("--btn-h: var(--h-md)");
    expect(base).toContain("height: var(--btn-h)");
    expect(base).toContain("padding: 0 var(--sp-3)");
    expect(base).toContain("gap: var(--sp-1-5)");
    expect(base).toContain("border-radius: var(--sq-sm)");
    expect(base).toContain("corner-shape: superellipse(var(--sq-k))");
    expect(base).toContain("font-weight: var(--t-weight-medium)");
    expect(bodyOf(".btn.lg")).toContain("border-radius: var(--sq-md)");
  });

  it("three sizes, and an icon button is square at its size", () => {
    expect(bodyOf(".btn.sm")).toContain("--btn-h: var(--h-sm)");
    expect(bodyOf(".btn.sm")).toContain("padding: 0 var(--sp-2)");
    expect(bodyOf(".btn.lg")).toContain("--btn-h: var(--h-lg)");
    expect(bodyOf(".btn.lg")).toContain("padding: 0 var(--sp-4)");
    expect(bodyOf(".btn.icon")).toContain("width: var(--btn-h)");
  });

  it("four variants: secondary by default, primary and danger filled with the highlight alone, ghost bare", () => {
    const base = bodyOf(".btn");
    expect(base).toContain("--fill: var(--fill-2)");
    expect(base).toContain("box-shadow: var(--shadow-control)");
    expect(bodyOf(".btn.primary")).toContain("--fill: var(--accent-fill)");
    expect(bodyOf(".btn.primary")).toContain("box-shadow: var(--shadow-control-fill)");
    expect(bodyOf(".btn.danger")).toContain("--fill: var(--danger-fill)");
    expect(bodyOf(".btn.danger")).toContain("box-shadow: var(--shadow-control-fill)");
    expect(bodyOf(".btn.ghost")).toContain("--fill: transparent");
    expect(bodyOf(".btn.ghost")).toContain("box-shadow: none");
    // Under the pointer a ghost only lightens: a fill, never the raised edge (12-04, "instead of turning 3D").
    expect(bodyOf(".btn.ghost:hover:not(:disabled)")).toContain("--fill: var(--fill-2)");
    expect(bodyOf(".btn.ghost:hover:not(:disabled)")).not.toContain("box-shadow");
    expect(bodyOf(".sp-btn.ghost:hover:not(:disabled)")).not.toContain("box-shadow");
  });

  /* A plain button rests on --fill-2, so its hover is the next rung and its press the one past that.
     THE MUTANTS: the hover rule gone (rest and hover read the same, as they did after #918), the
     hover raised to rest specificity's worth of a variant (a `.files-root` checked on the accent
     turned grey under the pointer), and a bare-at-rest button pressing two rungs past its hover. */
  it("a plain button lightens a rung under the pointer and a rung past that when pressed", () => {
    expect(bodyOf(".btn:where(:hover:not(:disabled))")).toBe("--fill: var(--fill-3);");
    expect(bodyOf(".btn:is([data-pressed], :active:focus-visible):not(:disabled)")).toBe("--fill: var(--line-strong);");
    const barePress = bodyOf(".btn:is(.ghost, .files-root, .new-space-cancel):is([data-pressed], :active:focus-visible):not(:disabled)");
    expect(barePress).toBe("--fill: var(--fill-3);");
    expect(bodyOf(".ghost-chip:is([data-pressed], :active:focus-visible):not([data-static])")).toBe("--fill: var(--fill-3);");
  });

  it("an icon button is flat in every state, and only its fill answers", () => {
    expect(bodyOf(".btn.icon:not(.primary, .danger, .ghost)")).toContain("box-shadow: none");
    expect(bodyOf(".btn.icon:not(.primary, .danger, .ghost):hover:not(:disabled)")).toBe("--fill: var(--fill-3);");
    expect(bodyOf('.btn.icon:not(.primary, .danger, .ghost):is(.on, [aria-pressed="true"], [data-pressed]):not(:disabled)'))
      .toBe("--fill: var(--fill-3);");
    expect(bodyOf('.btn.ghost:is(.on, [aria-pressed="true"])')).not.toContain("box-shadow");
    expect(bodyOf(".icon-btn")).not.toContain("box-shadow");
    expect(bodyOf(".icon-btn:hover")).toBe("background: var(--fill-2);");
  });

  /* As two half-pixel box-shadows either side of a fitted corner, a raised button's edge parted round
     the curve and read as choppy (12-04). THE MUTANTS: the box's own corner set to 0 under the paint
     (the fall turns square), or the ring left as a box-shadow beside the painted one. */
  it("a button raised in every state paints its edge on its curve, and keeps its fitted box for the fall", () => {
    const sel = ":root[data-squircle] :is(.btn:not(.ghost, .icon), .sp-btn.secondary):not(:disabled)";
    const painted = bodyOf(sel);
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("--sq-radius-top: var(--btn-r)");
    expect(painted).toContain("--sq-ring: var(--control-ring)");
    expect(painted).toContain("--sq-light: var(--control-light)");
    expect(painted).toContain("box-shadow: var(--control-drop)");
    expect(painted).not.toContain("border-radius");
    // Every button's painter radius is a rung or the pill, so a pill button paints a pill.
    const radii = RULES.flatMap((r) => [...r.body.matchAll(/--btn-r: ([^;]+)/g)].map((m) => m[1]!.trim()));
    expect(radii.filter((v) => !/^var\(--r-(?:sm|md|pill)\)$/.test(v))).toEqual([]);
    // A ghost, an icon button and a disabled one switch their edge with their state, so they stay unpainted.
    const btnPaint = RULES.filter((r) => r.body.includes("paint(rl-squircle)")).flatMap((r) => r.selectors).filter((s) => /\.btn(?![\w-])/.test(s));
    expect(btnPaint).toEqual([sel]);
  });
});
