import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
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
const PAPER = "\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const status = (state: LatexEngineStatus["state"]): LatexEngineStatus =>
  ({ state, version: "0.17.0", totalBytes: 21_704_674, receivedBytes: 0, error: null, confined: true });
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: "/Users/u/Realm/latex/builds/abc/current/main.pdf", synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });
const failed = (p: LatexCompileParams): LatexCompileResult => ({ ...ok(p), state: "failed", errors: [
  { file: "main.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted)." },
] });

/** Each compile waits until the test answers it, with `ok` or `failed`. */
function fakeLatex() {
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
    // Each file is a paper of its own.
    mainFile: async () => null,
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

function renderPane() {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [PATH], activePath: PATH, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [PATH]: PAPER } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  const { unmount } = render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api, unmount };
}

async function source(): Promise<EditorView> {
  const el = await screen.findByLabelText("Edit main.tex");
  const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement);
  if (!v) throw new Error("no CodeMirror view");
  return v;
}
const head = () => document.querySelector(".documents-state");
/** Another app or an agent writes the file. */
function writeOutside(api: ReturnType<typeof fakeApi>, text: string) {
  api.data.documentFiles[DOCS_ID]![PATH] = text;
  act(() => { for (const cb of [...listeners]) cb({ environmentId: ENV, path: PATH, hash: `h:${text.length}:${text}` }); });
}

describe("the live PDF", () => {
  it("keeps the last good PDF in the same viewer while updating and after a failure, and says which", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const pdf = await screen.findByTestId("pdf");
    expect(pdf).toHaveAttribute("data-version", "0");
    await waitFor(() => expect(head()).toHaveTextContent("Saved · PDF up to date"));

    writeOutside(api, PAPER.replace("Hello.", "Hello $x."));
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(head()).toHaveTextContent("Saved · Updating the PDF…");
    expect(screen.getByTestId("pdf")).toBe(pdf);
    await latex.asked[1]!.answer(failed);
    expect(await screen.findByRole("alert")).toHaveTextContent("Line 3: A bracket or delimiter is missing or does not match.");
    expect(head()).toHaveTextContent("Showing the last good PDF");
    expect(head()).not.toHaveTextContent("Saved");
    // The PDF does not give way to the source: both sides stay, and it is the same viewer.
    expect(document.querySelector(".latex-view")).toHaveAttribute("data-view", "both");
    expect(screen.getByTestId("pdf")).toBe(pdf);
    expect(pdf).toHaveAttribute("data-version", "0");

    writeOutside(api, PAPER.replace("Hello.", "Hello $x$."));
    await waitFor(() => expect(latex.asked).toHaveLength(3));
    await latex.asked[2]!.answer(ok);
    await waitFor(() => expect(head()).toHaveTextContent("Saved · PDF up to date"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("pdf")).toBe(pdf);
    expect(pdf).toHaveAttribute("data-version", "1");
    expect(pdfMounts).toBe(1);
  });

  it("compiles once for a ⌘S save and the file-changed event it causes, reading what was typed", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const v = await source();
    act(() => { v.dispatch({ changes: { from: 0, insert: "% mine\n" } }); });
    fireEvent.keyDown(v.contentDOM, { key: "s", ctrlKey: true });
    const mine = `% mine\n${PAPER}`;
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(api.data.documentFiles[DOCS_ID]![PATH]).toBe(mine);
    // The watcher reports the pane's own write: the same hash, so no second compile.
    act(() => { for (const cb of [...listeners]) cb({ environmentId: ENV, path: PATH, hash: `h:${mine.length}:${mine}` }); });
    await latex.asked[1]!.answer(ok);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(latex.asked).toHaveLength(2);
  });

  it("drops a compile's answer once a newer edit has asked for another", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    const pdf = await screen.findByTestId("pdf");
    writeOutside(api, `${PAPER}% one\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    writeOutside(api, `${PAPER}% two\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(3));
    // The older compile answers last, with a failure; nothing of it shows.
    await latex.asked[2]!.answer(ok);
    await latex.asked[1]!.answer(failed);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pdf).toHaveAttribute("data-version", "1");
    expect(head()).toHaveTextContent("Saved · PDF up to date");
  });

  it("shows the newer compile's PDF when another pane's compile of the same file stops this one's", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    const { params, answer } = latex.asked[0]!;
    await answer((p) => ({ ...ok(p), state: "superseded", pdfPath: null }));
    await latex.finish({ ...ok(params), main: `${params.project}/other.tex` });
    expect(screen.queryByTestId("pdf")).toBeNull();
    await latex.finish(ok(params));
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
    expect(latex.asked).toHaveLength(1);
  });

  it("stops waiting for the newer compile once the pane is gone", async () => {
    const latex = fakeLatex();
    const { unmount } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    // The engine's own reconnect listener is there from the start: count only what the wait adds.
    const before = latex.reconnected.size;
    await latex.asked[0]!.answer((p) => ({ ...ok(p), state: "superseded", pdfPath: null }));
    expect(latex.compiled.size).toBe(1);
    unmount();
    expect(latex.compiled.size).toBe(0);
    expect(latex.reconnected.size).toBe(before);
  });

  it("asks again when the connection comes back while it waits for a newer compile", async () => {
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer((p) => ({ ...ok(p), state: "superseded", pdfPath: null }));
    // The server restarted: the newer compile's answer went out while the window was not listening.
    await latex.reconnect();
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(latex.compiled.size).toBe(0);
    await latex.asked[1]!.answer(ok);
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
  });

  it("compiles once when the PDF is opened with typing not yet saved", async () => {
    localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "source", narrow: "pdf" }));
    const latex = fakeLatex();
    const { api } = renderPane();
    const v = await source();
    act(() => { v.dispatch({ changes: { from: 0, insert: "% mine\n" } }); });
    fireEvent.click(await screen.findByRole("button", { name: "Both" }));
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(api.data.documentFiles[DOCS_ID]![PATH]).toBe(`% mine\n${PAPER}`);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(latex.asked).toHaveLength(1);
  });

  it("is up to date again when the file goes back to what the PDF was made from", async () => {
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await waitFor(() => expect(head()).toHaveTextContent("Saved · PDF up to date"));
    writeOutside(api, `${PAPER}% one\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    writeOutside(api, PAPER);
    await waitFor(() => expect(head()).toHaveTextContent("Saved · PDF up to date"));
    expect(latex.asked).toHaveLength(2);
  });

  it("leaves the source up while the keyboard is in it, when the error that brought it up is mended", async () => {
    localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "pdf", narrow: "pdf" }));
    const latex = fakeLatex();
    const { api } = renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(failed);
    const view = document.querySelector(".latex-view");
    expect(view).toHaveAttribute("data-view", "source");
    const v = await source();
    act(() => { v.contentDOM.focus(); });
    writeOutside(api, `${PAPER}% mended\n`);
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(view).toHaveAttribute("data-view", "source");
    await latex.asked[1]!.answer(ok);
    expect(view).toHaveAttribute("data-view", "source");
    act(() => { v.contentDOM.blur(); });
    expect(view).toHaveAttribute("data-view", "pdf");
  });

  it("says only how the PDF stands in a pane too narrow for Both", async () => {
    paneWidth = 465;
    const latex = fakeLatex();
    renderPane();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer(ok);
    await waitFor(() => expect(head()?.textContent).toBe("PDF up to date"));
  });

  it("says nothing about the PDF while only the source is shown", async () => {
    localStorage.setItem("realm.latex.view", JSON.stringify({ wide: "source", narrow: "pdf" }));
    const latex = fakeLatex();
    renderPane();
    await source();
    await act(async () => {});
    expect(latex.compile).not.toHaveBeenCalled();
    expect(head()).toHaveTextContent(/^Saved$/);
  });
});
