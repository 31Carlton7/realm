import { describe, expect, it } from "vitest";
import { TEX_ITEMS_PER_FILE, texFacts } from "./latex-outline";

describe("texFacts", () => {
  it("lists the headings, floats, abstract and bibliography in the order they come", () => {
    const facts = texFacts([
      "\\documentclass{article}",
      "\\begin{document}",
      "\\begin{abstract}We fit a curve.\\end{abstract}",
      "\\section{The model}\\input{sections/model}",
      "\\begin{figure}[h]",
      "  \\caption{A mug at temperature $T(t)$.}",
      "  \\label{fig:the-setup}",
      "\\end{figure}",
      "\\subsection*{Fitting the \\emph{constant}}",
      "\\begin{table}\\caption{Readings from a kitchen thermometer.}\\end{table}",
      "\\bibliography{refs}",
    ].join("\n"));
    expect(facts.items).toEqual([
      { kind: "abstract", line: 3 },
      { kind: "section", line: 4, level: 2, title: "The model", numbered: true },
      { kind: "include", line: 4, ref: { kind: "input", name: "sections/model" } },
      // A label is the short name its author gave the float; without one, the caption.
      { kind: "float", line: 5, float: "figure", title: "the setup" },
      { kind: "section", line: 9, level: 3, title: "Fitting the constant", numbered: false },
      { kind: "float", line: 10, float: "table", title: "Readings from a kitchen thermometer." },
      { kind: "references", line: 11 },
    ]);
    expect(facts.bibs).toEqual([{ name: "refs", line: 11 }]);
  });

  it("takes a heading's short title, and keeps braces inside a title balanced", () => {
    expect(texFacts("\\section[Short]{A much longer title}").items[0]).toMatchObject({ title: "Short" });
    expect(texFacts("\\section{Heat {and} $\\Delta T$} after").items[0]).toMatchObject({ title: "Heat and Delta T" });
  });

  it("reads nothing a comment holds, and an escaped percent is not a comment", () => {
    const facts = texFacts("% \\section{Gone}\n\\section{50\\% done} % \\cite{gone}\n\\cite{kept}");
    expect(facts.items).toEqual([{ kind: "section", line: 2, level: 2, title: "50% done", numbered: true }]);
    expect(facts.cites).toEqual(["kept"]);
  });

  it("counts each work cited once, across every cite command", () => {
    const facts = texFacts("\\cite{a,b} \\citep[p.~2]{b} \\textcite{c}\n\\parencite[see][3]{a}\\nocite{*}");
    expect(facts.cites).toEqual(["a", "b", "c"]);
  });

  it("names pictures and bibliographies as written", () => {
    const facts = texFacts("\\includegraphics[width=2in]{figures/setup}\n\\addbibresource{refs.bib}\n\\printbibliography");
    expect(facts.graphics).toEqual([{ name: "figures/setup", line: 1 }]);
    expect(facts.bibs).toEqual([{ name: "refs.bib", line: 2 }]);
    expect(facts.items).toEqual([{ kind: "references", line: 3 }]);
  });

  it("orders what one line pulls in by where it stands on the line", () => {
    const facts = texFacts("\\input{a}\\section{B}\\include{c}\\import{dir/}{d}");
    expect(facts.items.map((i) => i.kind === "include" ? i.ref : i.kind)).toEqual([
      { kind: "input", name: "a" }, "section", { kind: "include", name: "c" }, { kind: "import", dir: "dir/", name: "d", relative: false },
    ]);
  });

  it("lists at most TEX_ITEMS_PER_FILE items of one file", () => {
    const facts = texFacts(Array.from({ length: TEX_ITEMS_PER_FILE + 50 }, (_, i) => `\\section{S${i}}`).join("\n"));
    expect(facts.items).toHaveLength(TEX_ITEMS_PER_FILE);
  });

  it("stays in step with the length of a line, whatever is on it", () => {
    const long = (piece: string) => piece.repeat(Math.ceil(128_000 / piece.length));
    const lines = ["\\" + long("cite"), "\\section" + long(" "), long("\\cite["), long("\\section{"), long("\\section["), long("\\caption{"), "\\includegraphics" + long(" ")];
    const began = performance.now();
    for (const line of lines) texFacts(line);
    // Well under a second when each pattern is bounded; the unbounded ones took several seconds a line.
    expect(performance.now() - began).toBeLessThan(5000);
  }, 120_000);
});
