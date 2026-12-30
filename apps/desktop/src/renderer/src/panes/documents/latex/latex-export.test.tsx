import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus, LatexExportPaper, LatexExportPaperParams } from "@realm/contracts";

vi.mock("../../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));
vi.mock("../PdfView", () => ({ PdfView: () => <div data-testid="pdf" /> }));

import { DocumentsPane } from "../DocumentsPane";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, item } from "../../../state/store.test-fakes";
import { exited } from "../../../components/popover-exit.test-fakes";
import { setLatexClient, type LatexClient } from "./engine";
import { leftOutWords } from "./Export";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const ROOT = "/Users/u/Realm/spaces/paper";
const PATH = "coffee/main.tex";
const PAPER = "\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n";
const BUILT = "/Users/u/Realm/latex/builds/abc/current/main.pdf";
const ZIP = "/Users/u/Realm/latex/builds/abc/export/coffee.zip";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const status = (state: LatexEngineStatus["state"]): LatexEngineStatus =>
  ({ state, version: "0.17.0", totalBytes: 21_704_674, receivedBytes: 0, error: null, confined: true });
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: BUILT, synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });
const failed = (pdfPath: string | null) => (p: LatexCompileParams): LatexCompileResult => ({ ...ok(p), state: "failed", pdfPath, errors: [
  { file: "main.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "" },
] });

function fakeLatex(o: { state?: LatexEngineStatus["state"]; left?: LatexExportPaper["left"] } = {}) {
  const asked: { params: LatexCompileParams; answer: (r: (p: LatexCompileParams) => LatexCompileResult) => Promise<void> }[] = [];
  const exported: LatexExportPaperParams[] = [];
  const client: LatexClient = {
    status: async () => status(o.state ?? "ready"),
    install: async () => status("installing"),
    cancelInstall: async () => status("missing"),
    compile: (params) => new Promise((resolve) => { asked.push({ params, answer: (r) => act(async () => { resolve(r(params)); }) }); }),
    mainFile: async () => null,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    exportPaper: async (p) => { exported.push(p); return { path: ZIP, files: ["main.tex"], left: o.left ?? [] }; },
    onChanged: () => () => {},
    onCompiled: () => () => {},
    onReconnected: () => () => {},
  };
  setLatexClient(client);
  return { asked, exported };
}

let saveCopy: ReturnType<typeof vi.fn<(path: string) => Promise<string | null>>>;
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains("documents-body") ? 1100 : 0; },
  });
});
afterAll(() => { if (realWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", realWidth); });
beforeEach(() => {
  localStorage.clear();
  saveCopy = vi.fn(async (path: string) => `/Users/u/Downloads/${path.split("/").at(-1)}`);
  (window as { realm?: unknown }).realm = { files: { saveCopy } };
});
afterEach(() => { cleanup(); setLatexClient(null); delete (window as { realm?: unknown }).realm; });

function renderPane(open = [PATH]) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: open, activePath: PATH, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: Object.fromEntries(open.map((p) => [p, PAPER])) },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api, store };
}

const openExport = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Export" }));
  return screen.findByRole("menu", { name: "Export" });
};
const row = (name: RegExp | string) => screen.getByRole("menuitem", { name });

describe("Export in the LaTeX editor", () => {
  it("offers the PDF, this .tex and the whole paper, and saves the PDF that was built", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const menu = await openExport();
    expect([...menu.querySelectorAll(".menu-label")].map((e) => e.textContent)).toEqual(["PDF", "main.tex", "Whole paper as ZIP"]);
    fireEvent.click(row("PDF"));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(BUILT));
    expect(latex.asked).toHaveLength(1);
  });

  it("writes what was typed and waits for its PDF before saving it, saying so meanwhile", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const el = await screen.findByLabelText("Edit main.tex");
    const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement)!;
    act(() => { v.dispatch({ changes: { from: 0, insert: "% typed\n" } }); });
    await openExport();
    fireEvent.click(row("PDF"));
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(api.data.documentFiles[DOCS_ID]![PATH]).toBe(`% typed\n${PAPER}`);
    expect(screen.getByRole("button", { name: "Making the PDF…" })).toBeDisabled();
    expect(saveCopy).not.toHaveBeenCalled();
    await latex.asked[1]!.answer(ok);
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(BUILT));
    expect(await screen.findByRole("button", { name: "Export" })).toBeEnabled();
  });

  it("saves the PDF of what was typed meanwhile when typing goes on through the compile", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const el = await screen.findByLabelText("Edit main.tex");
    const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement)!;
    act(() => { v.dispatch({ changes: { from: 0, insert: "% typed\n" } }); });
    await openExport();
    fireEvent.click(row("PDF"));
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    act(() => { v.dispatch({ changes: { from: 0, insert: "% more\n" } }); });
    await waitFor(() => expect(latex.asked).toHaveLength(3), { timeout: 5000 });
    await latex.asked[1]!.answer(ok);
    expect(saveCopy).not.toHaveBeenCalled();
    await latex.asked[2]!.answer(ok);
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(BUILT));
    expect(await screen.findByRole("button", { name: "Export" })).toBeEnabled();
  }, 10000);

  it("ends an export with a word when another file is opened before its PDF is made", async () => {
    const latex = fakeLatex();
    const { store } = renderPane([PATH, "coffee/other.tex"]);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await openExport();
    fireEvent.click(row("PDF"));
    await screen.findByRole("button", { name: "Making the PDF…" });
    fireEvent.click(screen.getByRole("button", { name: "other" }));
    await waitFor(() => expect(store.getState().toasts.map((t) => t.text)).toEqual(["main.tex was not exported, because another file was opened."]));
    expect(await screen.findByRole("button", { name: "Export" })).toBeEnabled();
    expect(saveCopy).not.toHaveBeenCalled();
  });

  it("offers the last PDF that worked when the paper does not compile, and saves that one", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(failed(BUILT));
    await openExport();
    expect(screen.queryByRole("menuitem", { name: "PDF" })).toBeNull();
    const last = row("Last PDF that worked");
    expect(document.getElementById(last.getAttribute("aria-describedby")!)).toHaveTextContent("The paper does not compile now");
    fireEvent.click(last);
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(BUILT));
  });

  it("offers the last PDF that worked, rather than saving it, when the PDF made for the export fails", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const el = await screen.findByLabelText("Edit main.tex");
    act(() => { EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement)!.dispatch({ changes: { from: 0, insert: "\\broken\n" } }); });
    await openExport();
    fireEvent.click(row("PDF"));
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    await latex.asked[1]!.answer(failed(BUILT));
    await exited();
    const menu = await screen.findByRole("menu", { name: "Export" });
    expect(menu).not.toHaveAttribute("inert");
    expect(row("Last PDF that worked")).toBeInTheDocument();
    expect(saveCopy).not.toHaveBeenCalled();
    fireEvent.click(row("Last PDF that worked"));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(BUILT));
  });

  it("says in words that there is no PDF when the paper never compiled", async () => {
    const latex = fakeLatex();
    const { store } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(failed(null));
    await openExport();
    fireEvent.click(row("PDF"));
    await waitFor(() => expect(store.getState().toasts.map((t) => t.text)).toEqual(["There is no PDF to save yet. A bracket or delimiter is missing or does not match."]));
    expect(saveCopy).not.toHaveBeenCalled();
  });

  it("turns the PDF row off until the engine is here, and still saves the .tex", async () => {
    fakeLatex({ state: "missing" });
    renderPane();
    await screen.findByText("Get the LaTeX engine");
    await openExport();
    expect(row("PDF")).toBeDisabled();
    expect(document.getElementById(row("PDF").getAttribute("aria-describedby")!)).toHaveTextContent("Get the LaTeX engine first");
    fireEvent.click(row("main.tex"));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(`${ROOT}/${PATH}`));
  });

  it("zips the paper on the server and says what it left out once saved", async () => {
    const latex = fakeLatex({ left: [{ name: "gone.png", why: "missing" }, { name: ".env", why: "private" }] });
    const { store } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await openExport();
    fireEvent.click(row("Whole paper as ZIP"));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(ZIP));
    expect(latex.exported).toEqual([{ spaceId: "s1", project: `${ROOT}/coffee`, main: "main.tex" }]);
    await waitFor(() => expect(store.getState().toasts.map((t) => t.text)).toEqual(["Saved coffee.zip without gone.png (not found) and .env (private)."]));
  });

  it("does nothing more when the save dialog is cancelled", async () => {
    const latex = fakeLatex({ left: [{ name: "gone.png", why: "missing" }] });
    const { store } = renderPane();
    saveCopy.mockResolvedValue(null);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await openExport();
    fireEvent.click(row("Whole paper as ZIP"));
    await waitFor(() => expect(saveCopy).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(store.getState().toasts).toEqual([]);
  });

  it("says a failed save in words", async () => {
    const latex = fakeLatex();
    const { store } = renderPane();
    saveCopy.mockRejectedValue(new Error("The disk is full."));
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await openExport();
    fireEvent.click(row("main.tex"));
    await waitFor(() => expect(store.getState().toasts.map((t) => t.text)).toEqual(["Could not save it: The disk is full."]));
  });
});

describe("leftOutWords", () => {
  it("names up to three and counts the rest", () => {
    const left = ["a", "b", "c", "d", "e"].map((name) => ({ name, why: "missing" as const }));
    expect(leftOutWords(left.slice(0, 1))).toBe("a (not found)");
    expect(leftOutWords(left)).toBe("a (not found), b (not found), c (not found) and 2 more");
  });
});
