import { describe, expect, it } from "vitest";
import { cleanSvg, svgSize } from "./svg";

describe("cleanSvg", () => {
  it("keeps what draws", () => {
    const svg = '<?xml version="1.0"?><svg width="10" height="10" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><path d="M0 0h10" fill="url(#g)"/></svg>';
    const out = cleanSvg(svg)!;
    expect(out).toContain('viewBox="0 0 10 10"');
    expect(out).toContain("<linearGradient");
    expect(out).toContain('fill="url(#g)"');
  });

  it("drops scripts, event handlers and foreignObject", () => {
    const out = cleanSvg('<svg onload="x()"><script>alert(1)</script><foreignObject><div>hi</div></foreignObject><rect onclick="y()" width="1"/></svg>')!;
    expect(out).not.toMatch(/script|onload|onclick|foreignObject|<div/i);
    expect(out).toContain('<rect width="1">');
  });

  it("drops every reference outside the SVG", () => {
    const out = cleanSvg(
      '<svg><use href="https://x.test/a.svg#i"/><use xlink:href="#ok"/><image href="file:///etc/passwd"/><image href="data:image/png;base64,AAAA"/>'
      + '<rect fill="url(https://x.test/p)" style="fill:url(//x.test/q)"/><a href="https://x.test"><rect/></a><style>@import url(x)</style></svg>',
    )!;
    expect(out).not.toMatch(/x\.test|passwd|<a |<style|@import/);
    expect(out).toContain('xlink:href="#ok"');
    expect(out).toContain('href="data:image/png;base64,AAAA"');
  });

  it("writes text the way XML reads it", () => {
    expect(cleanSvg("<svg><text>a\u00a0b</text></svg>")).toContain("a&#160;b");
  });

  it("is null without an svg", () => {
    expect(cleanSvg("<div></div>")).toBeNull();
  });
});

describe("svgSize", () => {
  it("reads width and height, else the viewBox", () => {
    expect(svgSize('<svg width="22" height="12.5">')).toEqual({ width: 22, height: 12.5 });
    expect(svgSize('<svg viewBox="0 0 30 40">')).toEqual({ width: 30, height: 40 });
    expect(svgSize("<svg>")).toBeNull();
  });
});
