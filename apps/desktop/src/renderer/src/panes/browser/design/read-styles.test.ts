import { describe, expect, it } from "vitest";
import { borderLabel, elementName, firstFont, hexOf, paddingVH, px, radiusLabel, weightName } from "./read-styles";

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
    expect(borderLabel(["0px none", "0px none", "0px none", "0px none"])).toBe("No border");
    expect(borderLabel(["1px solid #000", "1px solid #000", "1px solid #000", "1px solid #000"])).toBe("1 border");
  });
});
