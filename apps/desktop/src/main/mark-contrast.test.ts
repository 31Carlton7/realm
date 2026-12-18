import { hexToOklch, oklchToHex, parseOklch, srgbLuminance } from "@realm/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_MARK_FLOOR, markLadder, markLineScript, type MarkLadder } from "./mark-contrast";

const ROSE = "oklch(0.776 0.0945 304.99)";
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const yOf = (hex: string) => srgbLuminance(channels(hex));
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

describe("the ladder a line may climb", () => {
  const rose = markLadder(ROSE);

  it("holds the accent's hue and chroma and walks its lightness both ways", () => {
    const accent = parseOklch(ROSE);
    expect(rose.rungs[rose.accent]![0]).toBe(oklchToHex(accent));
    const below = rose.rungs.slice(0, rose.accent), above = rose.rungs.slice(rose.accent + 1);
    // Down past 3:1 on white and up past 3:1 on mid grey: a ladder that only darkens cannot lighten.
    expect(below.length).toBeGreaterThan(100);
    expect(above.length).toBeGreaterThan(50);
    // Every rung is the accent's own chroma and hue at a lightness on the 0.002 grid through it.
    const grid = new Set<string>();
    for (let k = -500; k <= 500; k++) grid.add(oklchToHex({ ...accent, l: Math.min(1, Math.max(0, accent.l + k * 0.002)) }));
    for (const [hex] of rose.rungs) expect(grid.has(hex), hex).toBe(true);
    expect(hexToOklch(rose.rungs[0]![0]).l).toBeLessThan(0.1);
    expect(hexToOklch(rose.rungs[rose.rungs.length - 1]![0]).l).toBeGreaterThan(0.9);
  });

  it("emits 8-bit hexes once each, in order of lightness, with the luminance of exactly that hex", () => {
    const hexes = rose.rungs.map(([hex]) => hex);
    expect(new Set(hexes).size).toBe(hexes.length);
    for (const [hex, y] of rose.rungs) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(y).toBe(yOf(hex));
    }
    const ys = rose.rungs.map(([, y]) => y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });

  it("reads oklch, hex and rgb, and gives nothing for what it cannot read", () => {
    const realm = markLadder("#3d9aff");
    expect(realm.rungs[realm.accent]![0]).toBe("#3d9aff");
    const fallback = markLadder("rgb(76, 141, 255)");
    expect(fallback.rungs[fallback.accent]![0]).toBe("#4c8dff");
    for (const unreadable of ["var(--accent)", "oklch(60% 0.1 20)", "", "blue"]) expect(markLadder(unreadable)).toEqual({ rungs: [], accent: -1 });
  });
});

/* The page side, run in jsdom from the very source the page gets. jsdom has no layout and no
   elementsFromPoint, so each test says what lies under a point; colours are set as longhands, which
   jsdom reports back the way a browser's computed style does. */
type Mark = { line(points: number[][], wash: number): string; lum(rgb: number[]): number };
let under: (x: number, y: number) => Element[];
const own = vi.fn((_n: Element) => false);
const helper = (accent = ROSE): Mark => new Function(`return ${markLineScript(accent)}`)()(own);
const layer = (background: string, extra: Partial<CSSStyleDeclaration> = {}) => {
  const n = document.createElement("div");
  n.style.backgroundColor = background;
  Object.assign(n.style, extra);
  document.body.appendChild(n);
  return n;
};
/** Two points well inside the viewport, the first over `a` and the second over `b`. */
const over = (a: Element[], b: Element[] = a) => { under = (x) => (x < 100 ? a : b); return [[50, 50, 1], [150, 50, 1]]; };
const html = () => document.documentElement;

beforeEach(() => {
  under = () => [];
  document.elementsFromPoint = (x: number, y: number) => under(x, y);
});
afterEach(() => {
  document.body.innerHTML = "";
  document.body.style.backgroundColor = "";
  vi.restoreAllMocks();
});

/** The rung `line` returned, checked for what it promises: it clears the floor against every ground,
 *  and no rung nearer the accent does. */
function expectNearestClearing(ladder: MarkLadder, line: string, grounds: number[]) {
  const at = ladder.rungs.findIndex(([hex]) => hex === line);
  expect(at, `${line} is a rung`).toBeGreaterThanOrEqual(0);
  for (const g of grounds) expect(ratio(ladder.rungs[at]![1], g)).toBeGreaterThanOrEqual(PAGE_MARK_FLOOR);
  const d = Math.abs(at - ladder.accent);
  for (let i = 0; i < ladder.rungs.length; i++) {
    if (Math.abs(i - ladder.accent) >= d) continue;
    expect(grounds.some((g) => ratio(ladder.rungs[i]![1], g) < PAGE_MARK_FLOOR), `rung ${i} is nearer and also clears`).toBe(true);
  }
}

describe("the line, measured against the page", () => {
  const rose = markLadder(ROSE);

  it("is floored on white, and the darker of two light grounds binds", () => {
    const white = helper().line(over([layer("#ffffff")]), 0);
    expect(white).toBe("#a588c6");
    expectNearestClearing(rose, white, [1]);
    const both = helper().line(over([layer("#ffffff")], [layer("#f6f8fa")]), 0);
    expect(both).toBe("#a084c2");
    expectNearestClearing(rose, both, [1, yOf("#f6f8fa")]);
  });

  it("keeps the accent itself, as given, on a dark page", () => {
    expect(helper().line(over([layer("#121212")]), 0.12)).toBe(ROSE);
  });

  it("LIGHTENS on a mid grey, where darkening would take a pastel to near black", () => {
    const line = helper().line(over([layer("#616161")]), 0);
    expect(line).toBe("#c6a9e9");
    expect(yOf(line)).toBeGreaterThan(yOf(rose.rungs[rose.accent]![0]));
    expectNearestClearing(rose, line, [yOf("#616161")]);
  });

  it("composites a translucent layer over what is under it, rather than taking it as opaque", () => {
    // 10% of #121212 over white is #e7e7e7: a light ground, where the dark layer alone would keep the accent.
    const line = helper().line(over([layer("rgba(18, 18, 18, 0.1)"), layer("#ffffff")]), 0);
    expectNearestClearing(rose, line, [yOf("#e7e7e7")]);
  });

  it("counts the wash over the ground as the line's inner side, at the picker's 12% and design mode's 6%", () => {
    const bare = helper().line(over([layer("#ffffff")]), 0);
    for (const wash of [0.06, 0.12]) {
      // The exact mix, a channel step either way: what the compositor's rounding may paint.
      const mix = channels(rose.rungs[rose.accent]![0]).map((c) => wash * c * 255 + (1 - wash) * 255);
      const washed = [Math.floor, Math.ceil].map((round) => srgbLuminance(mix.map((c) => round(c) / 255)));
      const line = helper().line(over([layer("#ffffff")]), wash);
      expect(line).not.toBe(bare);
      expectNearestClearing(rose, line, [1, ...washed]);
    }
    expect(helper().line(over([layer("#ffffff")]), 0.06)).toBe("#a185c3");
    expect(helper().line(over([layer("#ffffff")]), 0.12)).toBe("#9e82c0");
    // Only a point flagged as inside meets the wash.
    under = () => [layer("#ffffff")];
    expect(helper().line([[50, 50, 0]], 0.12)).toBe(bare);
  });

  it("reads the browser's own Canvas colour when nothing on the page is painted", () => {
    const real = window.getComputedStyle.bind(window);
    let canvas = "rgb(18, 18, 18)";
    vi.spyOn(window, "getComputedStyle").mockImplementation((n: Element) =>
      n.localName === "realm-ground-probe" ? ({ backgroundColor: canvas } as CSSStyleDeclaration) : real(n));
    const points = over([layer("transparent"), document.body, html()]);
    expect(helper().line(points, 0)).toBe(ROSE);
    canvas = "rgb(255, 255, 255)";
    expect(helper().line(points, 0)).toBe("#a588c6");
    expect(document.querySelector("realm-ground-probe")).toBeNull();
  });

  it("carries the body's colour to the canvas when the point is below the body's box", () => {
    document.body.style.backgroundColor = "#ffffff";
    expect(helper().line(over([html()]), 0)).toBe("#a588c6");
  });

  it("drops a point over a picture as unknown, and measures the rest", () => {
    const picture = layer("#ffffff", { backgroundImage: "url(hero.png)" });
    expect(helper().line(over([picture], [layer("#121212")]), 0)).toBe(ROSE);
    const img = document.createElement("img");
    expect(helper().line(over([img, layer("#ffffff")], [layer("#121212")]), 0)).toBe(ROSE);
    expect(helper().line(over([layer("#ffffff", { filter: "blur(2px)" })], [layer("#121212")]), 0)).toBe(ROSE);
  });

  it("keeps the accent with nothing it could read: no points on screen, or only unknown ones", () => {
    under = () => [layer("#ffffff")];
    expect(helper().line([[-5, 50, 1], [50, -5, 1], [99999, 50, 1]], 0)).toBe(ROSE);
    expect(helper().line(over([layer("#ffffff", { backgroundImage: "linear-gradient(red, blue)" })]), 0)).toBe(ROSE);
    expect(helper("var(--accent)").line(over([layer("#ffffff")]), 0)).toBe("var(--accent)");
  });

  it("skips Realm's own nodes and reads through to the page", () => {
    const ours = layer("#121212");
    own.mockImplementation((n: Element) => n === ours);
    expect(helper().line(over([ours, layer("#ffffff")]), 0)).toBe("#a588c6");
    own.mockImplementation(() => false);
  });

  it("measures luminance as the palette does, to four places", () => {
    const mark = new Function(`return ${markLineScript(ROSE)}`)()(own) as Mark;
    for (const hex of ["#f6f8fa", "#121212", "#c4a7e7", "#616161", "#ffffff", "#000000"]) {
      const rgb = channels(hex).map((c) => Math.round(c * 255));
      expect(mark.lum(rgb)).toBeCloseTo(srgbLuminance(channels(hex)), 4);
    }
  });
});
