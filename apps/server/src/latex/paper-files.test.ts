import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { TexFactsCache } from "./paper-files";
import { LatexService } from "./service";

let root: string;
let space: string;
let latex: LatexService;
beforeEach(() => {
  root = realpathSync(tempDir("realm-latex-files-"));
  space = join(root, "spaces", "diff-eq");
  mkdirSync(space, { recursive: true });
  latex = new LatexService({
    home: join(root, "realm-home"), userHome: root, platform: "darwin", arch: "arm64",
    sandboxAvailable: () => true,
    spaceFolders: (id) => {
      if (id === "s1") return [space];
      throw new Error(`no such space: ${id}`);
    },
    publishStatus: () => {}, publishCompiled: () => {},
  });
});

function put(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(space, name)), { recursive: true });
    writeFileSync(join(space, name), text);
  }
}
const list = (main = "coffee/main.tex") => latex.paperFiles({ spaceId: "s1", project: join(space, dirname(main)), main: main.split("/").pop()! });

const MAIN = [
  "\\documentclass{article}",
  "\\begin{document}",
  "\\begin{abstract}x\\end{abstract}",
  "\\section{The model}",
  "\\input{sections/model}",
  "\\section{Fitting the constant}",
  "\\input{sections/fit}",
  "\\bibliography{refs}",
  "\\end{document}",
].join("\n");

describe("latex.paperFiles", () => {
  it("lists the paper's files in the order it first names them, with each file's outline", () => {
    put({
      "coffee/main.tex": MAIN,
      "coffee/sections/model.tex": "\\cite{newton}\n\\includegraphics{figures/setup}\n",
      "coffee/sections/fit.tex": "\\cite{boyce,newton}\n",
      "coffee/figures/setup.png": "png",
      "coffee/refs.bib": "@book{x}",
      "coffee/unused.tex": "not named by the paper",
    });
    const paper = list();
    expect(paper.main).toBe("main.tex");
    expect(paper.files).toEqual([
      { path: "main.tex", kind: "tex" },
      { path: "sections/model.tex", kind: "tex" },
      { path: "figures/setup.png", kind: "image" },
      { path: "sections/fit.tex", kind: "tex" },
      { path: "refs.bib", kind: "bib" },
    ]);
    expect(paper.outline["main.tex"]).toContainEqual({ kind: "include", line: 5, ref: { kind: "input", name: "sections/model" }, file: "sections/model.tex" });
    expect(paper.cites["sections/fit.tex"]).toEqual(["boyce", "newton"]);
    expect(paper.more).toBe(false);
  });

  it("leaves out what is missing, outside the paper's folder, or a secret", () => {
    put({
      "coffee/main.tex": "\\documentclass{article}\n\\input{gone}\n\\input{../shared/defs}\n\\includegraphics{.env}\n\\bibliography{missing}\n",
      "shared/defs.tex": "\\section{Shared}",
      "coffee/.env": "TOKEN=x",
    });
    const paper = list();
    expect(paper.files).toEqual([{ path: "main.tex", kind: "tex" }]);
    // A file outside the folder still counts for the paper's own items, but is not one of its rows.
    expect(paper.outline["main.tex"]).toContainEqual({ kind: "include", line: 3, ref: { kind: "input", name: "../shared/defs" }, file: null });
  });

  it("reads a changed file again and keeps the rest", () => {
    put({ "coffee/main.tex": MAIN, "coffee/sections/model.tex": "\\section{One}" });
    expect(list().outline["sections/model.tex"]).toEqual([{ kind: "section", line: 1, level: 2, title: "One", numbered: true }]);
    writeFileSync(join(space, "coffee/sections/model.tex"), "\\section{Two, longer}");
    expect(list().outline["sections/model.tex"]).toEqual([{ kind: "section", line: 1, level: 2, title: "Two, longer", numbered: true }]);
  });

  it("stops at 200 .tex files and says some are not listed", () => {
    const files: Record<string, string> = { "big/main.tex": `\\documentclass{article}\n${Array.from({ length: 230 }, (_, i) => `\\input{s${i}}`).join("\n")}` };
    for (let i = 0; i < 230; i++) files[`big/s${i}.tex`] = `\\section{S${i}}`;
    put(files);
    const paper = list("big/main.tex");
    expect(paper.files.filter((f) => f.kind === "tex")).toHaveLength(200);
    expect(paper.more).toBe(true);
  });

  it("refuses a paper outside the space's folders", () => {
    const elsewhere = realpathSync(tempDir("realm-latex-elsewhere-"));
    writeFileSync(join(elsewhere, "main.tex"), MAIN);
    expect(() => latex.paperFiles({ spaceId: "s1", project: elsewhere, main: "main.tex" })).toThrow(/not in this space's folders/);
  });

  // Windows has no mkfifo.
  it.skipIf(process.platform === "win32")("refuses a named pipe rather than waiting on it", () => {
    const pipe = join(space, "pipe.tex");
    execFileSync("mkfifo", [pipe]);
    expect(new TexFactsCache().of(pipe)).toBeNull();
  });
});
