import { describe, expect, it } from "vitest";
import { readStyles } from "./test-utils/read-styles";

/* A hovered background tab fades only where its × is. The mask sits on the label, which ends at the
   tab's end padding, so its stops are measured from the ×; on the title, a centred short name lost its
   last letters with the × far away. tab-hover-fade-live.mjs checks the pixels and the clicks. */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const bodyOf = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
};
/** The lengths a declaration lists, in order; "0" counts as 0px. */
const lengths = (body: string, prop: string): number[] =>
  (body.match(new RegExp(`${prop}:([^;]+)`))?.[1] ?? "").trim().split(/[\s,()]+/).filter((v) => /^-?\d/.test(v)).map(parseFloat);
const nth = (body: string, prop: string, i: number): number => lengths(body, prop)[i] ?? NaN;

describe("tab hover fade", () => {
  const mask = bodyOf(".pane-tab:where(:not([data-active], [data-sound])) .pane-tab-label");
  const [clear = NaN, full = NaN] = (mask.match(/mask-image:[^;]*/)?.[0].match(/\d+px/g) ?? []).map(parseFloat);

  it("masks the label, never the title", () => {
    expect(mask).toContain("--tab-veil");
    expect(bodyOf(".pane-tab:not([data-active]) .pane-tab-label")).toContain("transition: --tab-veil");
    expect(css).not.toMatch(/\.pane-tab-title \{[^}]*mask-image/);
    expect(bodyOf(".pane-tab:not([data-active]):is(:hover, :focus-within) .pane-tab-label")).toContain("--tab-veil: 1");
  });

  it("leaves the click layer the tab's padding", () => {
    expect(mask).toContain("mask-clip: no-clip");
  });

  it("clears the ×, its hover disc included, from the label's right edge and no further", () => {
    const tabPadEnd = nth(bodyOf(".pane-tab"), "padding", 1);
    const closeRight = nth(bodyOf(".pane-tab:not([data-active]) .pane-tab-close"), "right", 0);
    const closeW = nth(bodyOf(".pane-tab .pane-tab-close"), "width", 0);
    const disc = -nth(bodyOf(":is(.pane-tab-close, .documents-tab-close, .tabs-list-close)::before"), "inset", 0);
    expect(closeRight).toBe(tabPadEnd);
    expect(clear).toBeGreaterThanOrEqual(closeW + disc);
    expect(clear).toBeLessThanOrEqual(closeW + disc + 2);
    expect(full - clear).toBe(12);
  });

  it("drops the mask where a pin is cut to its glyph", () => {
    expect(bodyOf("  .pane-tab[data-pinned] .pane-tab-label")).toContain("mask-image: none");
    expect(bodyOf(".pane-strip[data-pins-crowd] .pane-tab[data-pinned] .pane-tab-label")).toContain("mask-image: none");
  });
});
