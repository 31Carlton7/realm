import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no type declarations
import { CATALOG, TOKENS, build, drift, SEEDS } from "./palette.mjs";

const colorSet = (files: Map<string, string>, name: string) =>
  JSON.parse(files.get(join(CATALOG, `${name}.colorset`, "Contents.json"))!);
const components = (set: ReturnType<typeof colorSet>, dark: boolean) =>
  set.colors.find((entry: { appearances?: unknown[] }) => Boolean(entry.appearances) === dark).color.components;

function luminance(files: Map<string, string>, name: string, dark: boolean): number {
  const { red, green, blue } = components(colorSet(files, name), dark);
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2289746 * linear(Number(red)) + 0.6917385 * linear(Number(green)) + 0.0792869 * linear(Number(blue));
}

describe("the iPhone palette", () => {
  it("matches the generated Swift palette and color sets", () => {
    expect(drift(), "run: node apps/ios/scripts/palette.mjs").toEqual([]);
  });

  it("derives its neutrals from the four light and dark seeds", () => {
    const files = build();
    const lightPage = components(colorSet(files, "Page"), false);
    expect(lightPage.red).toBe("1.0000");
    expect(Number(components(colorSet(files, "Ink"), false).red)).toBeCloseTo(0.102, 2);
    expect(Number(components(colorSet(files, "Ink"), true).red)).toBeCloseTo(0.961, 2);
  });

  it("keeps fills and lines as alphas of the ink", () => {
    const files = build();
    for (const dark of [false, true]) {
      const ink = components(colorSet(files, "Ink"), dark);
      const alphas = dark ? ["0.0500", "0.0800", "0.1200", "0.0800", "0.1600"]
                          : ["0.0400", "0.0650", "0.1000", "0.0800", "0.1400"];
      for (const [index, name] of ["Fill1", "Fill2", "Fill3", "Line", "LineStrong"].entries()) {
        expect(components(colorSet(files, name), dark)).toEqual({ ...ink, alpha: alphas[index] });
      }
      expect(components(colorSet(files, "Surface"), dark).alpha).toBe("1.0000");
    }
  });

  it("deepens the accent until a white word reads on its fill", () => {
    const files = build();
    for (const dark of [false, true]) {
      expect(1.05 / (luminance(files, "AccentFill", dark) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps status and diff text readable on the strongest neutral fill", () => {
    const files = build();
    for (const dark of [false, true]) {
      const ground = luminance(files, "Hover2", dark);
      for (const name of ["Orange", "Green", "Red"]) {
        const ink = luminance(files, name, dark);
        const contrast = (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
        expect(contrast, name).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("scales the fills and lines with a theme's contrast", () => {
    const louder = build({ ...SEEDS, light: { ...SEEDS.light, contrast: 90 } });
    expect(components(colorSet(louder, "Line"), false).alpha).toBe("0.1600");
    expect(components(colorSet(louder, "Fill1"), false).alpha).toBe("0.0800");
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
    for (const [set, name] of TOKENS) expect(swift).toContain(`static let ${name} = Color("${set}")`);
    expect(new Set(TOKENS.map(([set]: string[]) => set)).size).toBe(TOKENS.length);
  });
});
