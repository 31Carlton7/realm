import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { NotebookOutput } from "@realm/contracts";
import { editCells, jupyterJson, savedOutputs, splitLines, type CellEdit } from "./nbwrite";

const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
/** What `nbformat.write` puts on disk for this notebook. */
const asJupyter = (nb: unknown) => `${jupyterJson(nb, " ")}\n`;
const edits = (byId: Record<string, CellEdit>) => new Map(Object.entries(byId));

const NOTEBOOK = {
  cells: [
    { cell_type: "markdown", id: "intro", metadata: {}, source: ["# Sales\n", "\n", "By region."] },
    { cell_type: "code", execution_count: 4, id: "sum", metadata: { tags: ["keep"] }, outputs: [{ name: "stdout", output_type: "stream", text: ["old\n"] }], source: ["total = 1\n", "print(total)"] },
    { cell_type: "code", execution_count: null, id: "plot", metadata: {}, outputs: [], source: [] },
  ],
  metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python", name: "python3" } },
  nbformat: 4,
  nbformat_minor: 5,
};

describe("writing a notebook as Jupyter does", () => {
  it("writes JSON as nbformat's json.dumps does: indent 1, sorted keys, empty containers closed, no ASCII escapes", () => {
    // THE MUTANT: keys left in the order they were made, or a two-space indent.
    const nb = { nbformat: 4, metadata: { title: "Café ☕", tags: [], kernelspec: {} }, cells: [{ source: ["x\n", "y"], cell_type: "code" }] };
    expect(asJupyter(nb)).toBe([
      "{",
      ' "cells": [',
      "  {",
      '   "cell_type": "code",',
      '   "source": [',
      '    "x\\n",',
      '    "y"',
      "   ]",
      "  }",
      " ],",
      ' "metadata": {',
      '  "kernelspec": {},',
      '  "tags": [],',
      '  "title": "Café ☕"',
      " },",
      ' "nbformat": 4',
      "}",
      "",
    ].join("\n"));
  });

  it("puts a run's count and outputs into its cell, and the result is what Jupyter would write", () => {
    const text = asJupyter(NOTEBOOK);
    const outputs: NotebookOutput[] = [
      { output_type: "stream", name: "stdout", text: "1\n" },
      { output_type: "execute_result", data: { "text/plain": "a\nb", "image/png": "iVBOR\n" }, metadata: {}, execution_count: 5 },
    ];
    const next = editCells(text, edits({ sum: { run: { count: 5, outputs } } }));
    const want = structuredClone(NOTEBOOK);
    Object.assign(want.cells[1]!, {
      execution_count: 5,
      outputs: [
        { name: "stdout", output_type: "stream", text: ["1\n"] },
        { data: { "image/png": "iVBOR\n", "text/plain": ["a\n", "b"] }, execution_count: 5, metadata: {}, output_type: "execute_result" },
      ],
    });
    expect(next).toBe(asJupyter(want));
  });

  it("rewrites only the values that change, leaving every other byte as whatever wrote the file left it", () => {
    // THE MUTANT: the whole notebook re-serialised on a write, which reformats what nobody touched.
    const text = '{\n "cells": [\n  {"source": "a = 1", "cell_type": "code", "id": "a", "metadata": {"z": 1,   "a": 2}, "outputs": [], "execution_count": null},\n  {"cell_type": "code", "id": "b", "metadata": {}, "outputs": [], "execution_count": 7, "source": "b"}\n ],\n "metadata": {"custom":   {"y": 1, "x": 2}},\n "nbformat": 4, "nbformat_minor": 4}';
    const next = editCells(text, edits({ a: { run: { count: 1, outputs: [] } } }))!;
    expect(next).toBe(text.replace('"execution_count": null}', '"execution_count": 1}'));
    const typed = editCells(text, edits({ b: { source: "b = 2\nprint(b)" } }))!;
    expect(typed).toBe(text.replace('"source": "b"}', '"source": [\n    "b = 2\\n",\n    "print(b)"\n   ]}'));
  });

  it("finds a cell with no id by its place, as the page names it", () => {
    const nb = { cells: [{ cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: [] }, { cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: [] }], metadata: {}, nbformat: 4, nbformat_minor: 4 };
    const next = JSON.parse(editCells(asJupyter(nb), edits({ "cell-1": { run: { count: 2, outputs: [] } } }))!);
    expect(next.cells.map((c: { execution_count: number | null }) => c.execution_count)).toEqual([null, 2]);
  });

  it("writes a cell's keys that are missing by writing the cell whole", () => {
    const text = asJupyter({ cells: [{ cell_type: "code", id: "x", metadata: {}, source: "1" }], metadata: {}, nbformat: 4, nbformat_minor: 5 });
    const next = editCells(text, edits({ x: { run: { count: 1, outputs: [] } } }))!;
    expect(JSON.parse(next).cells[0]).toEqual({ cell_type: "code", execution_count: 1, id: "x", metadata: {}, outputs: [], source: "1" });
    expect(next).toBe(asJupyter(JSON.parse(next)));
  });

  it("keeps a run out of a markdown cell, and leaves a file it cannot write alone", () => {
    const text = asJupyter(NOTEBOOK);
    expect(editCells(text, edits({ intro: { run: { count: 1, outputs: [] } } }))).toBe(text);
    expect(editCells(text, edits({ gone: { source: "x" } }))).toBe(text);
    expect(editCells(fixture("ipython2.ipynb"), edits({ "cell-0": { source: "x" } }))).toBeNull();
    expect(editCells('{"cells": [', edits({}))).toBeNull();
  });

  it("keeps a notebook written on one line on one line", () => {
    const text = JSON.stringify({ cells: [{ cell_type: "code", id: "c", metadata: {}, outputs: [], execution_count: null, source: "" }], metadata: {}, nbformat: 4, nbformat_minor: 5 });
    expect(editCells(text, edits({ c: { source: "x\ny" } }))).toBe(text.replace('"source":""', '"source":["x\\n","y"]'));
  });
});

describe("a run's outputs as they are saved", () => {
  it("joins a stream written in pieces, until something else comes between", () => {
    // THE MUTANT: every message its own output, which no Jupyter frontend saves.
    const out = savedOutputs([
      { output_type: "stream", name: "stdout", text: "a" },
      { output_type: "stream", name: "stdout", text: "b\nc\n" },
      { output_type: "stream", name: "stderr", text: "warn\n" },
      { output_type: "stream", name: "stdout", text: "d" },
    ]);
    expect(out).toEqual([
      { output_type: "stream", name: "stdout", text: ["ab\n", "c\n"] },
      { output_type: "stream", name: "stderr", text: ["warn\n"] },
      { output_type: "stream", name: "stdout", text: ["d"] },
    ]);
  });

  it("splits lines where Python's splitlines does", () => {
    expect(splitLines("a\r\nb\rc\n\nd")).toEqual(["a\r\n", "b\r", "c\n", "\n", "d"]);
    expect(splitLines("")).toEqual([]);
    expect(splitLines("tail\n")).toEqual(["tail\n"]);
  });
});
