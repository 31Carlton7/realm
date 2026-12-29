import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { tectonicBinary } from "./engine";
import { LatexService } from "./service";
import { SyncTexCache, parseSynctex } from "./synctex";

// paper.synctex.gz is Tectonic's own output for the sample paper (main.tex pulling in
// sections/model.tex and sections/fit.tex), with its folder renamed to /paper.
const FIXTURE = gunzipSync(readFileSync(join(__dirname, "fixtures", "synctex", "paper.synctex.gz"))).toString("utf8");
// Two more of its outputs: paragraphs of one source line each over two pages, and a centred line, a
// list, an equation and a table.
const fixture = (name: string) => gunzipSync(readFileSync(join(__dirname, "fixtures", "synctex", `${name}.synctex.gz`))).toString("utf8");
const READINGS = fixture("readings"), LISTS = fixture("lists");
const same = (p: string) => p;
const parsed = () => parseSynctex(FIXTURE, "/paper", same)!;

describe("parseSynctex on Tectonic's output", () => {
  it("finds a section's line on the page, in PDF points from the top left", () => {
    // sections/model.tex line 6 is the paragraph "Figure 1 shows the setup…", halfway down page 1 of
    // a letter page (612 x 792 points) inside one-inch margins.
    const at = parsed().toPdf("/paper/sections/model.tex", 6)!;
    expect(at.page).toBe(0);
    expect(at.line).toBe(6);
    expect(at.x).toBeGreaterThanOrEqual(72);
    expect(at.x + at.w).toBeLessThanOrEqual(540.5);
    expect(at.y).toBeGreaterThan(380);
    expect(at.y + at.h).toBeLessThan(420);
  });

  it("goes back from the middle of that place to the same file and line", () => {
    const s = parsed();
    const at = s.toPdf("/paper/sections/model.tex", 6)!;
    expect(s.toSource(at.page, at.x + at.w / 2, at.y + at.h / 2)).toEqual({ file: "/paper/sections/model.tex", line: 6 });
  });

  it("answers the nearest line that made something when the line asked for made nothing", () => {
    // model.tex has 18 lines: a line typed past the end of the last build goes to its last place.
    const at = parsed().toPdf("/paper/sections/model.tex", 40)!;
    expect(at.line).toBeLessThanOrEqual(18);
    expect(at.page).toBe(0);
  });

  it("never rings a whole page for a line that opened one", () => {
    const at = parsed().toPdf("/paper/main.tex", 13)!;
    expect(at.h).toBeLessThan(120);
  });

  it("answers null for a file the build did not read, or one outside the paper", () => {
    expect(parsed().toPdf("/paper/notes.tex", 1)).toBeNull();
    expect(parseSynctex(FIXTURE, "/elsewhere", same)!.toPdf("/paper/main.tex", 1)).toBeNull();
    // Every point then has no line of the paper's under it.
    expect(parseSynctex(FIXTURE, "/elsewhere", same)!.toSource(0, 300, 400)).toBeNull();
  });

  it("names only the paper's own files when going back, never a package", () => {
    const s = parsed();
    for (let y = 0; y < 792; y += 37) for (let x = 0; x < 612; x += 61) {
      const at = s.toSource(0, x, y);
      if (at) expect(at.file.startsWith("/paper/")).toBe(true);
    }
  });

  it("answers null for text that is not SyncTeX, and what it has for a truncated file", () => {
    expect(parseSynctex("not synctex", "/paper", same)).toBeNull();
    expect(parseSynctex("", "/paper", same)).toBeNull();
    const cut = parseSynctex(FIXTURE.slice(0, Math.floor(FIXTURE.length / 2)), "/paper", same)!;
    expect(() => cut.toPdf("/paper/sections/fit.tex", 3)).not.toThrow();
    expect(() => cut.toSource(1, 100, 100)).not.toThrow();
    const garbled = parseSynctex(FIXTURE.replace(/\(\d+,\d+:/g, "(x,y:").replace(/\]/g, "]]]]"), "/paper", same)!;
    expect(() => garbled.toSource(0, 300, 400)).not.toThrow();
  });

  it("rings a paragraph that runs onto the next page, not the head and foot TeX credits to its line", () => {
    // Points to scaled points at Unit 1: TeX's points are 72.27 to the inch, the PDF's 72.
    const sp = (pt: number) => Math.round(pt * 65536 * 72.27 / 72);
    const hbox = (y: number) => `(1,9:${sp(72)},${sp(y)}:${sp(400)},${sp(8)},${sp(2)}\n)`;
    const text = ["SyncTeX Version:1", "Input:1:/paper/main.tex", "Output:pdf", "Magnification:1000", "Unit:1", "X Offset:0", "Y Offset:0", "Content:",
      "{1", `[1,9:0,0:${sp(612)},${sp(792)},0`, hbox(60), hbox(600), hbox(612), hbox(720), "]", "}1", ""].join("\n");
    const at = parseSynctex(text, "/paper", same)!.toPdf("/paper/main.tex", 9)!;
    expect(at.page).toBe(0);
    expect(at.y).toBeCloseTo(592, 1);
    expect(at.h).toBeCloseTo(22, 1);
  });

  it("rings every line of a paragraph TeX credits to the blank line after it", () => {
    // readings.tex has one paragraph to a source line: 12 and 34 each fill three lines of the page.
    for (const line of [12, 34]) {
      const at = parseSynctex(READINGS, "/paper", same)!.toPdf("/paper/main.tex", line)!;
      expect(at.line).toBe(line);
      expect(at.w).toBeGreaterThan(340);
      expect(at.h).toBeGreaterThan(28);
      expect(at.h).toBeLessThan(36);
    }
  });

  it("goes back from a paragraph's first and last words to its own line", () => {
    const s = parseSynctex(READINGS, "/paper", same)!;
    const at = s.toPdf("/paper/main.tex", 12)!;
    expect(s.toSource(at.page, at.x + 20, at.y + 4)?.line).toBe(12);
    expect(s.toSource(at.page, at.x + 2, at.y + at.h - 3)?.line).toBe(12);
  });

  it("rings a centred line and an equation without the space either side", () => {
    const s = parseSynctex(LISTS, "/paper", same)!;
    const centred = s.toPdf("/paper/main.tex", 4)!, equation = s.toPdf("/paper/main.tex", 10)!;
    expect(centred.x).toBeGreaterThan(230);
    expect(centred.w).toBeLessThan(140);
    expect(equation.w).toBeLessThan(50);
    expect(equation.h).toBeLessThan(12);
  });

  it("reads a relative input against the paper's folder", () => {
    const rel = FIXTURE.replace("Input:54:/paper/sections/model.tex", "Input:54:sections/model.tex");
    expect(parseSynctex(rel, "/paper", same)!.toPdf("/paper/sections/model.tex", 6)?.page).toBe(0);
  });

  it("follows Unit and Magnification into points", () => {
    const doubled = FIXTURE.replace("Magnification:1000", "Magnification:2000");
    const a = parsed().toPdf("/paper/sections/model.tex", 6)!;
    const b = parseSynctex(doubled, "/paper", same)!.toPdf("/paper/sections/model.tex", 6)!;
    expect(b.x).toBeCloseTo(a.x * 2, 3);
    expect(b.y).toBeCloseTo(a.y * 2, 3);
  });
});

describe("SyncTexCache", () => {
  it("answers null for a file that inflates past the limit, and for one that is not gzip", async () => {
    const dir = realpathSync(tempDir("realm-synctex-"));
    const huge = join(dir, "huge.synctex.gz");
    writeFileSync(huge, gzipSync(Buffer.alloc(4 * 1024 * 1024, "a")));
    expect(await new SyncTexCache(1024 * 1024).get(huge, dir)).toBeNull();
    const bad = join(dir, "bad.synctex.gz");
    writeFileSync(bad, "SyncTeX Version:1\n");
    expect(await new SyncTexCache().get(bad, dir)).toBeNull();
    expect(await new SyncTexCache().get(join(dir, "none.synctex.gz"), dir)).toBeNull();
  });

  it("reads a build again once it is replaced, and not before", async () => {
    const dir = realpathSync(tempDir("realm-synctex-"));
    const file = join(dir, "main.synctex.gz");
    writeFileSync(file, gzipSync(FIXTURE));
    const cache = new SyncTexCache();
    const first = await cache.get(file, dir);
    expect(await cache.get(file, dir)).toBe(first);
    writeFileSync(file, gzipSync(`${FIXTURE}\n`));
    expect(await cache.get(file, dir)).not.toBe(first);
  });
});

describe("LatexService jumps", () => {
  let root: string, home: string, space: string, paper: string;
  beforeEach(() => {
    root = realpathSync(tempDir("realm-latex-sync-"));
    home = join(root, "realm-home");
    space = join(root, "someone", "spaces", "s");
    paper = join(space, "paper");
    mkdirSync(join(paper, "sections"), { recursive: true });
    writeFileSync(join(paper, "main.tex"), "\\documentclass{article}\n");
    writeFileSync(join(paper, "sections", "model.tex"), "x\n");
    mkdirSync(dirname(tectonicBinary(home, "darwin")), { recursive: true });
  });
  const service = () => new LatexService({
    home, userHome: join(root, "someone"), platform: "darwin", arch: "arm64", sandboxAvailable: () => true,
    spaceFolders: (id) => { if (id === "s1") return [space]; throw new Error("no such space"); },
    publishStatus: () => {}, publishCompiled: () => {},
  });
  const built = (latex: LatexService, text = FIXTURE.replaceAll("/paper", paper)) => {
    const at = latex.compiler.synctexOf("s1", paper, "main.tex");
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, gzipSync(text));
  };

  it("goes both ways through the paper's own build", async () => {
    const latex = service();
    built(latex);
    const at = await latex.syncToPdf({ spaceId: "s1", project: paper, main: "main.tex", file: join(paper, "sections", "model.tex"), line: 6 });
    expect(at?.page).toBe(0);
    const back = await latex.syncToSource({ spaceId: "s1", project: paper, main: "main.tex", page: 0, x: at!.x + at!.w / 2, y: at!.y + at!.h / 2 });
    expect(back).toEqual({ file: "sections/model.tex", line: 6 });
  });

  it("answers by the paper's folder as the pane names it, symlinks followed", async () => {
    const latex = service();
    built(latex);
    const link = join(space, "link");
    symlinkSync(paper, link);
    const at = await latex.syncToPdf({ spaceId: "s1", project: link, main: "main.tex", file: join(link, "sections", "model.tex"), line: 6 });
    expect(at?.page).toBe(0);
  });

  it("answers null before any build, and refuses a folder outside the space", async () => {
    const latex = service();
    expect(await latex.syncToSource({ spaceId: "s1", project: paper, main: "main.tex", page: 0, x: 100, y: 100 })).toBeNull();
    await expect(latex.syncToSource({ spaceId: "s1", project: root, main: "main.tex", page: 0, x: 1, y: 1 })).rejects.toThrow();
    await expect(latex.syncToPdf({ spaceId: "nope", project: paper, main: "main.tex", file: join(paper, "main.tex"), line: 1 })).rejects.toThrow();
  });

  it("never names a file outside the paper, whatever the build says it read", async () => {
    const latex = service();
    built(latex, FIXTURE.replaceAll("/paper", join(root, "elsewhere")));
    expect(await latex.syncToSource({ spaceId: "s1", project: paper, main: "main.tex", page: 0, x: 300, y: 400 })).toBeNull();
    expect(await latex.syncToPdf({ spaceId: "s1", project: paper, main: "main.tex", file: "/etc/passwd", line: 1 })).toBeNull();
  });
});
