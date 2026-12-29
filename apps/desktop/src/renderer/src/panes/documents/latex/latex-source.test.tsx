import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { ensureSyntaxTree } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus } from "@realm/contracts";

/** The pane hears files change through the rpc singleton; mocked so a test can say what disk did. */
const listeners = new Set<(p: { environmentId: string; path: string; hash: string | null }) => void>();
vi.mock("../../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, cb: (p: { environmentId: string; path: string; hash: string | null }) => void) => {
      if (event !== "documents.fileChanged") return () => {};
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  }),
}));
// pdf.js never loads into jsdom: the viewer is a stand-in, counted each time it mounts.
let pdfMounts = 0;
vi.mock("../PdfView", async () => {
  const { useEffect } = await import("react");
  return {
    PdfView: ({ path }: { path: string }) => {
      useEffect(() => { pdfMounts++; }, []);
      return <div data-testid="pdf" data-path={path} />;
    },
  };
});

import { DocumentsPane } from "../DocumentsPane";
import { CodeEditor } from "../CodeEditor";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, item } from "../../../state/store.test-fakes";
import { setLatexClient, type LatexClient } from "./engine";
import { latexLanguage } from "./source-mode";
import { LATEX_BOTH_MIN } from "./view";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const ROOT = "/Users/u/Realm/spaces/paper";
const PATH = "papers/main.tex";
const PAPER = "\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const status = (state: LatexEngineStatus["state"]): LatexEngineStatus =>
  ({ state, version: "0.17.0", totalBytes: 21_704_674, receivedBytes: 0, error: null, confined: state !== "unsupported" });
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: "/Users/u/Realm/latex/builds/abc/current/main.pdf", synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });

function fakeLatex(state: LatexEngineStatus["state"]) {
  const compile = vi.fn(async (p: LatexCompileParams) => ok(p));
  const client: LatexClient = {
    status: async () => status(state),
    install: async () => status("installing"),
    cancelInstall: async () => status("missing"),
    compile,
    // Each file is a paper of its own.
    mainFile: async () => null,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    onChanged: () => () => {},
    onCompiled: () => () => {},
    onReconnected: () => () => {},
  };
  setLatexClient(client);
  return { compile };
}

/* The pane's width, which jsdom does not lay out: the body reads `width`, and `resize` tells the
   observers watching it, as a drag of the pane's edge would. */
let width = 1100;
const bodies = new Map<Element, ResizeObserverCallback>();
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const realObserver = globalThis.ResizeObserver;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains("documents-body") ? width : 0; },
  });
  globalThis.ResizeObserver = class {
    private targets: Element[] = [];
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) { this.targets.push(el); if (el.classList.contains("documents-body")) bodies.set(el, this.cb); }
    unobserve() {}
    disconnect() { for (const el of this.targets) if (bodies.get(el) === this.cb) bodies.delete(el); }
  } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  if (realWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", realWidth);
  globalThis.ResizeObserver = realObserver;
});
const resize = (to: number) => act(() => { width = to; for (const cb of bodies.values()) cb([], {} as ResizeObserver); });

function renderPane(text = PAPER) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [PATH], activePath: PATH, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [PATH]: text } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  const tree = () => <StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>;
  const ui = render(tree());
  return { api, ui, tree };
}

/** The source's CodeMirror view: jsdom lays nothing out, so text goes in as a transaction. */
async function source(): Promise<EditorView> {
  const el = await screen.findByLabelText("Edit main.tex");
  const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement);
  if (!v) throw new Error("no CodeMirror view");
  return v;
}
const typeAt = (v: EditorView, at: number, insert: string) =>
  act(() => { v.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } }); });
const viewGroup = () => screen.getByRole("group", { name: "View" });
const choices = () => within(viewGroup()).getAllByRole("button").map((b) => b.textContent + (b.getAttribute("aria-pressed") === "true" ? "*" : ""));
const pick = (label: string) => fireEvent.click(within(viewGroup()).getByRole("button", { name: label }));
/** The side holding the source, and the one holding the PDF or the offer. */
const sides = () => [...document.querySelectorAll(".latex-split > .latex-side")] as HTMLElement[];
const hidden = (side: HTMLElement) => side.hasAttribute("data-hidden") && side.hasAttribute("inert");

beforeEach(() => { localStorage.clear(); listeners.clear(); width = 1100; pdfMounts = 0; });
afterEach(() => { cleanup(); setLatexClient(null); });

describe("the LaTeX source's grammar", () => {
  /** The class each character is painted with, from the language's own tree. */
  function paint(doc: string): string[] {
    const state = EditorState.create({ doc, extensions: [latexLanguage(stex)] });
    const tree = ensureSyntaxTree(state, doc.length, 5000);
    if (!tree) throw new Error("no tree");
    const out = Array.from(doc, () => "");
    const marks = tagHighlighter([
      { tag: t.keyword, class: "cmd" }, { tag: t.typeName, class: "arg" }, { tag: t.number, class: "math" },
      { tag: t.meta, class: "brace" }, { tag: t.comment, class: "comment" },
    ]);
    highlightTree(tree, marks, (from, to, cls) => { for (let i = from; i < to; i++) out[i] = cls; });
    return out;
  }

  it("colours commands, their arguments, braces and comments as the mockup does", () => {
    const doc = "Heat \\cite{newton} and \\frac{dT}{dt} % a note";
    const at = paint(doc);
    expect(at[doc.indexOf("\\cite")]).toBe("cmd");
    expect(at[doc.indexOf("newton")]).toBe("arg");
    expect(at[doc.indexOf("{newton")]).toBe("brace");
    expect(at[doc.indexOf("\\frac")]).toBe("cmd");
    expect(at[doc.indexOf("dT")]).toBe("");
    expect(at[doc.indexOf("% a")]).toBe("comment");
    expect(at[0]).toBe("");
  });

  it("paints math whole, its delimiters and subscripts included, and ends it at its close or a blank line", () => {
    const doc = "room $T_a$: so \\(x^2\\) and 2 cups\n\n$open\n\nafter";
    const at = paint(doc);
    for (const ch of ["$T", "T_", "_a", "a$"]) expect(at[doc.indexOf(ch) + 1]).toBe("math");
    expect(at[doc.indexOf("$T")]).toBe("math");
    expect(at[doc.indexOf("^2")]).toBe("math");
    expect(at[doc.indexOf(": so")]).toBe("");
    // A bare number outside math is prose, not an argument.
    expect(at[doc.indexOf("2 cups")]).toBe("");
    expect(at[doc.indexOf("after")]).toBe("");
  });
});

describe("the LaTeX source editor", () => {
  it("wraps a .tex file's lines and still leaves code unwrapped", async () => {
    const tex = render(<CodeEditor path="paper.tex" text={"word ".repeat(400)} onChange={() => {}} />);
    await waitFor(() => expect(tex.container.querySelector(".cm-content")).toHaveClass("cm-lineWrapping"));
    expect(tex.container.querySelector(".cm-content")).toHaveAttribute("aria-label", "Edit paper.tex");
    const code = render(<CodeEditor path="src/a.ts" text={"const x = 1;".repeat(200)} onChange={() => {}} />);
    await waitFor(() => expect(code.container.querySelector(".cm-content")).toHaveAttribute("aria-label", "Edit a.ts"));
    expect(code.container.querySelector(".cm-content")).not.toHaveClass("cm-lineWrapping");
  });
});

describe("Source, Both and PDF", () => {
  it("offers all three in a wide pane, on Both, with the source beside the PDF", async () => {
    fakeLatex("ready");
    renderPane();
    await waitFor(() => expect(choices()).toEqual(["Source", "Both*", "PDF"]));
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
    expect((await source()).state.doc.toString()).toBe(PAPER);
    expect(sides().map(hidden)).toEqual([false, false]);
  });

  it("opens on Both when the stored choice is null", async () => {
    localStorage.setItem("realm.latex.view", "null");
    fakeLatex("ready");
    renderPane();
    await waitFor(() => expect(choices()).toEqual(["Source", "Both*", "PDF"]));
  });

  it("collapses to Source and PDF when narrow, each width keeping its own choice across a reopen", async () => {
    fakeLatex("ready");
    const { ui, tree } = renderPane();
    await waitFor(() => expect(choices()).toEqual(["Source", "Both*", "PDF"]));
    pick("Source");
    expect(choices()).toEqual(["Source*", "Both", "PDF"]);
    resize(LATEX_BOTH_MIN - 1);
    expect(choices()).toEqual(["Source", "PDF*"]);
    expect(sides().map(hidden)).toEqual([true, false]);
    pick("Source");
    resize(LATEX_BOTH_MIN);
    expect(choices()).toEqual(["Source*", "Both", "PDF"]);
    pick("Both");
    ui.unmount();
    render(tree());
    await waitFor(() => expect(choices()).toEqual(["Source", "Both*", "PDF"]));
    resize(600);
    expect(choices()).toEqual(["Source*", "PDF"]);
  });

  it("keeps the editor, its unsaved text, caret and undo history across every switch", async () => {
    fakeLatex("ready");
    renderPane();
    const v = await source();
    typeAt(v, 0, "% draft\n");
    for (const label of ["PDF", "Both", "Source", "PDF", "Source"]) {
      pick(label);
      expect(await source()).toBe(v);
    }
    expect(sides().map(hidden)).toEqual([false, true]);
    expect(v.state.doc.toString()).toBe(`% draft\n${PAPER}`);
    expect(v.state.selection.main.head).toBe("% draft\n".length);
    act(() => { undo(v); });
    expect(v.state.doc.toString()).toBe(PAPER);
  });

  it("puts the keyboard in the source when the switch brings it back", async () => {
    fakeLatex("ready");
    renderPane();
    const v = await source();
    for (const label of ["Both", "Source"]) {
      pick("PDF");
      act(() => { v.contentDOM.blur(); });
      pick(label);
      expect(v.contentDOM).toHaveFocus();
    }
  });

  describe("while the person types in another pane", () => {
    /** A field outside the pane, holding the keyboard. */
    function elsewhere(): HTMLInputElement {
      const field = document.body.appendChild(document.createElement("input"));
      onTestFinished(() => field.remove());
      field.focus();
      return field;
    }

    it("leaves the keyboard there when a failed compile shows the source", async () => {
      localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "pdf", narrow: "pdf" }));
      const latex = fakeLatex("ready");
      let fail = () => {};
      latex.compile.mockImplementationOnce((p) => new Promise((done) => {
        fail = () => done({ ...ok(p), state: "failed", pdfPath: null, errors: [{ file: "main.tex", line: 3, plainMessage: "Broken.", texMessage: "" }] });
      }));
      renderPane();
      await source();
      await waitFor(() => expect(latex.compile).toHaveBeenCalledTimes(1));
      expect(sides().map(hidden)).toEqual([true, false]);
      const field = elsewhere();
      await act(async () => { fail(); });
      expect(await screen.findByRole("alert")).toHaveTextContent("Broken.");
      expect(sides().map(hidden)).toEqual([false, true]);
      expect(field).toHaveFocus();
    });

    it("leaves the keyboard there when a wider pane shows the source", async () => {
      width = 600;
      fakeLatex("ready");
      renderPane();
      await source();
      await waitFor(() => expect(sides().map(hidden)).toEqual([true, false]));
      const field = elsewhere();
      resize(1100);
      expect(sides().map(hidden)).toEqual([false, false]);
      expect(field).toHaveFocus();
    });
  });

  it("does not mount the PDF again or compile again when only the view changes", async () => {
    const latex = fakeLatex("ready");
    renderPane();
    const pdf = await screen.findByTestId("pdf");
    await waitFor(() => expect(latex.compile).toHaveBeenCalledTimes(1));
    for (const label of ["Source", "PDF", "Both", "Source", "Both"]) pick(label);
    await act(async () => {});
    expect(screen.getByTestId("pdf")).toBe(pdf);
    expect(pdfMounts).toBe(1);
    expect(latex.compile).toHaveBeenCalledTimes(1);
  });

  it("asks for no compile while only the source is shown, and makes the PDF on the way back", async () => {
    localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "source", narrow: "pdf" }));
    const latex = fakeLatex("ready");
    renderPane();
    await source();
    await act(async () => {});
    expect(latex.compile).not.toHaveBeenCalled();
    pick("Both");
    await waitFor(() => expect(latex.compile).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
  });

  it("offers the engine beside the source in a wide pane, and plain text keeps the same editor kind", async () => {
    fakeLatex("missing");
    renderPane();
    expect(await screen.findByRole("button", { name: "Download and make the PDF" })).toBeInTheDocument();
    expect(sides().map(hidden)).toEqual([false, false]);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing as plain text" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "View" })).toBeNull());
    expect((await source()).state.doc.toString()).toBe(PAPER);
    expect(document.querySelector(".latex-split")).toBeNull();
  });
});

describe("saving and outside edits in the source", () => {
  it("saves on ⌘S beside the PDF, and the head says Saved", async () => {
    fakeLatex("ready");
    const { api } = renderPane();
    const v = await source();
    typeAt(v, 0, "% mine\n");
    fireEvent.keyDown(v.contentDOM, { key: "s", ctrlKey: true });
    await waitFor(() => expect(api.data.documentFiles[DOCS_ID]![PATH]).toBe(`% mine\n${PAPER}`));
    await waitFor(() => expect(document.querySelector(".documents-state")).toHaveTextContent("Saved"));
  });

  it("takes an outside edit into the open source and makes the PDF from it", async () => {
    const latex = fakeLatex("ready");
    const { api } = renderPane();
    const v = await source();
    await waitFor(() => expect(latex.compile).toHaveBeenCalledTimes(1));
    const theirs = PAPER.replace("Hello.", "Hello from an agent.");
    api.data.documentFiles[DOCS_ID]![PATH] = theirs;
    act(() => { for (const cb of [...listeners]) cb({ environmentId: ENV, path: PATH, hash: `h:${theirs.length}:${theirs}` }); });
    await waitFor(() => expect(v.state.doc.toString()).toBe(theirs));
    expect(await source()).toBe(v);
    await waitFor(() => expect(latex.compile).toHaveBeenCalledTimes(2));
  });

  it("opens and edits the source where the engine is unsupported, with no PDF side", async () => {
    fakeLatex("unsupported");
    const { api } = renderPane();
    const v = await source();
    await act(async () => {});
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    expect(screen.queryByTestId("pdf")).toBeNull();
    expect(document.querySelector(".latex-split")).toBeNull();
    typeAt(v, 0, "% offline\n");
    fireEvent.keyDown(v.contentDOM, { key: "s", ctrlKey: true });
    await waitFor(() => expect(api.data.documentFiles[DOCS_ID]![PATH]).toBe(`% offline\n${PAPER}`));
  });
});
