import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus, LatexMainFile } from "@realm/contracts";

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
    PdfView: ({ path, version }: { path: string; version: string | null }) => {
      useEffect(() => { pdfMounts++; }, []);
      return <div data-testid="pdf" data-path={path} data-version={version ?? ""} />;
    },
  };
});

import { DocumentsPane } from "../DocumentsPane";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, item } from "../../../state/store.test-fakes";
import { setLatexClient, type LatexClient } from "./engine";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const ROOT = "/Users/u/Realm/spaces/paper";
const PATH = "papers/main.tex";
const PAPER = "\\documentclass{article}\n\\begin{document}\n\\bigl(x\\bigr, y\n\\end{document}\n";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const status = (state: LatexEngineStatus["state"]): LatexEngineStatus =>
  ({ state, version: "0.17.0", totalBytes: 21_704_674, receivedBytes: 0, error: null, confined: true });
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: "/Users/u/Realm/latex/builds/abc/current/main.pdf", synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });
/** Each compile waits until the test answers it, with `ok` or `failed`. `found` is the paper every
 *  file is part of (null: each file is its own). */
function fakeLatex(found: LatexMainFile | null = null) {
  const asked: { params: LatexCompileParams; answer: (r: (p: LatexCompileParams) => LatexCompileResult) => Promise<void> }[] = [];
  const compile = vi.fn((params: LatexCompileParams) => new Promise<LatexCompileResult>((resolve) => {
    asked.push({ params, answer: (r) => act(async () => { resolve(r(params)); }) });
  }));
  const compiled = new Set<(r: LatexCompileResult) => void>();
  const reconnected = new Set<() => void>();
  const client: LatexClient = {
    status: async () => status("ready"),
    install: async () => status("installing"),
    cancelInstall: async () => status("missing"),
    compile,
    mainFile: async () => found,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    onChanged: () => () => {},
    onCompiled: (fn) => { compiled.add(fn); return () => { compiled.delete(fn); }; },
    onReconnected: (fn) => { reconnected.add(fn); return () => { reconnected.delete(fn); }; },
  };
  setLatexClient(client);
  const finish = (r: LatexCompileResult) => act(async () => { for (const fn of [...compiled]) fn(r); });
  const reconnect = () => act(async () => { for (const fn of [...reconnected]) fn(); });
  return { compile, asked, finish, reconnect, compiled, reconnected };
}

let paneWidth = 1100;
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains("documents-body") ? paneWidth : 0; },
  });
});
afterAll(() => { if (realWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", realWidth); });
beforeEach(() => { localStorage.clear(); listeners.clear(); pdfMounts = 0; paneWidth = 1100; });
afterEach(() => { cleanup(); setLatexClient(null); });

const SECTION = "papers/sections/model.tex";
const PAPER_FOUND: LatexMainFile = { project: `${ROOT}/papers`, main: "main.tex", files: [`${ROOT}/${PATH}`, `${ROOT}/${SECTION}`] };

function renderPane(active = PATH) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [PATH, SECTION], activePath: active, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [PATH]: PAPER, "papers/sections/model.tex": "one\ntwo\nthree\nfour\n" } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  const { unmount } = render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api, unmount };
}

async function source(name = "main.tex"): Promise<EditorView> {
  const el = await screen.findByLabelText(`Edit ${name}`);
  const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement);
  if (!v) throw new Error("no CodeMirror view");
  return v;
}
/** Another app or an agent writes the file. */
function writeOutside(api: ReturnType<typeof fakeApi>, text: string) {
  api.data.documentFiles[DOCS_ID]![PATH] = text;
  act(() => { for (const cb of [...listeners]) cb({ environmentId: ENV, path: PATH, hash: `h:${text.length}:${text}` }); });
}

const LOG = "(main.tex\n! Missing delimiter (. inserted).\n<to be read again>\nl.3 \\bigl(x\\bigr,\n <img src=x onerror=alert(1)>\nNo pages of output.\n";
const broken = (e: Partial<LatexCompileResult["errors"][number]>[] = [{}], o: Partial<LatexCompileResult> = {}) => (p: LatexCompileParams): LatexCompileResult => ({
  ...ok(p), state: "failed", log: LOG,
  errors: e.map((x) => ({ file: "main.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted).", ...x })),
  ...o,
});
const row = () => screen.findByRole("alert");
const markedLine = (v: EditorView) => {
  const at = [...v.contentDOM.querySelectorAll(".cm-line")].findIndex((l) => l.classList.contains("cm-latex-error-line"));
  return at < 0 ? null : at + 1;
};

describe("a compile's errors", () => {
  it("names the line, marks it in the source, follows an edit above it and clears on success", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken([{}, { line: 9, plainMessage: "The second one." }]));
    expect(await row()).toHaveTextContent("Line 3: A bracket or delimiter is missing or does not match.");
    expect(await row()).not.toHaveTextContent("The second one.");
    const v = await source();
    await waitFor(() => expect(markedLine(v)).toBe(3));
    expect(v.dom.querySelector(".cm-gutterElement.cm-latex-error")?.textContent).toBe("3");
    expect(v.contentDOM.querySelector(".cm-latex-error-spot")?.textContent).toBe(",");
    act(() => { v.dispatch({ changes: { from: 0, insert: "% above\n" } }); });
    expect(markedLine(v)).toBe(4);
    // The pause saves the edit, which is the next compile.
    await waitFor(() => expect(latex.asked).toHaveLength(2), { timeout: 3000 });
    await latex.asked[1]!.answer(ok);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(markedLine(await source())).toBeNull();
  });

  it("does not mark a line the person has typed past since the compile was sent", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    const v = await source();
    act(() => { v.dispatch({ changes: { from: 0, insert: "% typed meanwhile\n" } }); });
    await latex.asked[0]!.answer(broken());
    await row();
    expect(markedLine(v)).toBeNull();
  });

  it("marks the line when the editor is drawn after the answer came", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    // Answered before anything waits on the editor: the mark comes when it is drawn.
    await latex.asked[0]!.answer(broken());
    await waitFor(async () => expect(markedLine(await source())).toBe(3));
  });

  it("keeps the row and the mark while the next compile runs, then clears them when it works", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    const v = await source();
    await latex.asked[0]!.answer(broken());
    await waitFor(() => expect(markedLine(v)).toBe(3));
    const height = (await row()).outerHTML;
    act(() => { v.dispatch({ changes: { from: v.state.doc.length, insert: "% more\n" } }); });
    await waitFor(() => expect(latex.asked).toHaveLength(2), { timeout: 3000 });
    // The text does not move while the PDF is made again.
    expect(screen.getByRole("alert").outerHTML).toBe(height);
    expect(markedLine(v)).toBe(3);
    await latex.asked[1]!.answer(ok);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(markedLine(v)).toBeNull();
  });

  it("replaces the row with the next failure", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken());
    writeOutside(api, `${PAPER}% two\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(await row()).toHaveTextContent("Line 3:");
    await latex.asked[1]!.answer(broken([{ line: 2, plainMessage: "Another one." }]));
    await waitFor(async () => expect(await row()).toHaveTextContent("Line 2: Another one."));
    await waitFor(async () => expect(markedLine(await source())).toBe(2));
  });

  it("goes to the line on a click, focusing the source", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken());
    fireEvent.click(within(await row()).getByRole("button", { name: /Line 3/ }));
    const v = await source();
    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3));
    expect(v.hasFocus).toBe(true);
  });

  it("shows the source first when only the PDF is up", async () => {
    localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "pdf", narrow: "pdf" }));
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    writeOutside(api, `${PAPER}% two\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    await latex.asked[1]!.answer(broken());
    expect(document.querySelector(".latex-view")).toHaveAttribute("data-view", "pdf");
    fireEvent.click(within(await row()).getByRole("button", { name: /Line 3/ }));
    await waitFor(() => expect(document.querySelector(".latex-view")).toHaveAttribute("data-view", "source"));
    const v = await source();
    await waitFor(() => expect(v.hasFocus).toBe(true));
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
  });

  it("names another file of the project and opens it at the line", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken([{ file: "sections/model.tex", line: 2 }]));
    const go = within(await row()).getByRole("button", { name: /sections\/model\.tex, line 2/ });
    fireEvent.click(go);
    const el = await screen.findByLabelText("Edit model.tex");
    const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement)!;
    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2));
  });

  it("says what it can with no line, no parsed error, or a timeout", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken([{ line: null, plainMessage: "The document never reaches \\end{document}." }]));
    expect(await row()).toHaveTextContent(/^The document never reaches/);
    expect(within(await row()).queryByRole("button", { name: /never reaches/ })).toBeNull();
    writeOutside(api, `${PAPER}% two\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    await latex.asked[1]!.answer(broken([]));
    await waitFor(async () => expect(await row()).toHaveTextContent("The PDF could not be made."));
    writeOutside(api, `${PAPER}% three\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(3));
    await latex.asked[2]!.answer(broken([{ file: null, line: null, plainMessage: "Compiling took longer than 60 s, so Realm stopped it.", texMessage: "" }], { state: "timeout" }));
    await waitFor(async () => expect(await row()).toHaveTextContent("Compiling took longer than 60 s"));
    fireEvent.click(within(await row()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(latex.asked).toHaveLength(4));
  });

  it("opens the log as plain text at the first error, copies it, and closes on Escape", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken());
    const log = within(await row()).getByRole("button", { name: "Log" });
    expect(log).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(log);
    expect(log).toHaveAttribute("aria-pressed", "true");
    const drawer = screen.getByRole("region", { name: "Log, main.log" });
    expect(drawer.querySelector(".latex-log-error")?.textContent).toBe("! Missing delimiter (. inserted).");
    expect(drawer.querySelector(".latex-log-at")?.textContent).toBe("l.3 \\bigl(x\\bigr,");
    expect(drawer.querySelector("[data-first]")).toBe(drawer.querySelector(".latex-log-error"));
    // The document's own text is in the log: it stays text.
    expect(drawer.querySelector("img")).toBeNull();
    expect(drawer).toHaveTextContent("<img src=x onerror=alert(1)>");
    fireEvent.click(within(drawer).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(LOG);
    fireEvent.keyDown(drawer.querySelector("pre")!, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Log, main.log" })).toBeNull();
    expect(log).toHaveAttribute("aria-pressed", "false");
    expect(document.activeElement).toBe(log);
    fireEvent.click(log);
    expect(document.activeElement).not.toBe(log);
    fireEvent.click(within(screen.getByRole("region", { name: "Log, main.log" })).getByRole("button", { name: "Close the log" }));
    expect(screen.queryByRole("region", { name: "Log, main.log" })).toBeNull();
    expect(document.activeElement).toBe(log);
  });

  it("offers Ask only where there is a session beside the pane", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken());
    expect(within(await row()).queryByRole("button", { name: "Ask the agent to fix it" })).toBeNull();
  });

  it("with a section open, names and marks the section's own line as this file's", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.asked[0]!.params.main).toBe("main.tex");
    await latex.asked[0]!.answer(broken([{ file: "sections/model.tex", line: 2, plainMessage: "In the section." }]));
    expect(await row()).toHaveTextContent("Line 2: In the section.");
    await waitFor(async () => expect(markedLine(await source("model.tex"))).toBe(2));
  });

  it("with a section open, an error in the main file is named by its path and marks nothing here", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken());
    expect(await row()).toHaveTextContent("main.tex, line 3: A bracket");
    const v = await source("model.tex");
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(markedLine(v)).toBeNull();
    fireEvent.click(within(await row()).getByRole("button", { name: /main\.tex, line 3/ }));
    const m = await source("main.tex");
    await waitFor(() => expect(m.state.doc.lineAt(m.state.selection.main.head).number).toBe(3));
    await waitFor(() => expect(markedLine(m)).toBe(3));
  });

  it("with the main file open, opens the section at its line and marks it there", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(broken([{ file: "sections/model.tex", line: 2 }]));
    expect(markedLine(await source())).toBeNull();
    fireEvent.click(within(await row()).getByRole("button", { name: /sections\/model\.tex, line 2/ }));
    const v = await source("model.tex");
    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2));
    await waitFor(() => expect(markedLine(v)).toBe(2));
  });

  it("reads the server's real paths against the pane's own, when a symlink sits between them", async () => {
    // The server follows symlinks: the space's folder under its real name.
    const real = `/private${ROOT}/papers`;
    const latex = fakeLatex({ project: real, main: "main.tex", files: [`${real}/main.tex`, `${real}/sections/model.tex`] });
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.asked[0]!.params.project).toBe(real);
    await latex.asked[0]!.answer(broken());
    expect(await row()).toHaveTextContent("Line 3: A bracket");
    await waitFor(async () => expect(markedLine(await source())).toBe(3));
  });
});
