import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no type declarations
import { APP_ICONS, FILLED_ICONS, appIconNames, sources } from "./marks.mjs";

/** Every Swift file the app and its extensions draw their glyphs in. */
const roots = ["Realm", "RealmShare", "RealmActivity"].map((dir) => new URL(`../${dir}/`, import.meta.url));
const files = roots.flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".swift"))
  .map((path) => ({ path, text: readFileSync(new URL(path, root), "utf8") })));
const theme = readFileSync(new URL("../Realm/Theme/Hugeicon.swift", import.meta.url), "utf8");
const kept = new Set([...theme.match(/static let symbols: Set<String> = \[(.*)\]/)![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!));

describe("the iPhone's icons", () => {
  it("are Hugeicons, not SF Symbols, wherever the app draws one", () => {
    const stray = files.filter(({ path }) => path !== "Theme/Hugeicon.swift")
      .filter(({ text }) => /\b(systemName|systemImage):/.test(text)).map(({ path }) => path);
    expect(stray).toEqual([]);
  });

  it("name a glyph the catalog holds, or one of the few kept as SF Symbols", () => {
    const held = new Set<string>(appIconNames());
    const asked = files.flatMap(({ path, text }) => [...text.matchAll(/(?:Hugeicon\(|Hugeicon\.image\(|Hugeicon\.inline\(|hugeicon: |icon: |symbol: |glyph: )"([A-Za-z.]+)"/g)]
      .map((m) => `${path}: ${m[1]}`));
    const missing = asked.filter((line) => !held.has(line.split(": ")[1]!) && !kept.has(line.split(": ")[1]!));
    expect(missing).toEqual([]);
    expect(asked.length).toBeGreaterThan(60);
  });

  it("draw only glyphs Icon.tsx names, and fill only ones they list", async () => {
    const s = await sources();
    for (const name of APP_ICONS as string[]) expect(s.icons[name], name).toBeDefined();
    for (const name of FILLED_ICONS as string[]) expect(APP_ICONS, name).toContain(name);
  }, 30_000);

  it("keep as SF Symbols only the glyphs that have no drawing here", () => {
    expect([...kept].sort()).toEqual(["apple.logo", "circle", "circle.fill", "progress.indicator", "qrcode.viewfinder", "square.and.arrow.up"]);
  });
});
