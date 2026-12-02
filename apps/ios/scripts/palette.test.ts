import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no type declarations
import { CATALOG, TOKENS, build, drift, SEEDS } from "./palette.mjs";

const colorSet = (files: Map<string, string>, name: string) =>
  JSON.parse(files.get(join(CATALOG, `${name}.colorset`, "Contents.json"))!);
const components = (set: ReturnType<typeof colorSet>, dark: boolean) =>
  set.colors.find((entry: { appearances?: unknown[] }) => Boolean(entry.appearances) === dark).color.components;

describe("the iPhone palette", () => {
  it("matches the generated Swift palette and color sets", () => {
    expect(drift(), "run: node apps/ios/scripts/palette.mjs").toEqual([]);
  });

  it("derives its neutrals from the four light and dark seeds", () => {
    const files = build();
    const lightPage = components(colorSet(files, "Page"), false);
    const darkPage = components(colorSet(files, "Page"), true);
    expect(lightPage.red).toBe("1.0000");
    expect(Number(components(colorSet(files, "Fill1"), false).red)).toBeLessThan(Number(lightPage.red));
    expect(Number(components(colorSet(files, "Fill1"), true).red)).toBeGreaterThan(Number(darkPage.red));
    expect(Number(components(colorSet(files, "Ink"), false).red)).toBeCloseTo(0.102, 2);
    expect(Number(components(colorSet(files, "Ink"), true).red)).toBeCloseTo(0.961, 2);
  });

  it("lays fills on the surface as solids and keeps lines as alphas of the ink", () => {
    const files = build();
    // White with the ink at 4% on it: 255 + (26 - 255) * 0.04 = 246.
    expect(Number(components(colorSet(files, "Fill1"), false).red)).toBeCloseTo(246 / 255, 2);
    expect(components(colorSet(files, "Fill1"), false).alpha).toBe("1.0000");
    expect(components(colorSet(files, "Line"), false)).toMatchObject({ alpha: "0.0800", red: components(colorSet(files, "Ink"), false).red });
    expect(components(colorSet(files, "LineStrong"), true).alpha).toBe("0.1600");
  });

  it("deepens the accent until a white word reads on its fill", () => {
    const files = build();
    const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    for (const dark of [false, true]) {
      const { red, green, blue } = components(colorSet(files, "AccentFill"), dark);
      const luminance = 0.2289746 * linear(Number(red)) + 0.6917385 * linear(Number(green)) + 0.0792869 * linear(Number(blue));
      expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("scales the fills and lines with a theme's contrast", () => {
    const louder = build({ ...SEEDS, light: { ...SEEDS.light, contrast: 90 } });
    expect(components(colorSet(louder, "Line"), false).alpha).toBe("0.1600");
    expect(Number(components(colorSet(louder, "Fill1"), false).red)).toBeCloseTo(237 / 255, 2);
  });

  it("keeps engine colors independent of the theme seeds", () => {
    const files = build();
    expect(Number(components(colorSet(files, "Codex"), false).red)).toBeCloseTo(0.292, 2);
    expect(Number(components(colorSet(files, "Codex"), false).green)).toBeCloseTo(0.628, 2);
    expect(Number(components(colorSet(files, "Codex"), true).green)).toBeCloseTo(0.737, 2);
    for (const name of ["Claude", "Claude2", "Codex", "Codex2"]) {
      expect(files.has(join(CATALOG, `${name}.colorset`, "Contents.json"))).toBe(true);
    }
  });

  it("names every generated color once in Swift", () => {
    const files = build();
    const swift = [...files.entries()].find(([path]) => path.endsWith("Theme/Palette.swift"))![1];
    for (const [, set, name] of TOKENS) expect(swift).toContain(`static let ${name === "AccentColor" ? "accent" : name} = Color("${set}")`);
    expect(new Set(TOKENS.map(([, set]: string[]) => set)).size).toBe(TOKENS.length);
  });
});
