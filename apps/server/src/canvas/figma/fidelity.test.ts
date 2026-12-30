import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { encodePng } from "../../machines/framebuffer";
import { convertFigma } from "./convert";
import { ScoreThread, scoreHere, scoreImport, type DrawJob, type FidelityInput } from "./fidelity";
import type { FigmaBox, FigmaNode, FigmaNodes } from "./types";

/*
 * A made-up kit: a Button set of two variants whose render bounds take in a shadow, and a lone Badge.
 * Figma's pictures and ours are flat colours drawn here at scale 2.
 */

const box = (x: number, y: number, width: number, height: number): FigmaBox => ({ x, y, width, height });
const fills = [{ type: "SOLID", color: { r: 0.2, g: 0.4, b: 0.8, a: 1 } }];
const variant = (id: string, name: string, x: number): FigmaNode =>
  ({ id, name, type: "COMPONENT", absoluteBoundingBox: box(x, 0, 40, 20), absoluteRenderBounds: box(x - 2, -1, 44, 24), fills, strokes: [], effects: [] });
const set: FigmaNode = {
  id: "1:0", name: "Button", type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 120, 20),
  componentPropertyDefinitions: { State: { type: "VARIANT", defaultValue: "Default", variantOptions: ["Default", "Pressed"] } },
  children: [variant("1:1", "State=Default", 0), variant("1:2", "State=Pressed", 60)],
};
const badge: FigmaNode = { id: "2:1", name: "Badge", type: "COMPONENT", absoluteBoundingBox: box(0, 100, 20, 20), fills, strokes: [], effects: [] };
const NODES: FigmaNodes = { "1:0": { document: set }, "2:1": { document: badge } };

/** A flat picture `w` × `h` device px of one colour, with a darker square at its middle. */
function flat(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const mid = Math.abs(x - w / 2) < 6 && Math.abs(y - h / 2) < 6;
      rgba.set(mid ? [20, 20, 20, 255] : [...rgb, 255], (y * w + x) * 4);
    }
  }
  return encodePng({ width: w, height: h, rgba });
}

const BLUE: [number, number, number] = [51, 102, 204];
const PNGS: Record<string, Uint8Array> = { "1:1": flat(88, 48, BLUE), "1:2": flat(88, 48, BLUE), "2:1": flat(40, 40, BLUE) };

function setup(o: Partial<FidelityInput> = {}) {
  const converted = convertFigma({ nodes: NODES, fonts: new Set(), library: { id: "made-up", name: "Made up" } });
  const drawn: DrawJob[] = [];
  const input: FidelityInput = {
    library: converted.library, files: converted.files, nodes: NODES, pngs: PNGS, score: scoreHere,
    // Ours draws the Button as Figma does and the Badge in the wrong colour.
    draw: async (job) => {
      drawn.push(job);
      return job.component === "Badge" ? flat(40, 40, [200, 40, 40]) : flat(88, 48, BLUE);
    },
    ...o,
  };
  return { converted, input, drawn };
}

const text = (v: Uint8Array | string | undefined) => (typeof v === "string" ? v : "");

describe("scoreImport", () => {
  it("keeps a component that looks like Figma's, and makes one that does not Figma's picture", async () => {
    const { converted, input } = setup();
    const r = await scoreImport(input);
    expect(r.components.map((c) => [c.name, c.kind])).toEqual([["Button", "editable"], ["Badge", "picture"]]);

    const [button, badgeLib] = r.library.components;
    expect(button).not.toHaveProperty("picture");
    for (const v of button!.variants) expect(r.files.get(v.file)).toBe(converted.files.get(v.file));

    // Same name, axes and files, and `picture` in library.json for the Library panel.
    expect(badgeLib!.name).toBe("Badge");
    expect(badgeLib!.variants.map((v) => v.file)).toEqual(converted.library.components[1]!.variants.map((v) => v.file));
    const saved = JSON.parse(text(r.files.get("library.json"))) as typeof r.library;
    expect((saved.components[1] as { picture?: { why: string } }).picture?.why).toMatch(/^Badge: It does not look like Figma's: a shape differs over \d+(\.\d)? px²/);
    expect(saved.components[0]).not.toHaveProperty("picture");
    expect(r.components[1]!.why).toBe("It does not match Figma when Realm draws it, so Figma's picture is used. Its text and layers cannot be changed here.");

    // Its body is Figma's PNG, nothing else: no slots, no classes.
    const body = text(r.files.get(badgeLib!.variants[0]!.file));
    expect(body).toMatch(/^<div data-figma-picture style="position: relative; width: 20px; height: 20px"><img alt="Badge" src="(assets\/[0-9a-f]{16}\.png)" style="position: absolute; left: 0px; top: 0px; width: 20px; height: 20px; max-width: none"><\/div>\n$/);
    const src = /src="([^"]+)"/.exec(body)![1]!;
    expect(r.files.get(src)).toBe(PNGS["2:1"]);
    expect(input.files.get(badgeLib!.variants[0]!.file)).not.toBe(body);
  });

  it("draws each variant the size of Figma's picture, its box where Figma's render bounds put it", async () => {
    const { input, drawn } = setup();
    await scoreImport(input);
    expect(drawn.map((j) => [j.component, j.props, j.w, j.h, j.bounds, j.scale])).toEqual([
      ["Button", { State: "Default" }, 40, 20, { w: 44, h: 24, x: 2, y: 1 }, 2],
      ["Button", { State: "Pressed" }, 40, 20, { w: 44, h: 24, x: 2, y: 1 }, 2],
      ["Badge", {}, 20, 20, { w: 20, h: 20, x: 0, y: 0 }, 2],
    ]);
  });

  it("places Figma's picture over the component's box, its shadow outside it", async () => {
    const { input } = setup({ draw: async () => flat(88, 48, [200, 40, 40]) });
    const r = await scoreImport(input);
    expect(r.components[0]!.kind).toBe("picture");
    expect(text(r.files.get(r.library.components[0]!.variants[1]!.file)))
      .toContain(`style="position: relative; width: 40px; height: 20px"><img alt="Button" src="assets/`);
    expect(text(r.files.get(r.library.components[0]!.variants[1]!.file)))
      .toContain(`style="position: absolute; left: -2px; top: -1px; width: 44px; height: 24px; max-width: none"`);
  });

  it("uses Figma's SVG when the cleaner takes it, and the PNG when it does not", async () => {
    const svg = `<svg width="20" height="20" viewBox="0 0 20 20"><rect width="20" height="20" fill="red" onclick="x()"/><script>bad()</script></svg>`;
    const clean = await scoreImport(setup({ svgs: { "2:1": svg } }).input);
    const body = text(clean.files.get(clean.library.components[1]!.variants[0]!.file));
    const src = /src="(assets\/[0-9a-f]{16}\.svg)"/.exec(body)?.[1];
    expect(src).toBeDefined();
    expect(text(clean.files.get(src!))).not.toMatch(/script|onclick/);

    const junk = await scoreImport(setup({ svgs: { "2:1": "<p>not a picture</p>" } }).input);
    expect(text(junk.files.get(junk.library.components[1]!.variants[0]!.file))).toMatch(/src="assets\/[0-9a-f]{16}\.png"/);
  });

  it("makes a component that could not be drawn Figma's picture, and carries on with the rest", async () => {
    const { input } = setup({
      draw: async (job) => { if (job.component === "Button" && job.props.State === "Pressed") throw new Error("the hidden window is gone"); return flat(job.component === "Badge" ? 40 : 88, job.component === "Badge" ? 40 : 48, BLUE); },
    });
    const r = await scoreImport(input);
    expect(r.components.map((c) => c.kind)).toEqual(["picture", "editable"]);
    expect(r.components[0]!.variants.map((v) => v.kind)).toEqual(["editable", "picture"]);
    expect(r.components[0]!.variants[1]!.why).toBe("It could not be drawn: the hidden window is gone.");
    expect(r.components[0]!.why).toMatch(/^Pressed does not match Figma when Realm draws it, so /);
  });

  it("calls a picture it cannot read a Picture, and one of another size too", async () => {
    const r = await scoreImport(setup({ draw: async (job) => (job.component === "Badge" ? new Uint8Array([1, 2, 3]) : flat(80, 48, BLUE)) }).input);
    expect(r.components[0]!.variants[0]!.why).toBe("Our picture is 80 × 48 and Figma's is 88 × 48.");
    expect(r.components[0]!.why).toMatch(/^Default and Pressed do not match Figma when Realm draws them, so /);
    expect(r.components[1]!.variants[0]!.why).toBe("Its picture could not be read: not a PNG.");
  });

  it("leaves a component Figma gave no picture of as drawn, and says so", async () => {
    const { converted, input } = setup({ pngs: { "1:1": PNGS["1:1"]!, "2:1": PNGS["2:1"]! } });
    const r = await scoreImport(input);
    expect(r.components[0]).toMatchObject({ kind: "unscored", why: "Pressed: Figma gave no picture of it, so it was not checked." });
    const file = r.library.components[0]!.variants[1]!.file;
    expect(r.files.get(file)).toBe(converted.files.get(file));
  });

  it("neither draws nor uses a picture whose header claims more than Realm reads", async () => {
    const huge = Buffer.from(PNGS["2:1"]!);
    huge.writeUInt32BE(100_000, 16);
    huge.writeUInt32BE(100_000, 20);
    const { converted, input, drawn } = setup({ pngs: { ...PNGS, "2:1": huge } });
    const r = await scoreImport(input);
    expect(drawn.map((d) => d.component)).not.toContain("Badge");
    expect(r.components[1]).toMatchObject({ kind: "unscored", why: "Badge: Figma's picture of it is too big to check (100000 × 100000)." });
    const file = r.library.components[1]!.variants[0]!.file;
    expect(r.files.get(file)).toBe(converted.files.get(file));
  });

  it("checks nothing whose box is not made of numbers", async () => {
    const odd = { ...badge, absoluteBoundingBox: { ...badge.absoluteBoundingBox!, width: `20px"><b>` as unknown as number } };
    const r = await scoreImport(setup({ nodes: { ...NODES, "2:1": { document: odd } } }).input);
    expect(r.components[1]!.kind).toBe("unscored");
    expect([...r.files.values()].map(text).join("")).not.toContain("><b>");
  });

  it("says how far it has got, and stops when told", async () => {
    const seen: string[] = [];
    await scoreImport(setup({ progress: (done, total) => seen.push(`${done}/${total}`) }).input);
    expect(seen).toEqual(["1/2", "2/2"]);

    const stop = new AbortController();
    const r = scoreImport(setup({ signal: stop.signal, draw: async () => { stop.abort(); throw new Error("stopped"); } }).input);
    await expect(r).rejects.toThrow();
  });
});

describe("ScoreThread", () => {
  it("scores on the worker the server is built with, as here, and goes when idle", async () => {
    const out = tempDir("figma-score-worker-");
    const { build } = await import("tsup");
    await build({
      entry: { "figma-score-worker": join(import.meta.dirname, "score-worker.ts") },
      outDir: out, format: ["esm"], platform: "node", target: "node22", silent: true, config: false, dts: false, sourcemap: false,
      noExternal: [/.*/], outExtension: () => ({ js: ".js" }),
    });
    // As in the server's own folder, whose package.json makes its .js files modules.
    writeFileSync(join(out, "package.json"), `{ "type": "module" }`);
    const thread = new ScoreThread(pathToFileURL(join(out, "figma-score-worker.js")), 50);
    const job = { ours: flat(40, 40, [200, 40, 40]), figma: PNGS["2:1"]!, scale: 2, texts: [] };
    expect(await thread.score(job)).toEqual(await scoreHere(job));
    await expect(thread.score({ ...job, ours: new Uint8Array([1]) })).rejects.toThrow("not a PNG");
    expect(thread.running).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(thread.running).toBe(false);
  }, 30_000);
});
