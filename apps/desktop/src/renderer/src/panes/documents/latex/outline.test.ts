import { describe, expect, it } from "vitest";
import { texFacts, type LatexPaperFiles } from "@realm/contracts";
import { caretHeading, fileRows, paperOutline } from "./outline";

const MAIN = [
  "\\documentclass{article}",
  "\\begin{document}",
  "\\begin{abstract}x\\end{abstract}",
  "\\section{The model}",
  "\\input{sections/model}",
  "\\section{Fitting the constant}",
  "\\input{sections/fit}",
  "\\bibliography{refs}",
].join("\n");
const MODEL = "\\cite{newton}\n\n\n\\begin{figure}\\label{fig:the-setup}\\end{figure}\n";
const FIT = "\\cite{boyce}\n\\begin{table}\\label{tab:readings}\\end{table}\n";

/** The paper the server would answer for the files above, each read as on disk. */
function paperOf(files: Record<string, string>): LatexPaperFiles {
  const outline: LatexPaperFiles["outline"] = {};
  const cites: LatexPaperFiles["cites"] = {};
  for (const [path, text] of Object.entries(files)) {
    const facts = texFacts(text);
    outline[path] = facts.items.map((i) => (i.kind === "include" ? { ...i, file: `${i.ref.name}.tex` in files ? `${i.ref.name}.tex` : null } : i));
    cites[path] = facts.cites;
  }
  return { project: "/p", main: "main.tex", files: Object.keys(files).map((path) => ({ path, kind: "tex" as const })), outline, cites, more: false };
}

const titles = (rows: { number: string | null; title: string; depth: number; count?: number }[]) =>
  rows.map((r) => `${"  ".repeat(r.depth)}${r.number ? `${r.number} ` : ""}${r.title}${r.count !== undefined ? ` (${r.count})` : ""}`);

describe("paperOutline", () => {
  it("numbers the paper across its files as TeX does (mockup 5a)", () => {
    const paper = paperOf({ "main.tex": MAIN, "sections/model.tex": MODEL, "sections/fit.tex": FIT });
    expect(titles(paperOutline(paper, null).rows)).toEqual([
      "Abstract", "1 The model", "  Figure 1: the setup", "2 Fitting the constant", "  Table 1: readings", "References (2)",
    ]);
  });

  it("reads the open file as typed, and follows its \\input only once the server has resolved it", () => {
    const paper = paperOf({ "main.tex": MAIN, "sections/model.tex": MODEL, "sections/fit.tex": FIT });
    const typed = texFacts("\\section{Typed in main}\n\\input{sections/model}\n\\input{sections/new}\n");
    const { rows } = paperOutline(paper, { file: "main.tex", facts: typed });
    expect(titles(rows)).toEqual(["1 Typed in main", "  Figure 1: the setup"]);
  });

  it("puts the second rank under the first, and numbers chapters' sections from their chapter", () => {
    const paper = paperOf({ "main.tex": "\\chapter{One}\n\\section{A}\n\\subsection{Hidden}\n\\section*{Unnumbered}\n\\chapter{Two}\n\\section{B}\n\\appendix\n\\chapter{Extra}" });
    expect(titles(paperOutline(paper, null).rows)).toEqual(["1 One", "  1.1 A", "  Unnumbered", "2 Two", "  2.1 B", "A Extra"]);
  });

  it("lists up to the cap, and says how many more there are", () => {
    const paper = paperOf({ "main.tex": Array.from({ length: 12 }, (_, i) => `\\section{S${i}}`).join("\n") });
    const outline = paperOutline(paper, null, 10);
    expect(outline.rows).toHaveLength(10);
    expect(outline.more).toBe(2);
  });
});

describe("caretHeading", () => {
  const paper = paperOf({ "main.tex": MAIN, "sections/model.tex": MODEL, "sections/fit.tex": FIT });
  const model = { file: "sections/model.tex", facts: texFacts(MODEL) };
  const key = (o: ReturnType<typeof paperOutline>, line: number) => {
    const k = caretHeading(o, line);
    return o.rows.find((r) => r.key === k)?.title ?? null;
  };

  it("marks the heading the open section file is pulled in under (mockup 5a)", () => {
    expect(key(paperOutline(paper, model), 1)).toBe("The model");
    // The figure is not a heading: below it the caret is still under The model.
    expect(key(paperOutline(paper, model), 9)).toBe("The model");
  });

  it("marks the last heading at or above the caret in the main file, counting pulled in files at their line", () => {
    const main = paperOutline(paper, { file: "main.tex", facts: texFacts(MAIN) });
    expect(key(main, 2)).toBe(null);
    expect(key(main, 3)).toBe("Abstract");
    expect(key(main, 5)).toBe("The model");
    expect(key(main, 7)).toBe("Fitting the constant");
    expect(key(main, 8)).toBe("References");
  });

  it("marks nothing for a file the paper does not reach", () => {
    expect(caretHeading(paperOutline(paper, { file: "other.tex", facts: texFacts("\\section{X}") }), 1)).toBe(null);
  });
});

describe("fileRows", () => {
  const paper: LatexPaperFiles = {
    project: "/p", main: "main.tex", outline: {}, cites: {}, more: false,
    files: [
      { path: "main.tex", kind: "tex" }, { path: "sections/model.tex", kind: "tex" }, { path: "figures/setup.png", kind: "image" },
      { path: "sections/fit.tex", kind: "tex" }, { path: "refs.bib", kind: "bib" },
    ],
  };
  it("groups files under their folders where the paper first names one (mockup 5a)", () => {
    expect(fileRows(paper, new Set()).map((r) => `${"  ".repeat(r.depth)}${r.name}${r.kind === "file" && r.main ? " (Main)" : ""}`)).toEqual([
      "main.tex (Main)", "sections", "  model.tex", "  fit.tex", "figures", "  setup.png", "refs.bib",
    ]);
  });
  it("hides a closed folder's files", () => {
    expect(fileRows(paper, new Set(["sections"])).map((r) => r.name)).toEqual(["main.tex", "sections", "figures", "setup.png", "refs.bib"]);
  });
});
