import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus } from "@realm/contracts";
import { EditorView } from "@codemirror/view";

// The pane listens for file changes through the rpc singleton; nothing here needs a real one.
vi.mock("../../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));
// pdf.js never loads into jsdom: the viewer is a stand-in that says what it was asked to show.
vi.mock("../PdfView", () => ({
  PdfView: ({ documentsId, path, version }: { documentsId: string; path: string; version: string }) =>
    <div data-testid="pdf" data-owner={documentsId} data-path={path} data-version={version} />,
}));

import { DocumentsPane } from "../DocumentsPane";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, item } from "../../../state/store.test-fakes";
import { setLatexClient, useLatexEngineState, type LatexClient } from "./engine";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const ROOT = "/Users/u/Realm/spaces/paper";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });
const TOTAL = 21_704_674;
const status = (over: Partial<LatexEngineStatus> = {}): LatexEngineStatus =>
  ({ state: "missing", version: "0.17.0", totalBytes: TOTAL, receivedBytes: 0, error: null, confined: true, ...over });

function fakeLatex(initial: LatexEngineStatus | (() => Promise<LatexEngineStatus>), compiled: (p: LatexCompileParams) => LatexCompileResult = ok) {
  const calls: string[] = [];
  let changed: ((s: LatexEngineStatus) => void) | null = null;
  let reconnected: (() => void) | null = null;
  const compile = vi.fn(async (p: LatexCompileParams) => { calls.push("compile"); return compiled(p); });
  const client: LatexClient = {
    status: async () => { calls.push("status"); return typeof initial === "function" ? initial() : initial; },
    install: async () => { calls.push("install"); changed?.(status({ state: "installing" })); return status({ state: "installing" }); },
    // As the server does: the abort settles, "missing" goes out, and only then does the reply that
    // was taken while it was still installing arrive.
    cancelInstall: async () => { calls.push("cancelInstall"); changed?.(status()); return status({ state: "installing", receivedBytes: 1 }); },
    compile,
    // Each file is a paper of its own.
    mainFile: async () => null,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    onChanged: (fn) => { changed = fn; return () => { changed = null; }; },
    onCompiled: () => () => {},
    onReconnected: (fn) => { reconnected = fn; return () => { reconnected = null; }; },
  };
  setLatexClient(client);
  return { calls, compile, emit: (s: LatexEngineStatus) => act(() => { changed?.(s); }), reconnect: () => act(async () => { reconnected?.(); }) };
}

function ok(p: LatexCompileParams): LatexCompileResult {
  return { state: "ok", project: p.project, main: `${p.project}/${p.main}`, pdfPath: "/Users/u/Realm/latex/builds/abc/current/main.pdf",
    synctexPath: null, errors: [], log: "", durationMs: 400, confined: true };
}

function renderPane(path = "papers/main.tex", text = "\\documentclass{article}\n") {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [path], activePath: path, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [path]: text } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  const tree = () => (
    <StoreContext.Provider value={store}>
      <DocumentsPane item={paneItem} visible />
    </StoreContext.Provider>
  );
  const ui = render(tree());
  return { api, store, ui, tree };
}

const view = () => screen.getByRole("group", { name: "View" });

/** The source's CodeMirror view: jsdom lays nothing out, so text goes in as a transaction. */
async function source(name = "Edit main.tex"): Promise<EditorView> {
  const el = await screen.findByLabelText(name);
  const v = EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement);
  if (!v) throw new Error("no CodeMirror view");
  return v;
}
const typeInto = (v: EditorView, text: string) => act(() => { v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); });

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); setLatexClient(null); });

describe("a .tex file's first use", () => {
  it("offers the engine and downloads nothing until the button is pressed", async () => {
    const latex = fakeLatex(status());
    renderPane();
    const button = await screen.findByRole("button", { name: "Download and make the PDF" });
    expect(screen.getByText("Get the LaTeX engine")).toBeInTheDocument();
    expect(screen.getByText(/Realm downloads Tectonic, about 22 MB/)).toBeInTheDocument();
    expect(within(view()).getByRole("button", { name: "PDF" })).toHaveAttribute("aria-pressed", "true");
    expect(latex.calls).toEqual(["status"]);
    fireEvent.click(button);
    await waitFor(() => expect(latex.calls).toEqual(["status", "install"]));
    expect(latex.compile).not.toHaveBeenCalled();
  });

  it("asks nothing of the engine for a file that is not LaTeX", async () => {
    const latex = fakeLatex(status());
    renderPane("notes.md", "# Notes");
    await screen.findByRole("tab", { name: /^notes\b/ });
    expect(latex.calls).toEqual([]);
  });

  it("shows the download in bytes, and Cancel stops it", async () => {
    const latex = fakeLatex(status({ state: "installing", receivedBytes: 9_300_000 }));
    renderPane();
    expect(await screen.findByText("9.3 of 22 MB. Packages come next.")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Downloaded" })).toHaveAttribute("aria-valuenow", "9300000");
    latex.emit(status({ state: "installing", receivedBytes: 15_000_000 }));
    expect(screen.getByText("15.0 of 22 MB. Packages come next.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(latex.calls).toContain("cancelInstall"));
    expect(await screen.findByRole("button", { name: "Download and make the PDF" })).toBeInTheDocument();
  });

  it("shows the server's reason when the download failed, and tries again", async () => {
    const latex = fakeLatex(status({ state: "failed", error: "Tectonic could not be installed. The network went away." }));
    renderPane();
    expect(await screen.findByText("Tectonic could not be installed. The network went away.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(latex.calls).toEqual(["status", "install"]));
  });

  it("keeps editing as plain text, remembers it, and comes back to the engine from More", async () => {
    fakeLatex(status());
    const { ui, tree } = renderPane();
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing as plain text" }));
    expect((await source()).state.doc.toString()).toBe("\\documentclass{article}\n");
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();

    // Remembered: the pane drawn again opens the text, not the offer.
    ui.unmount();
    render(tree());
    expect(await screen.findByLabelText("Edit main.tex")).toBeInTheDocument();
    expect(screen.queryByText("Get the LaTeX engine")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Make the PDF" }));
    expect(await screen.findByRole("button", { name: "Download and make the PDF" })).toBeInTheDocument();
    expect(localStorage.getItem("realm.latex.plainText")).toBeNull();
  });

  it("keeps today's plain text where the server cannot make PDFs", async () => {
    fakeLatex(status({ state: "unsupported", totalBytes: null, confined: false }));
    renderPane();
    expect(await screen.findByLabelText("Edit main.tex")).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    expect(screen.queryByText("Get the LaTeX engine")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("menuitem", { name: "Make the PDF" })).toBeNull();
  });

  it("makes the PDF once installed: saves first, compiles the file's folder in its space, shows it", async () => {
    const latex = fakeLatex(status({ state: "ready" }));
    const { api } = renderPane();
    // Typing in the source, then asking for the PDF before the autosave.
    fireEvent.click(await within(await screen.findByRole("group", { name: "View" })).findByRole("button", { name: "Source" }));
    typeInto(await source(), "\\documentclass{article}\n% typed\n");
    latex.compile.mockClear();
    fireEvent.click(within(view()).getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(latex.compile).toHaveBeenCalled());
    expect(latex.compile.mock.calls[0]![0]).toEqual({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex" });
    expect(api.calls).toContain(`writeDocument:${DOCS_ID}:papers/main.tex`);
    const pdf = await screen.findByTestId("pdf");
    expect(pdf).toHaveAttribute("data-owner", "_latex");
    expect(pdf).toHaveAttribute("data-path", "abc/current/main.pdf");
  });

  it("shows a failed compile's first message over the source, which stays editable", async () => {
    let fail = true;
    const latex = fakeLatex(status({ state: "ready" }), (p) => fail
      ? { ...ok(p), state: "failed", pdfPath: null, errors: [
          { file: "main.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted)." },
          { file: "main.tex", line: 9, plainMessage: "The second one.", texMessage: "" },
        ] }
      : ok(p));
    renderPane();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Line 3: A bracket or delimiter is missing or does not match.");
    expect(alert).not.toHaveTextContent("The second one.");
    const editor = await source();
    typeInto(editor, "fixed");
    expect((await source()).state.doc.toString()).toBe("fixed");
    expect(await source()).toBe(editor);
    fail = false;
    const before = latex.compile.mock.calls.length;
    // A TeX error is mended by typing: the save after the pause compiles again.
    await waitFor(() => expect(latex.compile.mock.calls.length).toBeGreaterThan(before), { timeout: 3000 });
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
  });
});

describe("useLatexEngineState", () => {
  it("does not re-render on download progress, only when the state changes", async () => {
    const latex = fakeLatex(status());
    let renders = 0;
    const hook = renderHook(() => { renders++; return useLatexEngineState(true); });
    await waitFor(() => expect(hook.result.current).toBe("missing"));
    latex.emit(status({ state: "installing" }));
    const before = renders;
    for (let i = 1; i <= 50; i++) latex.emit(status({ state: "installing", receivedBytes: i * 400_000 }));
    expect(renders).toBe(before);
    latex.emit(status({ state: "ready" }));
    expect(hook.result.current).toBe("ready");
    expect(renders).toBe(before + 1);
  });
});

describe("the engine's status across a dropped connection", () => {
  it("reads the status again when the connection comes back, so a missed ready is not", async () => {
    let now = status({ state: "installing", receivedBytes: 5_000_000 });
    const latex = fakeLatex(async () => now);
    renderPane();
    expect(await screen.findByText("5.0 of 22 MB. Packages come next.")).toBeInTheDocument();
    // Down while the download finished: the ready event never arrived.
    now = status({ state: "ready" });
    await latex.reconnect();
    expect(await screen.findByTestId("pdf")).toBeInTheDocument();
    expect(latex.calls.filter((c) => c === "status")).toHaveLength(2);
  });

  it("offers the engine once the connection is back, when the first read failed", async () => {
    let fail = true;
    const latex = fakeLatex(async () => { if (fail) throw new Error("socket is closed"); return status(); });
    renderPane();
    expect(await screen.findByLabelText("Edit main.tex")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "View" })).toBeNull();
    fail = false;
    await latex.reconnect();
    expect(await screen.findByRole("button", { name: "Download and make the PDF" })).toBeInTheDocument();
  });

  it("keeps an event that lands before a slower status reply", async () => {
    let answer!: (s: LatexEngineStatus) => void;
    const latex = fakeLatex(() => new Promise<LatexEngineStatus>((r) => { answer = r; }));
    const hook = renderHook(() => useLatexEngineState(true));
    await waitFor(() => expect(latex.calls).toEqual(["status"]));
    latex.emit(status({ state: "ready" }));
    expect(hook.result.current).toBe("ready");
    await act(async () => { answer(status({ state: "installing" })); });
    expect(hook.result.current).toBe("ready");
  });

  it("keeps a reconnect's read over the first read when the first answers last", async () => {
    const answers: ((s: LatexEngineStatus) => void)[] = [];
    const latex = fakeLatex(() => new Promise<LatexEngineStatus>((r) => { answers.push(r); }));
    const hook = renderHook(() => useLatexEngineState(true));
    await waitFor(() => expect(answers).toHaveLength(1));
    await latex.reconnect();
    expect(answers).toHaveLength(2);
    await act(async () => { answers[1]!(status({ state: "ready" })); });
    expect(hook.result.current).toBe("ready");
    await act(async () => { answers[0]!(status({ state: "installing" })); });
    expect(hook.result.current).toBe("ready");
  });
});
