import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus, LatexMainFile, LatexPdfPlace, LatexSourcePlace, LatexSyncToPdfParams, LatexSyncToSourceParams } from "@realm/contracts";
import type { PdfJumps } from "../PdfView";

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
// pdf.js never loads into jsdom: the viewer is a stand-in that keeps what LatexPdf hands it.
let pdfMounts = 0;
let shownJumps: PdfJumps | undefined;
vi.mock("../PdfView", async () => {
  const { useEffect } = await import("react");
  return {
    PdfView: ({ path, version, jumps }: { path: string; version: string | null; jumps?: PdfJumps }) => {
      useEffect(() => { pdfMounts++; }, []);
      shownJumps = jumps;
      return <div data-testid="pdf" data-path={path} data-version={version ?? ""} data-ring={jumps?.ring ? JSON.stringify(jumps.ring) : ""} />;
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
function fakeLatex(found: LatexMainFile | null = null, toSource: LatexSourcePlace | null = null, toPdf: LatexPdfPlace | null = null) {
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
    syncToPdf: vi.fn(async (_p: LatexSyncToPdfParams) => toPdf),
    syncToSource: vi.fn(async (_p: LatexSyncToSourceParams) => toSource),
    onChanged: () => () => {},
    onCompiled: (fn) => { compiled.add(fn); return () => { compiled.delete(fn); }; },
    onReconnected: (fn) => { reconnected.add(fn); return () => { reconnected.delete(fn); }; },
  };
  setLatexClient(client);
  const finish = (r: LatexCompileResult) => act(async () => { for (const fn of [...compiled]) fn(r); });
  const reconnect = () => act(async () => { for (const fn of [...reconnected]) fn(); });
  return { compile, asked, finish, reconnect, compiled, reconnected, client };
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
beforeEach(() => { localStorage.clear(); listeners.clear(); pdfMounts = 0; paneWidth = 1100; shownJumps = undefined; });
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


const caretLine = (v: EditorView) => v.state.doc.lineAt(v.state.selection.main.head).number;
const shownLine = (v: EditorView) => {
  const at = [...v.contentDOM.querySelectorAll(".cm-line")].findIndex((l) => l.classList.contains("cm-latex-sync-line"));
  return at < 0 ? null : at + 1;
};
/** ⌘J as jsdom's platform spells it (Ctrl, since it is not a Mac). Answers whether nothing took it. */
const commandJ = (el: Element) => fireEvent.keyDown(el, { key: "j", ctrlKey: true });
const PLACE: LatexPdfPlace = { page: 0, x: 100, y: 400, w: 300, h: 11, line: 3 };

describe("jumps between the source and the PDF", () => {
  it("asks nothing of the server until a jump is made", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    expect(latex.client.syncToPdf).not.toHaveBeenCalled();
    expect(latex.client.syncToSource).not.toHaveBeenCalled();
  });

  it("a double-click in the PDF puts the caret on the line and shows it", async () => {
    const latex = fakeLatex(null, { file: "main.tex", line: 3 });
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 300 }); });
    expect(latex.client.syncToSource).toHaveBeenCalledWith({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex", page: 0, x: 200, y: 300 });
    const v = await source();
    await waitFor(() => expect(caretLine(v)).toBe(3));
    await waitFor(() => expect(shownLine(v)).toBe(3));
  });

  it("opens another of the paper's files at its line", async () => {
    const latex = fakeLatex(PAPER_FOUND, { file: "sections/model.tex", line: 2 });
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 300 }); });
    const v = await source("model.tex");
    await waitFor(() => expect(caretLine(v)).toBe(2));
  });

  it("carries the line through what was typed since the PDF was made", async () => {
    const latex = fakeLatex(null, { file: "main.tex", line: 3 });
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    const v = await source();
    act(() => { v.dispatch({ changes: { from: 0, insert: "% one\n% two\n" } }); });
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 300 }); });
    await waitFor(() => expect(caretLine(v)).toBe(5));
  });

  it("does nothing where the build has no line", async () => {
    const latex = fakeLatex(null, null);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    const v = await source();
    const before = caretLine(v);
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 1, y: 1 }); });
    expect(caretLine(v)).toBe(before);
    expect(shownLine(v)).toBeNull();
  });

  it("⌘J in the source rings the caret's line in the PDF, and takes the chord from the terminal", async () => {
    const latex = fakeLatex(null, null, PLACE);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    const v = await source();
    act(() => { v.dispatch({ selection: { anchor: v.state.doc.line(3).from } }); });
    expect(commandJ(v.contentDOM)).toBe(false);
    await waitFor(() => expect(latex.client.syncToPdf).toHaveBeenCalledWith({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex", file: `${ROOT}/${PATH}`, line: 3 }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId("pdf").dataset.ring!)).toMatchObject({ page: 0, box: { x: 100, y: 400 } }));
  });

  it("⌘J anywhere else is left to the window's keymap", async () => {
    const latex = fakeLatex(null, null, PLACE);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const pdf = await screen.findByTestId("pdf");
    expect(commandJ(pdf)).toBe(true);
    expect(commandJ(document.body)).toBe(true);
    expect(latex.client.syncToPdf).not.toHaveBeenCalled();
  });

  it("⌘J from the source alone brings the PDF up beside it", async () => {
    const latex = fakeLatex(null, null, PLACE);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    act(() => { screen.getByRole("button", { name: "Source" }).click(); });
    await waitFor(() => expect(document.querySelector(".latex-view")?.getAttribute("data-view")).toBe("source"));
    commandJ((await source()).contentDOM);
    await waitFor(() => expect(document.querySelector(".latex-view")?.getAttribute("data-view")).toBe("both"));
    await waitFor(() => expect(screen.getByTestId("pdf").dataset.ring).not.toBe(""));
  });

  it("⌘J before there is any PDF is left to the terminal", async () => {
    const latex = fakeLatex(null, null, PLACE);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    const v = await source();
    expect(commandJ(v.contentDOM)).toBe(true);
    expect(latex.client.syncToPdf).not.toHaveBeenCalled();
  });

  it("acts only on the latest jump's answer", async () => {
    const latex = fakeLatex(null, { file: "main.tex", line: 3 });
    let late: (p: LatexSourcePlace) => void = () => {};
    vi.mocked(latex.client.syncToSource).mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    const v = await source();
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 50 }); });
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 300 }); });
    await waitFor(() => expect(caretLine(v)).toBe(3));
    await act(async () => { late({ file: "main.tex", line: 1 }); });
    expect(caretLine(v)).toBe(3);
  });

  it("drops an answer that comes after a new PDF landed", async () => {
    const latex = fakeLatex(null, null, PLACE);
    let late: (p: LatexPdfPlace) => void = () => {};
    vi.mocked(latex.client.syncToPdf).mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    commandJ((await source()).contentDOM);
    await waitFor(() => expect(latex.client.syncToPdf).toHaveBeenCalledTimes(1));
    writeOutside(api, PAPER.replace("y", "z"));
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    await latex.asked[1]!.answer(ok);
    await waitFor(() => expect(screen.getByTestId("pdf").dataset.version).toBe("1"));
    await act(async () => { late(PLACE); });
    expect(screen.getByTestId("pdf").dataset.ring).toBe("");
  });

  it("shows each jump's hint until that jump has been made once, then never again", async () => {
    const latex = fakeLatex(null, { file: "main.tex", line: 3 }, PLACE);
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    const v = await source();
    // No PDF yet: neither jump can be made, so neither hint shows.
    expect(document.querySelector(".cm-latex-hint")).toBeNull();
    expect(screen.queryByText("Double-click any spot to find its line")).toBeNull();
    await latex.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    await waitFor(() => expect(v.contentDOM.querySelector(".cm-latex-hint")?.textContent).toMatch(/^Show in PDF/));
    expect(screen.getByText("Double-click any spot to find its line")).toBeTruthy();
    commandJ(v.contentDOM);
    await waitFor(() => expect(v.contentDOM.querySelector(".cm-latex-hint")).toBeNull());
    expect(screen.getByText("Double-click any spot to find its line")).toBeTruthy();
    await act(async () => { shownJumps!.onDoubleClick({ page: 0, x: 200, y: 300 }); });
    await waitFor(() => expect(screen.queryByText("Double-click any spot to find its line")).toBeNull());
    cleanup();
    const again = fakeLatex();
    renderPane();
    await waitFor(() => expect(again.asked).toHaveLength(1));
    await again.asked[0]!.answer(ok);
    await screen.findByTestId("pdf");
    const w = await source();
    expect(w.contentDOM.querySelector(".cm-latex-hint")).toBeNull();
    expect(screen.queryByText("Double-click any spot to find its line")).toBeNull();
  });
});

