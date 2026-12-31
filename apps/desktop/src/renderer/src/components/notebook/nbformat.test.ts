import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyCarriageReturns, isNotebookProblem, notebookHeadOf, parseNotebook, type NbCell, type NbOutput, type ParsedNotebook } from "./nbformat";

const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", name), "utf8");

function parsed(text: string): ParsedNotebook {
  const nb = parseNotebook(text);
  if (isNotebookProblem(nb)) throw new Error(`expected a notebook, got ${nb.problem}`);
  return nb;
}
const notebookOf = (cells: unknown[], extra: Record<string, unknown> = {}) => parsed(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells, ...extra }));
const code = (cell: NbCell | undefined) => {
  if (cell?.kind !== "code") throw new Error(`expected a code cell, got ${cell?.kind}`);
  return cell;
};
const outputsOf = (outputs: unknown[]): NbOutput[] => code(notebookOf([{ cell_type: "code", source: "", outputs }]).cells[0]).outputs;
const display = (data: Record<string, unknown>, metadata: Record<string, unknown> = {}) => ({ output_type: "display_data", data, metadata });

describe("parseNotebook", () => {
  it("reads a v4 notebook's head and every kind of cell", () => {
    const nb = parsed(fixture("sales.ipynb"));
    expect(nb).toMatchObject({ nbformat: 4, language: "python", kernelName: "Python 3 (ipykernel)" });
    expect(nb.cells.map((c) => c.kind)).toEqual(["markdown", "code", "code", "code", "code", "code", "code", "raw"]);
    expect(nb.cells[7]).toEqual({ kind: "raw", id: "note", source: "raw text" });
    expect(code(nb.cells[1])).toMatchObject({ count: 1, source: 'import pandas as pd\ndf = pd.read_csv("sales.csv")', hideSource: false, hideOutputs: false });
    expect(code(nb.cells[6])).toMatchObject({ count: null, outputs: [] });
  });

  it("joins a source given as lines, and takes one given as a string as it is", () => {
    const nb = parsed(fixture("sales.ipynb"));
    expect(nb.cells[0]!.source).toBe("# Sales by region\n\nRevenue is $r = p \\cdot q$.\n\n![chart](attachment:chart.png)");
    expect(nb.cells[2]!.source).toBe("df.head()");
  });

  it("keeps a markdown cell's attachments", () => {
    const cell = parsed(fixture("sales.ipynb")).cells[0];
    expect(cell?.kind === "markdown" && Object.keys(cell.attachments)).toEqual(["chart.png"]);
    expect(cell?.kind === "markdown" && cell.attachments["chart.png"]!["image/png"]).toMatch(/^iVBORw0KGgo/);
  });

  it("reads the hidden-source and hidden-output flags", () => {
    const nb = parsed(fixture("sales.ipynb"));
    expect(code(nb.cells[3])).toMatchObject({ hideSource: true, hideOutputs: false });
    expect(code(nb.cells[4])).toMatchObject({ hideSource: false, hideOutputs: true });
  });

  it("tolerates a cell with no outputs, no metadata, no source and no type", () => {
    const nb = notebookOf([{ cell_type: "code" }, { cell_type: "markdown" }, {}, "not a cell"]);
    expect(nb.cells).toEqual([
      { kind: "code", id: "cell-0", source: "", count: null, outputs: [], hideSource: false, hideOutputs: false },
      { kind: "markdown", id: "cell-1", source: "", attachments: {} },
      { kind: "raw", id: "cell-2", source: "" },
      { kind: "raw", id: "cell-3", source: "" },
    ]);
  });

  it("takes a cell's id, else its index", () => {
    const nb = notebookOf([{ cell_type: "raw", id: "a1" }, { cell_type: "raw" }, { cell_type: "raw", id: "" }]);
    expect(nb.cells.map((c) => c.id)).toEqual(["a1", "cell-1", "cell-2"]);
  });

  it("finds the language in the kernelspec, then language_info, and guesses nothing after that", () => {
    const both = { kernelspec: { language: "julia" }, language_info: { name: "python" } };
    expect(notebookOf([], { metadata: both }).language).toBe("julia");
    expect(notebookOf([], { metadata: { language_info: { name: "R" } } }).language).toBe("R");
    expect(notebookOf([], { metadata: { kernelspec: { name: "python3" } } }).language).toBeNull();
    expect(notebookOf([], { metadata: undefined }).kernelName).toBeNull();
  });

  it("refuses a file that is not JSON, and one too old to have cells", () => {
    expect(parseNotebook('{"cells": [')).toEqual({ problem: "json" });
    expect(parseNotebook("")).toEqual({ problem: "json" });
    expect(parseNotebook(JSON.stringify({ nbformat: 2, worksheets: [] }))).toEqual({ problem: "old" });
    expect(parseNotebook(JSON.stringify({ nbformat: 4, metadata: {} }))).toEqual({ problem: "old" });
    expect(parseNotebook("[]")).toEqual({ problem: "old" });
  });
});

describe("a v3 notebook", () => {
  const nb = parsed(fixture("ipython2.ipynb"));

  it("reads its first worksheet, its headings as markdown and its input as source", () => {
    expect(nb.nbformat).toBe(3);
    expect(nb.cells.map((c) => [c.kind, c.source])).toEqual([
      ["markdown", "## Results"], ["markdown", "Some *notes*."], ["code", "x = 2\nx * 21"], ["code", ""],
    ]);
    expect(code(nb.cells[2]).count).toBe(7);
  });

  it("reads pyout's short keys as types, and pyerr as an error", () => {
    expect(code(nb.cells[2]).outputs).toEqual([
      { kind: "rich", mime: "image/png", data: expect.stringMatching(/^iVBOR/), plain: "42", interactive: false },
      { kind: "stream", name: "stdout", text: "hi\n" },
      { kind: "error", ename: "NameError", evalue: "name 'y' is not defined", traceback: "NameError\nname 'y' is not defined" },
    ]);
  });
});

describe("outputs", () => {
  it("draws the richest type: a picture over HTML over text", () => {
    // THE MUTANT: MIME_ORDER reversed, and the plot is drawn as "<Figure size 640x480 with 1 Axes>".
    const plot = code(parsed(fixture("sales.ipynb")).cells[3]).outputs;
    expect(plot).toEqual([{
      kind: "rich", mime: "image/png", data: expect.stringMatching(/^iVBOR[^\n]*$/), width: 400, height: 300,
      plain: "<Figure size 640x480 with 1 Axes>", interactive: false,
    }]);
    expect(outputsOf([display({ "text/plain": "t", "text/html": "<b>h</b>" })])[0]).toMatchObject({ mime: "text/html", data: "<b>h</b>" });
    expect(outputsOf([display({ "text/plain": "t" })])[0]).toMatchObject({ mime: "text/plain", data: "t" });
  });

  it("keeps an SVG as an SVG", () => {
    expect(code(parsed(fixture("sales.ipynb")).cells[4]).outputs[0]).toMatchObject({
      mime: "image/svg+xml", data: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>', plain: "<logo>",
    });
  });

  it("shows a widget as its text, marked as needing a kernel", () => {
    const [widget, json] = code(parsed(fixture("progress.ipynb")).cells[1]).outputs;
    expect(widget).toEqual({ kind: "rich", mime: "text/plain", data: "IntSlider(value=3)", plain: "IntSlider(value=3)", interactive: true });
    expect(json).toMatchObject({ mime: "application/json", data: '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": true\n  }\n}' });
    // A Plotly figure's HTML is a loader for scripts the page never runs; its picture is still a picture.
    expect(outputsOf([display({ "application/vnd.plotly.v1+json": {}, "text/html": "<div></div>", "text/plain": "Figure" })])[0])
      .toMatchObject({ mime: "text/plain", interactive: true });
    expect(outputsOf([display({ "application/vnd.plotly.v1+json": {}, "image/png": "AAAA" })])[0])
      .toMatchObject({ mime: "image/png", interactive: false });
  });

  it("drops an output with nothing the page can draw", () => {
    expect(outputsOf([display({ "application/x-unknown": "?" }), { output_type: "clear_output" }])).toEqual([]);
  });

  it("joins consecutive output of one stream, and keeps stdout and stderr apart", () => {
    expect(code(parsed(fixture("sales.ipynb")).cells[1]).outputs).toEqual([
      { kind: "stream", name: "stdout", text: "loading\nrows: 4\n" },
      { kind: "stream", name: "stderr", text: "/x.py:3: DeprecationWarning: old\n" },
      { kind: "stream", name: "stdout", text: "done\n" },
    ]);
  });

  it("shows a progress bar as its last state, across the outputs it was written in", () => {
    // THE MUTANT: no `\r` handling, and the bar reads as all four of its states on one line.
    expect(code(parsed(fixture("progress.ipynb")).cells[0]).outputs).toEqual([
      { kind: "stream", name: "stderr", text: "100%|##########| 3/3 [00:03<00:00, 1.00it/s]\n" },
      { kind: "stream", name: "stdout", text: "trained\n" },
    ]);
  });

  it("maps an error and joins its traceback lines", () => {
    const [error] = code(parsed(fixture("sales.ipynb")).cells[5]).outputs;
    expect(error).toMatchObject({ kind: "error", ename: "ZeroDivisionError", evalue: "division by zero" });
    expect(error?.kind === "error" && error.traceback.split("\n")).toHaveLength(6);
    expect(outputsOf([{ output_type: "error" }])).toEqual([{ kind: "error", ename: "", evalue: "", traceback: "" }]);
  });
});

describe("applyCarriageReturns", () => {
  it("overwrites a line from its start, as a terminal does", () => {
    expect(applyCarriageReturns("10%\r20%\r100%")).toBe("100%");
    expect(applyCarriageReturns("loading...\rdone")).toBe("doneing...");
    expect(applyCarriageReturns("a\r\nb\r\n")).toBe("a\nb\n");
    expect(applyCarriageReturns("kept\r")).toBe("kept");
    expect(applyCarriageReturns("no returns")).toBe("no returns");
  });
});

describe("notebookHeadOf", () => {
  it("finds the first markdown cell's first heading", () => {
    expect(notebookHeadOf(fixture("sales.ipynb"))).toEqual({ heading: "# Sales by region" });
    // A v3 heading cell's level is a number the scan does not read; a card draws it as the top one.
    expect(notebookHeadOf(fixture("ipython2.ipynb"))).toEqual({ heading: "# Results" });
  });

  it("falls back to the first code cell's source", () => {
    expect(notebookHeadOf(fixture("progress.ipynb"))).toEqual({ code: "for _ in tqdm(range(3)): step()" });
    const noHeading = JSON.stringify({ cells: [{ cell_type: "markdown", source: "just prose" }, { cell_type: "code", source: ["a = 1\n", "b = 2"] }] });
    expect(notebookHeadOf(noHeading)).toEqual({ code: "a = 1\nb = 2" });
  });

  it("does not take a source inside an output, or a cells key outside the notebook's", () => {
    const text = JSON.stringify({
      metadata: { cells: [{ cell_type: "markdown", source: "# Not this" }] },
      cells: [{ cell_type: "code", outputs: [{ output_type: "display_data", data: { "application/json": { cell_type: "markdown", source: "# Nor this" } } }], source: "real()" }],
    });
    expect(notebookHeadOf(text)).toEqual({ code: "real()" });
  });

  it("reads a head cut anywhere without throwing, and answers what it had", () => {
    const whole = fixture("sales.ipynb");
    for (let cut = 0; cut < whole.length; cut += 7) expect(() => notebookHeadOf(whole.slice(0, cut))).not.toThrow();
    const midSource = whole.slice(0, whole.indexOf("Revenue"));
    expect(notebookHeadOf(midSource)).toEqual({ heading: "# Sales by region" });
    expect(notebookHeadOf('{"cells": [{"cell_type": "code", "source": "unfinished')).toBeNull();
    expect(notebookHeadOf("")).toBeNull();
  });
});
