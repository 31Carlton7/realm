import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scaleTextSizes } from "./text-scale";
import { readStyles } from "../test-utils/read-styles";

function repoFile(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) { const p = join(dir, rel); if (existsSync(p)) return p; dir = dirname(dir); }
  throw new Error(`cannot locate ${rel} from ${process.cwd()}`);
}

const one = (css: string) => scaleTextSizes(css).replace(/\s+/g, " ").trim();

describe("scaling the stylesheet's text sizes", () => {
  it("scales a ladder size and keeps the micro floor", () => {
    expect(one(".a { font-size: var(--t-small); }"))
      .toBe(".a { font-size: max(var(--t-micro), calc(var(--t-small) * var(--text-scale, 1))); }");
  });

  it("keeps a superscript relative to its line", () => {
    expect(one(".md-cite { font-size: 0.6em; }")).toBe(".md-cite { font-size: 0.6em; }");
  });

  it("scales both parts of a font shorthand and preserves line spacing preferences", () => {
    expect(one("html { font: var(--t-weight-regular) var(--t-body)/var(--t-body-line) var(--font-ui); }"))
      .toBe("html { --text-scale: var(--ui-text-scale, 1); font: var(--t-weight-regular) max(var(--t-micro), calc(var(--t-body) * var(--text-scale, 1)))/calc(var(--t-body-line) * var(--text-scale, 1)) var(--font-ui); }");
    expect(one(".a { line-height: calc(var(--t-read-line) + 1em * var(--lh-shift)); }"))
      .toBe(".a { line-height: calc(calc(var(--t-read-line) * var(--text-scale, 1)) + 1em * var(--lh-shift)); }");
  });

  it("gives a rule that sets the code face the code scale, and one that sets the UI or content face the UI scale", () => {
    // THE one-scale mutant: every size on one multiplier, so "Code font size" moves the prose.
    expect(one(".md code { font: var(--t-weight-regular) var(--t-meta)/var(--t-meta-line) var(--font-mono); }")).toContain("--text-scale: var(--code-text-scale, 1);");
    expect(one(".k { font-family: var(--font-mono); font-size: var(--t-micro); }")).toContain("--text-scale: var(--code-text-scale, 1);");
    expect(one(".p { font-family: var(--font-content); }")).toContain("--text-scale: var(--ui-text-scale, 1);");
    // A rule that sets no face declares nothing, and inherits the scale with the face.
    expect(one(".r { font-size: var(--t-meta); }")).not.toContain("--text-scale:");
  });

  it("rewrites rules inside at-rules, and never the comments that quote them", () => {
    expect(one("@container (max-width: 640px) { .e { font-size: var(--t-meta); } }")).toContain("max(var(--t-micro), calc(var(--t-meta) * var(--text-scale, 1)))");
    const quoted = "/* `.x { font-size: 13px }` reads as one rule */ .y { color: red; }";
    expect(one(quoted)).toBe(quoted);
  });
});

describe("the real stylesheet, as the build serves it", () => {
  const source = readStyles();
  const built = scaleTextSizes(source);
  const code = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("keeps every block it was given — the shape is untouched", () => {
    expect((code(built).match(/\{/g) ?? []).length).toBe((code(source).match(/\{/g) ?? []).length);
    expect((code(built).match(/\}/g) ?? []).length).toBe((code(source).match(/\}/g) ?? []).length);
  });

  it("scales every ladder size and line box in the stylesheet", () => {
    const steps = /var\(--t-(?:micro|meta|small|body|read|title-s|title|display)(?:-line)?\)/g;
    for (const [, property, value] of code(built).matchAll(/(?:[{;])\s*(font-size|font|line-height):\s*([^;}]+)/g)) {
      const unscaled = value!.replace(/calc\(var\(--t-[\w-]+\) \* var\(--text-scale, 1\)\)/g, "scaled")
        .replaceAll("max(var(--t-micro), scaled)", "scaled");
      expect(unscaled, `${property}: ${value}`).not.toMatch(steps);
    }
  });

  it("puts the window's base text on the UI scale and inline code on the code scale", () => {
    expect(code(built)).toMatch(/html, body, #root \{ --text-scale: var\(--ui-text-scale, 1\);/);
    expect(code(built)).toMatch(/\.md code \{ --text-scale: var\(--code-text-scale, 1\);/);
  });

  it("is wired into the renderer's build, ahead of the plugins that read the CSS after it", () => {
    // THE unwired mutant: the transform exists and nothing runs it, so both size controls are inert.
    const config = readFileSync(repoFile("apps/desktop/electron.vite.config.ts"), "utf8");
    expect(config).toMatch(/renderer: \{\s*plugins: \[[^\]]*textScale\(\)/);
  });
});
