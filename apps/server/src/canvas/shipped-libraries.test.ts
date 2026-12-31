import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFragment } from "parse5";
import { LibraryFileSchema } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { fillInstances } from "./card-page";
import { shippedLibrariesDir, tokensCss } from "./library";

/**
 * Every library Realm ships, read whole. A new folder under apps/server/libraries is checked here
 * without a change to this file.
 */
const shipped = shippedLibrariesDir()!;
const ids = readdirSync(shipped, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
/** Names that belong to Apple: SF fonts, SF Symbols' files and their dotted names such as `heart.fill`. */
const APPLE_NAME = /\bsf[-_ ]?(?:pro|compact|mono|symbols?)\b|\bsf-|\.sfsymbols\b|\b[a-z]+(?:\.[a-z]+)*\.(?:fill|circle|square)\b/i;

/** The custom properties a library's tokens.json gives a page, by name. */
function tokenNames(dir: string): Set<string> {
  const file = join(dir, "tokens.json");
  const css = existsSync(file) ? tokensCss(JSON.parse(readFileSync(file, "utf8"))) : "";
  return new Set([...css.matchAll(/(--[\w-]+):/g)].map((m) => m[1]!));
}

describe.each(ids)("the shipped library %s", (id) => {
  const dir = join(shipped, id);
  const lib = LibraryFileSchema.parse(JSON.parse(readFileSync(join(dir, "library.json"), "utf8")));
  const bodies = lib.components.flatMap((c) => c.variants.map((v) => ({ component: c.name, file: v.file, text: readFileSync(join(dir, v.file), "utf8") })));
  const sheet = lib.styles ? readFileSync(join(dir, lib.styles), "utf8") : "";
  const sources = [{ file: lib.styles ?? "", text: sheet }, ...bodies];

  it("is named for its folder, under an open license, with components named plainly", () => {
    expect(lib.id).toBe(id);
    expect(lib.license.id).toBe("MIT");
    expect(lib.source.kind).toBe("realm");
    for (const c of lib.components) expect(c.name).toMatch(/^[A-Z][A-Za-z0-9]*$/);
    expect(new Set(lib.components.map((c) => c.name)).size).toBe(lib.components.length);
  });

  it("says what a slot is for only of a slot every variant has", () => {
    for (const c of lib.components) {
      for (const slot of Object.keys(c.slots ?? {})) {
        for (const v of c.variants) expect(readFileSync(join(dir, v.file), "utf8"), `${c.name} ${v.file}`).toContain(`<slot name="${slot}">`);
      }
    }
  });

  it("has a file for every variant, and a variant for every value of every axis", () => {
    for (const c of lib.components) {
      expect(c.variants.length, c.name).toBeGreaterThan(0);
      for (const v of c.variants) {
        expect(Object.keys(v.props).sort(), `${c.name} ${v.file}`).toEqual(Object.keys(c.properties).sort());
        for (const [axis, value] of Object.entries(v.props)) expect(c.properties[axis], `${c.name} ${axis}`).toContain(value);
        expect(existsSync(join(dir, v.file)), v.file).toBe(true);
      }
      for (const [axis, values] of Object.entries(c.properties)) {
        for (const value of values) expect(c.variants.some((v) => v.props[axis] === value), `${c.name} ${axis}=${value}`).toBe(true);
      }
      const keys = c.variants.map((v) => JSON.stringify(Object.entries(v.props).sort()));
      expect(new Set(keys).size, `${c.name} has two variants with the same values`).toBe(keys.length);
    }
  });

  it("has bodies the HTML parser takes as written", () => {
    for (const body of bodies) {
      const errors: string[] = [];
      parseFragment(body.text, { onParseError: (e) => errors.push(e.code) });
      expect(errors, body.file).toEqual([]);
    }
  });

  it("takes every colour from a token, and reads only custom properties that something sets", () => {
    const tokens = tokenNames(dir);
    const declared = new Set(sources.flatMap((s) => [...s.text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!)));
    for (const s of sources) {
      const text = s.text.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(text.match(COLOUR_LITERAL)?.[0], s.file).toBeUndefined();
      for (const [, name, after] of text.matchAll(/var\(\s*(--[\w-]+)\s*([,)])/g)) {
        // `--glass-*` are the settings of Realm's own glass (glass.ts). A var() with a fallback is a knob a card may set.
        if (name!.startsWith("--glass-") || after === ",") continue;
        expect(tokens.has(name!) || declared.has(name!), `${s.file} reads ${name}`).toBe(true);
      }
    }
  });

  it("has no script, no address and no Apple name, and every file it names is in its folder", () => {
    for (const s of sources) {
      expect(s.text, s.file).not.toMatch(/<script|\son[a-z]+\s*=|javascript:/i);
      expect(s.text, s.file).not.toMatch(/https?:|\/\/[a-z]/i);
      expect(s.text.match(APPLE_NAME)?.[0], s.file).toBeUndefined();
      for (const [, a, b, c] of s.text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/g)) {
        expect(existsSync(join(dir, a ?? b ?? c ?? "")), `${s.file} names ${a ?? b ?? c}`).toBe(true);
      }
    }
    for (const c of lib.components) expect(c.name, c.name).not.toMatch(APPLE_NAME);
  });

  it("draws every variant without a missing part", async () => {
    const roots = { board: tempDir(`shipped-${id}-`), userImport: new Set<string>(), imported: null, shipped };
    for (const c of lib.components) {
      for (const v of c.variants) {
        const variant = Object.entries(v.props).map(([a, x]) => `${a}=${x}`).join(",");
        const page = await fillInstances(`<div data-rc="${id}/${c.name}" data-variant="${variant}"></div>`, roots);
        expect(page.html, `${c.name} ${variant}`).not.toContain("data-rc-missing");
      }
    }
  });
});

describe("the iPhone kit", () => {
  const dir = join(shipped, "iphone");
  const read = (rel: string) => readFileSync(join(dir, rel), "utf8");

  it("restyles every button from the board's tint", () => {
    const sheet = read("styles.css");
    expect(tokenNames(dir).has("--color-tint")).toBe(true);
    for (const style of ["filled", "tinted", "gray", "plain", "prominent-glass"]) {
      const rule = sheet.match(new RegExp(`\\.ip-button-${style} \\.ip-button-face \\{([^}]*)\\}`))?.[1] ?? "";
      expect(rule, style).toContain("var(--color-tint)");
    }
  });

  it("gives light and dark for every colour that differs between them", () => {
    const css = tokensCss(JSON.parse(read("tokens.json")));
    expect(css).toContain('[data-mode="dark"]');
    expect(css).toMatch(/\[data-mode="dark"\] \{[^}]*--color-label: #ffffff/);
  });

  it("puts a card's own children in the Screen's slots", async () => {
    const roots = { board: tempDir("shipped-screen-"), userImport: new Set<string>(), imported: null, shipped };
    const page = await fillInstances(
      `<div data-rc="iphone/Screen"><div slot="bottom" data-rc="iphone/TabBar" data-variant="Items=3"></div><h2 class="mine">Today</h2></div>`, roots);
    expect(page.html).toMatch(/class="ip-screen-bottom"[^>]*><div slot="bottom" data-rc="iphone\/TabBar"/);
    expect(page.html).toMatch(/class="ip-screen-content"[^>]*><h2 class="mine"/);
    expect(page.html).toContain("ip-status-bar");
    expect(page.css).toContain("--color-tint");
  });
});
