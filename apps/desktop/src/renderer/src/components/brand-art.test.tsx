import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { brandMarks, Icon } from "@realm/ui";

const official = ["#FFE432", "#FFEE48", "#FBBC04", "#FC413D", "#00B95C", "#3186FF", "#749BFF"];

describe("a multicolour brand mark", () => {
  it("draws Antigravity in its own colours, blurred inside the arch, where it is colored", () => {
    const svg = new DOMParser().parseFromString(renderToStaticMarkup(<Icon name="antigravity" colored />), "image/svg+xml").documentElement;
    const mask = svg.querySelector("mask")!;
    expect(mask.querySelector("path")!.getAttribute("d")).toBe(brandMarks.antigravity.d);
    const layers = [...svg.querySelectorAll(`g[mask="url(#${mask.id})"] > g`)];
    expect(layers).toHaveLength(10);
    for (const layer of layers) {
      const id = /^url\(#(.+)\)$/.exec(layer.getAttribute("filter")!)![1]!;
      expect(svg.querySelector(`filter[id="${id}"] feGaussianBlur`), id).not.toBeNull();
    }
    expect(new Set(layers.map((g) => g.firstElementChild!.getAttribute("fill")))).toEqual(new Set(official));
  });

  it("gives each drawing its own mask and filter ids, so two on a page never share defs", () => {
    const markup = renderToStaticMarkup(<><Icon name="antigravity" colored /><Icon name="antigravity" colored /></>);
    const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(22);
    expect(new Set(ids).size).toBe(22);
  });

  it("leaves every other drawing as it was: a flat mark, and Antigravity's silhouette where not colored", () => {
    const open = (name: string, viewBox: string) =>
      `<svg data-brand="${name}" width="16" height="16" viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">`;
    expect(renderToStaticMarkup(<Icon name="gemini" colored />))
      .toBe(`${open("gemini", "0 0 24 24")}<path d="${brandMarks.gemini.d}" fill="#4796E3"></path></svg>`);
    expect(renderToStaticMarkup(<Icon name="antigravity" />))
      .toBe(`${open("antigravity", "12.4 14 86 86")}<path d="${brandMarks.antigravity.d}" fill="currentColor"></path></svg>`);
  });

  it("draws Google Cloud and the AWS smile in their own flat colours where colored, and in ink where not", () => {
    const fills = (name: string, colored: boolean) => [...new DOMParser().parseFromString(renderToStaticMarkup(<Icon name={name} colored={colored} />), "image/svg+xml")
      .documentElement.querySelectorAll("path")].map((p) => p.getAttribute("fill"));
    expect(fills("googleCloud", true)).toEqual(["#EA4335", "#4285F4", "#34A853", "#FBBC05"]);
    expect(fills("aws", true)).toEqual(["currentColor", "#FF9900"]);
    expect(fills("googleCloud", false)).toEqual(Array(4).fill("currentColor"));
  });
});
