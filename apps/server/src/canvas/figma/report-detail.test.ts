import { describe, expect, it } from "vitest";
import type { FigmaReport, LibraryFile } from "@realm/contracts";
import { box, frame } from "./figma-fixture";
import { figmaNameOf, pictureDetail, variantMiss, withHidden } from "./report-detail";
import type { FigmaNodes } from "./types";

const report = (r: Partial<FigmaReport> & { node: string }): FigmaReport => ({
  kind: "component", name: "Row", outcome: "new", islands: [], fontsUsed: [], fontsMissing: [], drawnOut: [], unlinked: [], leftOut: [], ...r,
});

/** A made-up row component: a hidden icon a property turns on, a hidden badge nothing turns on, and a shown glyph. */
const NODES: FigmaNodes = {
  "1:1": {
    document: frame("1:1", "🖥 Desktop / 1.0 Row", box(0, 0, 200, 40), {
      type: "COMPONENT",
      children: [
        frame("1:2", "Icon", box(0, 0, 16, 16), { visible: false, componentPropertyReferences: { visible: "Show icon#1:5" },
          children: [frame("1:3", "Glyph", box(0, 0, 16, 16), { type: "TEXT" })] }),
        frame("1:4", "Badge", box(20, 0, 16, 16), { visible: false, children: [frame("1:6", "Dot", box(20, 0, 8, 8), { type: "TEXT" })] }),
        frame("1:7", "Mark", box(40, 0, 16, 16), { type: "TEXT" }),
      ],
    }),
  },
};

describe("hidden layers", () => {
  it("names the hidden layer a property turns on, once, for an empty box inside it, and drops its no-picture line", () => {
    const [r] = withHidden([report({
      node: "1:1",
      islands: [
        { node: "1:3", name: "Glyph", reason: "font not on this Mac: Glyph Sans" },
        { node: "1:6", name: "Dot", reason: "font not on this Mac: Glyph Sans" },
      ],
      leftOut: ["No picture of Glyph was given, so it is an empty box.", "No picture of Dot was given, so it is an empty box.", "A dashed stroke is drawn solid."],
    })], NODES, {});
    // Named by the layer a person turns on, not the glyph inside it.
    expect(r!.hidden).toEqual([{ node: "1:2", name: "Icon" }]);
    // The badge nothing can turn on never shows, so it is not said at all.
    expect(r!.leftOut).toEqual(["A dashed stroke is drawn solid."]);
  });

  it("keeps the no-picture line for a shown layer Figma gave no picture of", () => {
    const [r] = withHidden([report({
      node: "1:1",
      islands: [{ node: "1:7", name: "Mark", reason: "font not on this Mac: Glyph Sans" }],
      leftOut: ["No picture of Mark was given, so it is an empty box."],
    })], NODES, {});
    expect(r!.hidden).toBeUndefined();
    expect(r!.leftOut).toEqual(["No picture of Mark was given, so it is an empty box."]);
  });

  it("leaves a layer Figma gave a picture of alone, hidden or not", () => {
    const given = report({ node: "1:1", islands: [{ node: "1:3", name: "Glyph", reason: "vector" }] });
    expect(withHidden([given], NODES, { "1:3": "<svg/>" })).toEqual([given]);
  });
});

describe("a variant's miss", () => {
  it("is its worst difference against what is allowed, in a designer's words", () => {
    expect(variantMiss("It does not look like Figma's: a shape differs over 50 px² (40 allowed); “Save” is 30% heavier (10% allowed).")).toEqual({
      weight: 3, what: "“Save” is 30% heavier",
    });
    expect(variantMiss("It does not look like Figma's: a shape differs over 312 px² (40 allowed).").what).toBe("a shape is drawn differently over 312 px²");
  });

  it("weighs a variant of another size, or one that could not be drawn, above any measured one", () => {
    expect(variantMiss("Our picture is 10 × 10 and Figma's is 12 × 10.")).toEqual({ weight: Infinity, what: "it comes out a different size from Figma's" });
    expect(variantMiss("It could not be drawn: the window went away.").weight).toBe(Infinity);
  });
});

describe("a picture component", () => {
  const component = (why: string | null): LibraryFile["components"][number] => ({
    name: "Badge", properties: {},
    variants: [
      { props: { Tone: "Warm", Size: "LG", Kind: "Text" }, file: "c/badge-1.html" },
      { props: { Tone: "Warm", Size: "LG", Kind: "Icon" }, file: "c/badge-2.html" },
      { props: { Tone: "Cold", Size: "SM", Kind: "Text" }, file: "c/badge-3.html" },
      { props: { Tone: "Cold", Size: "SM", Kind: "Icon" }, file: "c/badge-4.html" },
    ],
    ...(why === null ? {} : { picture: { why } }),
  });

  it("counts the variants that did not match, of all of them, and names the one that differed most", () => {
    const why = [
      "Warm, LG, Text: It does not look like Figma's: a shape differs over 60 px² (40 allowed).",
      "Warm, LG, Icon: It does not look like Figma's: a shape differs over 400 px² (40 allowed); “Go” sits 2 px off (1 px allowed).",
      "Cold, SM, Icon: It does not look like Figma's: text differs over 90 px² (60 allowed).",
    ].join(" ");
    expect(pictureDetail(component(why))).toEqual({ failed: 3, variants: 4, worst: { name: "Warm / LG / Icon", what: "a shape is drawn differently over 400 px²" } });
  });

  it("is nothing for a component that is not a picture", () => {
    expect(pictureDetail(component(null))).toBeNull();
  });
});

describe("Figma's own name", () => {
  it("is kept only where the made name differs, without angle brackets", () => {
    expect(figmaNameOf(NODES, "1:1", "DesktopRow")).toBe("🖥 Desktop / 1.0 Row");
    expect(figmaNameOf(NODES, "1:1", "🖥 Desktop / 1.0 Row")).toBeUndefined();
    expect(figmaNameOf(NODES, "9:9", "Gone")).toBeUndefined();
    const hostile: FigmaNodes = { "2:1": { document: frame("2:1", "<script>alert(1)</script> Kit", box(0, 0, 10, 10)) } };
    expect(figmaNameOf(hostile, "2:1", "ScriptAlert1ScriptKit")).toBe("scriptalert(1)/script Kit");
    const bare: FigmaNodes = { "2:2": { document: frame("2:2", "<>", box(0, 0, 10, 10)) } };
    expect(figmaNameOf(bare, "2:2", "Untitled")).toBeUndefined();
  });
});
