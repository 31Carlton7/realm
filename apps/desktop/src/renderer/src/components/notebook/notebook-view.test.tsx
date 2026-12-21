import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { loadRichLibs } from "../../panes/session/rich/rich-libs";
import { NotebookView } from "./NotebookView";
import { notebookHtml, notebookMarkdown, pictureInFolder } from "./notebook-html";

beforeAll(async () => { await loadRichLibs(); }, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });

const fixture = (name: string): string => readFileSync(join(__dirname, "fixtures", name), "utf8");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type Cell = Record<string, unknown>;
const notebook = (cells: Cell[], metadata: Record<string, unknown> = { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python" } }): string =>
  JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata, cells });
const code = (source: string, outputs: unknown[] = [], extra: Cell = {}): Cell =>
  ({ cell_type: "code", source, execution_count: null, metadata: {}, outputs, ...extra });
const html = (data: string): unknown => ({ output_type: "display_data", data: { "text/html": data, "text/plain": "plain" }, metadata: {} });

const draw = (text: string, path: string | null = "/work/nb/analysis.ipynb", onShowSource?: () => void) =>
  render(<NotebookView text={text} path={path} onShowSource={onShowSource} />).container;

describe("the page", () => {
  it("draws each kind of cell, under one line naming the kernel and the count", () => {
    const page = draw(fixture("sales.ipynb"));
    expect(page.querySelector(".nb-kernel")!.textContent).toBe("Python 3 (ipykernel) · 8 cells");
    const kinds = [...page.querySelectorAll(".nb-cell")].map((c) => c.getAttribute("data-kind"));
    expect(kinds).toEqual(["markdown", "code", "code", "code", "code", "code", "code", "raw"]);
    expect(page.querySelector(".nb-md h1")!.textContent).toBe("Sales by region");
    expect(page.querySelector(".nb-md .katex")).not.toBeNull();
    expect(page.querySelector(".nb-source pre code.hljs .hljs-keyword")!.textContent).toBe("import");
    expect(page.querySelector(".nb-raw")!.textContent).toBe("raw text");
    expect(page.querySelector(".nb-page")).toHaveAttribute("data-selectable");
  });

  it("puts the run count in the gutter, and an empty pair before the cell has run", () => {
    const page = draw(notebook([code("a = 1", [], { execution_count: 12 }), code("b = 2")]));
    expect([...page.querySelectorAll(".nb-count")].map((c) => c.textContent)).toEqual(["[12]", "[ ]"]);
  });

  it("folds hidden source and hidden outputs, and Show opens each", () => {
    const hidden = code("secret = 42", [{ output_type: "stream", name: "stdout", text: "42\n" }], {
      metadata: { jupyter: { source_hidden: true, outputs_hidden: true } },
    });
    const page = draw(notebook([hidden]));
    expect(page.querySelector(".nb-source")).toBeNull();
    expect(page.querySelector(".nb-text")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Code hidden · Show" }));
    expect(page.querySelector(".nb-source")!.textContent).toContain("secret = 42");
    fireEvent.click(screen.getByRole("button", { name: "Output hidden · Show" }));
    expect(page.querySelector(".nb-text")!.textContent).toBe("42\n");
  });

  it("says a notebook with no cells is empty", () => {
    draw(notebook([]));
    expect(screen.getByRole("heading", { name: "Empty notebook" })).toBeInTheDocument();
    expect(screen.getByText("This notebook has no cells yet.")).toBeInTheDocument();
  });

  it("says a file that is not JSON is not, and offers its source", () => {
    const onShowSource = vi.fn();
    draw('{"cells": [', "/a.ipynb", onShowSource);
    expect(screen.getByRole("status")).toHaveTextContent("This notebook isn't valid JSON.");
    fireEvent.click(screen.getByRole("button", { name: "Show source" }));
    expect(onShowSource).toHaveBeenCalledOnce();
  });

  it("asks for Jupyter's upgrade on a notebook from before nbformat 3", () => {
    draw(JSON.stringify({ nbformat: 2, worksheets: [] }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved by a very old Jupyter. Open it in Jupyter to upgrade.");
  });
});

describe("untrusted HTML", () => {
  it("draws an output's HTML with no script, no handler, no remote picture and no inline style", () => {
    // THE MUTANTS: DOMPurify keeping `style`, or a remote src surviving the picture pass.
    const out = notebookHtml(
      '<p style="position:fixed;inset:0">hi</p><script>window.pwned = 1</script>'
      + '<img src="x" onerror="window.pwned = 2" alt="broken"><img src="https://tracker.example/p.png" alt="remote">'
      + `<img src="data:image/png;base64,${PNG}" alt="kept"><iframe src="https://example.com"></iframe><form><input></form><style>p{color:red}</style>`,
    );
    const box = document.createElement("div");
    box.innerHTML = out;
    expect(box.querySelector("script, iframe, form, style")).toBeNull();
    expect(box.querySelector("[style]")).toBeNull();
    expect(box.querySelector("[onerror]")).toBeNull();
    expect(out).not.toContain("tracker.example");
    expect([...box.querySelectorAll("img")].map((i) => i.getAttribute("alt"))).toEqual(["kept"]);
    expect(box.textContent).toContain("remote");
  });

  it("gives a pandas table the table card", () => {
    const page = draw(notebook([code("df", [html('<div><style scoped>.dataframe td { color: red }</style><table border="1" class="dataframe"><thead><tr style="text-align: right;"><th></th><th>units</th></tr></thead><tbody><tr><th>0</th><td>3</td></tr></tbody></table></div>')])]));
    const table = page.querySelector(".nb-html table.dataframe")!;
    expect(table.closest(".md-table-frame .md-table .md-scroll")).not.toBeNull();
    expect(page.querySelector(".nb-html style, .nb-html [style], .nb-html [border]")).toBeNull();
  });

  it("draws an SVG output as a picture, never inline", () => {
    const page = draw(notebook([code("logo", [{ output_type: "display_data", data: { "image/svg+xml": '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="4" height="4"/></svg>' }, metadata: {} }])]));
    expect(page.querySelector(".nb-outputs svg")).toBeNull();
    expect(page.querySelector(".nb-outputs img.nb-img")!.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it("keeps a formula's own layout and drops every other style a markdown cell writes", () => {
    const out = notebookMarkdown('$x^2$\n\n<span style="position:fixed;top:0">over the app</span>');
    const box = document.createElement("div");
    box.innerHTML = out;
    expect(box.querySelector(".katex [style]")).not.toBeNull();
    for (const el of box.querySelectorAll("[style]")) {
      expect(el.closest(".katex"), el.outerHTML).not.toBeNull();
      expect(el.getAttribute("style")).not.toMatch(/position/);
    }
    expect(box.textContent).toContain("over the app");
  });

  it("resolves a markdown cell's attachment, draws a picture beside the notebook, and fetches no remote one", () => {
    const cell = {
      cell_type: "markdown", metadata: {},
      source: "![chart](attachment:chart.png) ![fig](figs/a.png) ![far](../elsewhere/b.png) ![web](https://example.com/c.png)",
      attachments: { "chart.png": { "image/png": PNG } },
    };
    const page = draw(notebook([cell]));
    const srcs = [...page.querySelectorAll(".nb-md img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([`data:image/png;base64,${PNG}`, "realm-media://f/%2Fwork%2Fnb%2Ffigs%2Fa.png"]);
    expect(page.querySelector(".nb-md")!.textContent).toContain("far");
    expect(page.querySelector(".nb-md")!.textContent).toContain("web");
  });

  it("finds a picture only inside the notebook's own folder", () => {
    expect(pictureInFolder("figs/a.png", "/work/nb")).toBe("/work/nb/figs/a.png");
    expect(pictureInFolder("./a%20b.png", "/work/nb")).toBe("/work/nb/a b.png");
    expect(pictureInFolder("../x.png", "/work/nb")).toBeNull();
    expect(pictureInFolder("/etc/x.png", "/work/nb")).toBeNull();
    expect(pictureInFolder("https://x/y.png", "/work/nb")).toBeNull();
    expect(pictureInFolder("figs/a.png", null)).toBeNull();
  });
});

describe("outputs", () => {
  it("is an error's status row, its traceback folded, and opened in its terminal colours", () => {
    const page = draw(fixture("sales.ipynb"));
    const row = page.querySelector(".nb-error .nb-status")!;
    expect(row.querySelector(".nb-error-glyph")).not.toBeNull();
    expect(row.textContent).toContain("ZeroDivisionError: division by zero");
    expect(page.querySelector(".nb-trace")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show traceback" }));
    const trace = page.querySelector(".nb-trace")!;
    expect(trace.textContent).not.toContain("\x1b");
    expect([...trace.querySelectorAll("span[style]")].some((s) => (s as HTMLElement).style.color.startsWith("var(--term-ansi-"))).toBe(true);
    expect(page.querySelector(".nb-error .fold-rest")).toHaveAttribute("data-open");
  });

  it("folds a long stream at forty lines, and Show all opens the rest in place", () => {
    // THE MUTANT: the threshold ignored, and 1,204 lines drawn whole.
    const text = Array.from({ length: 1204 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
    const page = draw(notebook([code("for i in range(1204): print(i)", [{ output_type: "stream", name: "stdout", text }])]));
    const shown = page.querySelector(".nb-long > pre.nb-text")!;
    expect(shown.textContent!.trim().split("\n")).toHaveLength(40);
    expect(page.querySelector(".nb-long .fold-rest")).not.toHaveAttribute("data-open");
    expect(page.textContent).not.toContain("line 41\n");
    fireEvent.click(screen.getByRole("button", { name: "Show all 1,204 lines" }));
    expect(page.querySelector(".nb-long .fold-rest")).toHaveAttribute("data-open");
    expect(page.textContent).toContain("line 1204\n");
    expect(screen.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the two ends of a huge output and says how much is between them", () => {
    const text = Array.from({ length: 6000 }, (_, i) => `row ${i + 1}`).join("\n");
    const page = draw(notebook([code("dump()", [{ output_type: "stream", name: "stdout", text }])]));
    fireEvent.click(screen.getByRole("button", { name: "Show all 6,000 lines" }));
    expect(page.textContent).toContain("row 200\n");
    expect(page.textContent).not.toContain("row 201\n");
    expect(page.textContent).toContain("row 5801\n");
    fireEvent.click(screen.getByRole("button", { name: "5,600 lines not shown · Show" }));
    expect(page.textContent).toContain("row 3000\n");
  });

  it("draws stderr in the quiet ink, never as a failure", () => {
    const page = draw(notebook([code("warn()", [{ output_type: "stream", name: "stderr", text: "UserWarning: careful\n" }])]));
    expect(page.querySelector(".nb-text")).toHaveAttribute("data-tone", "quiet");
    expect(page.querySelector(".nb-error")).toBeNull();
  });

  it("shows a widget's plain text under a note that it needs a kernel", () => {
    const widget = { output_type: "display_data", metadata: {}, data: { "application/vnd.jupyter.widget-view+json": { model_id: "x" }, "text/plain": "IntSlider(value=3)" } };
    const page = draw(notebook([code("slider", [widget])]));
    expect(page.querySelector(".nb-note")!.textContent).toBe("Interactive output, shown as text. It needs a live kernel.");
    expect(page.querySelector(".nb-interactive .nb-text")!.textContent).toBe("IntSlider(value=3)\n");
  });

  it("draws a plot as a lazy picture from its own bytes", () => {
    const page = draw(fixture("sales.ipynb"));
    const img = page.querySelector(".nb-outputs img.nb-img")!;
    expect(img.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("decoding", "async");
  });
});
