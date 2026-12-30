import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { encodePng } from "../../machines/framebuffer";
import { figmaCheck } from "./check";
import { convertFigma } from "./convert";
import { scoreHere } from "./fidelity";
import { NotChecked } from "./import";
import type { FigmaBox, FigmaNode, FigmaNodes } from "./types";

/*
 * A made-up kit of two components, checked through the page a board would serve for an instance of
 * each. The hidden window is a stand-in that answers with Figma's own picture for the Tag and a wrong
 * one for the Dot, so the Tag stays editable and the Dot comes in as Figma's picture.
 */

const box = (x: number, y: number, width: number, height: number): FigmaBox => ({ x, y, width, height });
const fills = [{ type: "SOLID", color: { r: 0.2, g: 0.4, b: 0.8, a: 1 } }];
const component = (id: string, name: string, y: number): FigmaNode =>
  ({ id, name, type: "COMPONENT", absoluteBoundingBox: box(0, y, 40, 20), fills, strokes: [], effects: [] });
const NODES: FigmaNodes = { "1:1": { document: component("1:1", "Tag", 0) }, "2:1": { document: component("2:1", "Dot", 100) } };

function flat(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([...rgb, 255], i * 4);
  return encodePng({ width: w, height: h, rgba });
}
const BLUE = flat(80, 40, [51, 102, 204]);
const RED = flat(80, 40, [200, 40, 40]);

function setup(o: { ready?: () => boolean; fail?: boolean } = {}) {
  const scratch = tempDir("figma-check-");
  const converted = convertFigma({ nodes: NODES, fonts: new Set(), library: { id: "made-up", name: "Made up" } });
  const drawn: { html: string; o: Record<string, unknown> }[] = [];
  const check = figmaCheck({
    scratch, ready: o.ready ?? (() => true), score: scoreHere,
    picture: async (page, opts) => {
      drawn.push({ html: page.html, o: opts });
      if (o.fail) throw new Error("no window");
      return page.html.includes('data-rc="made-up/Dot"') ? RED : BLUE;
    },
  });
  const input = {
    library: converted.library, files: converted.files, folder: converted.files, nodes: NODES, pngs: new Map([["1:1", BLUE], ["2:1", BLUE]]),
    svgs: {}, islands: new Set<string>(), fonts: [], signal: new AbortController().signal, progress: () => {},
  };
  return { scratch, check, input, drawn };
}

describe("figmaCheck", () => {
  it("draws each variant as a board serves an instance of it, never kept, and scores it against Figma's", async () => {
    const { scratch, check, input, drawn } = setup();
    const r = await check.run(input);
    expect(Object.fromEntries([...r.scores].map(([node, s]) => [node, s.kind]))).toEqual({ "1:1": "editable", "2:1": "picture" });
    expect(r.library.components[1]).toHaveProperty("picture");

    expect(drawn).toHaveLength(2);
    // The component's own markup filled into the instance, from the library as converted.
    expect(drawn[0]!.html).toContain('<div data-rc="made-up/Tag" data-variant=""><div class="made-up-tag made-up-tag--default" data-figma="1:1"');
    expect(drawn[0]!.html).toMatch(/data-figma="1:1"[^>]* data-rc-in=""/);
    expect(drawn[0]!.html).toContain(".made-up-tag {");
    expect(drawn[0]!.o).toEqual({ w: 40, h: 20, scale: 2, bounds: { w: 40, h: 20, x: 0, y: 0 }, urgent: true, keep: false });
    // The library was only ever in a scratch folder, and that is gone.
    expect(await readdir(scratch)).toEqual([]);
  });

  it("draws a part whose shadow or ring reaches past its box on a page as big as Figma's picture", async () => {
    const { check, input, drawn } = setup();
    const doc = NODES["1:1"]!.document;
    const nodes = { ...NODES, "1:1": { ...NODES["1:1"]!, document: { ...doc, absoluteRenderBounds: { x: doc.absoluteBoundingBox!.x - 3, y: doc.absoluteBoundingBox!.y - 2.5, width: 46, height: 28 } } } };
    const pngs = new Map([...input.pngs, ["1:1", flat(92, 56, [51, 102, 204])]]);
    await check.run({ ...input, nodes, pngs });
    expect(drawn[0]!.o).toMatchObject({ w: 46, h: 28, bounds: { w: 46, h: 28, x: 0, y: 0 } });
    expect(drawn[0]!.html).toContain('<div style="position: absolute; left: 3px; top: 2.5px; width: 40px; height: 20px"><div data-rc="made-up/Tag"');
  });

  it("draws a component with one the library already held inside it, and scores only the import's", async () => {
    const { check, input, drawn } = setup();
    const { library, files } = input;
    const tag = library.components[0]!.variants[0]!.file;
    files.set(tag, String(files.get(tag)).replace("></div>", '><div data-rc="made-up/Old" data-variant=""></div></div>'));
    const old = { name: "Old", properties: {}, variants: [{ props: {}, file: "c/old.html" }] };
    const folder = new Map([...files, ["c/old.html", "<i>held already</i>"], ["library.json", JSON.stringify({ ...library, components: [...library.components, old] })]] as [string, string][]);
    const r = await check.run({ ...input, folder });
    expect(drawn).toHaveLength(2);
    expect(drawn[0]!.html).toContain("held already</i>");
    expect(r.library.components.map((c) => c.name)).toEqual(["Tag", "Dot"]);
    expect(r.files.has("c/old.html")).toBe(false);
  });

  it("writes the fonts Realm carries for the library beside it, as the import does", async () => {
    const { check, input, drawn } = setup();
    const font = join(tempDir("figma-check-font-"), "Plain.woff2");
    await writeFile(font, "made-up font bytes");
    await check.run({ ...input, fonts: [{ family: "Plain Sans", file: font, name: "Plain.woff2" }] });
    expect(drawn[0]!.html).toMatch(/@font-face \{[^}]*font-family: 'Plain Sans'[^}]*url\("?data:font\/woff2;base64,/);
  });

  it("stops with nothing scored when the window goes, and takes its folder away", async () => {
    let shown = true;
    const { scratch, check, input } = setup({ ready: () => shown, fail: true });
    shown = false;
    await expect(check.run(input)).rejects.toBeInstanceOf(NotChecked);
    expect(await readdir(scratch)).toEqual([]);
  });
});
