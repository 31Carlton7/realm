import { describe, expect, it } from "vitest";
import { alignCell, alignEdits, borderOf, borderWidthEdits, directionEdits, directionOf, elementName, firstFont, hexOf, paddingVH, px, opacityEdits, opacityPercent, radiusLabel, sizeEdits, textAlignOf, trackingPx, weightName, type Layout } from "./read-styles";

describe("reading a computed style as the inspector shows it", () => {
  it("turns rgb into the mock's bare hex, and transparent into nothing", () => {
    expect(hexOf("rgb(47, 107, 223)")).toBe("2F6BDF");
    expect(hexOf("rgba(255, 255, 255, 0.5)")).toBe("FFFFFF");
    expect(hexOf("rgba(0, 0, 0, 0)")).toBeNull();
  });
  it("drops px and keeps words", () => {
    expect(px("15px")).toBe("15");
    expect(px("normal")).toBe("normal");
  });
  it("splits padding into vertical and horizontal", () => {
    expect(paddingVH("12px 20px")).toEqual({ v: "12", h: "20" });
    expect(paddingVH("8px")).toEqual({ v: "8", h: "8" });
    expect(paddingVH("4px 8px 12px 16px")).toEqual({ v: "4 12", h: "8 16" });
  });
  it("names the font, weight and element the way a person does", () => {
    expect(firstFont('"Inter", system-ui, sans-serif')).toBe("Inter");
    expect(weightName("600")).toBe("Semibold");
    expect(elementName("main > div > a:nth-of-type(2)")).toEqual({ name: "Link", tag: "a" });
    expect(elementName("h1")).toEqual({ name: "Heading", tag: "h1" });
    expect(elementName("main > a.cta")).toEqual({ name: "Link", tag: "a.cta" });
    expect(elementName("#trial", "button")).toEqual({ name: "Button", tag: "button#trial" });
    expect(elementName("#trial")).toEqual({ name: "Element", tag: "#trial" });
  });
  it("calls a fully round corner Full and an absent border none", () => {
    expect(radiusLabel("22px", { x: 0, y: 0, w: 100, h: 44 })).toBe("Full");
    expect(radiusLabel("10px", { x: 0, y: 0, w: 168, h: 44 })).toBe("10");
    expect(borderOf(["0px none rgb(17, 24, 39)", "0px none rgb(17, 24, 39)", "0px none rgb(17, 24, 39)", "0px none rgb(17, 24, 39)"]))
      .toEqual({ width: "0", style: "none", colour: "111827" });
  });

  const flex = (over: Partial<Layout>): Layout => ({
    display: "flex", direction: "row", wrap: "nowrap", gap: "6px", justify: "normal", align: "normal", width: "Hug", height: "40", ...over,
  });
  it("takes a typed size as pixels, Fill or Hug", () => {
    expect(sizeEdits("width", "120")).toEqual([{ prop: "width", value: "120px" }]);
    expect(sizeEdits("width", "fill")).toEqual([{ prop: "width", value: "100%" }]);
    expect(sizeEdits("height", "Hug")).toEqual([{ prop: "height", value: "fit-content" }]);
    expect(sizeEdits("height", "12p")).toBeNull();
  });
  it("reads the direction off display, flex-direction and flex-wrap", () => {
    expect(directionOf(flex({ display: "block" }))).toBe("none");
    expect(directionOf(flex({ display: "grid" }))).toBe("none");
    expect(directionOf(flex({}))).toBe("row");
    expect(directionOf(flex({ display: "inline-flex", direction: "column-reverse" }))).toBe("column");
    expect(directionOf(flex({ wrap: "wrap" }))).toBe("wrap");
  });
  it("makes a flex container for row, column and wrap, and puts the old display back for none", () => {
    expect(directionEdits("column", "block")).toEqual([
      { prop: "display", value: "flex" }, { prop: "flex-direction", value: "column" }, { prop: "flex-wrap", value: "nowrap" }]);
    expect(directionEdits("wrap", "inline-block")).toEqual([
      { prop: "display", value: "inline-flex" }, { prop: "flex-direction", value: "row" }, { prop: "flex-wrap", value: "wrap" }]);
    expect(directionEdits("none", "grid")).toEqual([{ prop: "display", value: "grid" }]);
    expect(directionEdits("none", "flex")).toEqual([{ prop: "display", value: "block" }]);
  });
  it("maps the alignment grid across then down, with the main axis following the direction", () => {
    expect(alignEdits(2, "row")).toEqual([{ prop: "justify-content", value: "flex-end" }, { prop: "align-items", value: "flex-start" }]);
    expect(alignEdits(2, "column")).toEqual([{ prop: "justify-content", value: "flex-start" }, { prop: "align-items", value: "flex-end" }]);
    expect(alignEdits(7, "wrap")).toEqual([{ prop: "justify-content", value: "center" }, { prop: "align-items", value: "flex-end" }]);
    expect(alignCell(flex({ justify: "flex-end", align: "flex-start" }), "row")).toBe(2);
    expect(alignCell(flex({ justify: "flex-end", align: "flex-start" }), "column")).toBe(6);
    expect(alignCell(flex({ justify: "center", align: "center" }), "row")).toBe(4);
    expect(alignCell(flex({}), "row")).toBe(0);
    expect(alignCell(flex({ justify: "space-between" }), "row")).toBeNull();
    for (const direction of ["row", "column"] as const) {
      for (let cell = 0; cell < 9; cell++) {
        const [justify, align] = alignEdits(cell, direction).map((e) => e.value);
        expect(alignCell(flex({ justify, align }), direction)).toBe(cell);
      }
    }
  });
  it("reads a border's width, style and colour, and makes a width on a borderless element solid", () => {
    expect(borderOf(["0px none rgb(0, 0, 0)", "2px dashed rgb(255, 0, 0)", "0px none rgb(0, 0, 0)", "0px none rgb(0, 0, 0)"]))
      .toEqual({ width: "2", style: "dashed", colour: "FF0000" });
    expect(borderWidthEdits("1", "none")).toEqual([{ prop: "border-width", value: "1px" }, { prop: "border-style", value: "solid" }]);
    expect(borderWidthEdits("1", "dashed")).toEqual([{ prop: "border-width", value: "1px" }]);
    expect(borderWidthEdits("0", "none")).toEqual([{ prop: "border-width", value: "0px" }]);
    expect(borderWidthEdits("1p", "none")).toBeNull();
  });
  it("reads letter spacing, text alignment and opacity, and takes a typed opacity as a percentage", () => {
    expect(trackingPx("normal")).toBe("0");
    expect(trackingPx("-0.5px")).toBe("-0.5");
    expect([textAlignOf("start"), textAlignOf("-webkit-center"), textAlignOf("end"), textAlignOf("justify"), textAlignOf(undefined)])
      .toEqual(["left", "center", "right", "justify", "left"]);
    expect([opacityPercent("0.5"), opacityPercent(undefined)]).toEqual(["50", "100"]);
    expect(opacityEdits("40")).toEqual([{ prop: "opacity", value: "0.4" }]);
    expect(opacityEdits("140")).toBeNull();
  });
});
