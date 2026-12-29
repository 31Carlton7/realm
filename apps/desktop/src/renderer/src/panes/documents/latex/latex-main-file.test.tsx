import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus, LatexMainFile, LatexMainFileParams } from "@realm/contracts";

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
const MAIN = "papers/main.tex";
const SECTION = "papers/sections/model.tex";
const PAPER = "\\documentclass{article}\n\\begin{document}\n\\input{sections/model}\n\\end{document}\n";
const MODEL = "The model.\n";
const PAPER_FOUND: LatexMainFile = { project: `${ROOT}/papers`, main: "main.tex", files: [`${ROOT}/${MAIN}`, `${ROOT}/${SECTION}`] };
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const status = (state: LatexEngineStatus["state"]): LatexEngineStatus =>
  ({ state, version: "0.17.0", totalBytes: 21_704_674, receivedBytes: 0, error: null, confined: true });
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: "/Users/u/Realm/latex/builds/abc/current/main.pdf", synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });

/** Compiles wait for the test to answer them; `mainFile` answers `found` at once, or waits when `hold` is set. */
function fakeLatex(found: LatexMainFile | null, o: { hold?: boolean } = {}) {
  const reconnected = new Set<() => void>();
  const asked: { params: LatexCompileParams; answer: () => Promise<void> }[] = [];
  const compile = vi.fn((params: LatexCompileParams) => new Promise<LatexCompileResult>((resolve) => {
    asked.push({ params, answer: () => act(async () => { resolve(ok(params)); }) });
  }));
  const held: (() => Promise<void>)[] = [];
  const mainFile = vi.fn((_p: LatexMainFileParams) => new Promise<LatexMainFile | null>((resolve) => {
    if (o.hold) held.push(() => act(async () => { resolve(found); }));
    else resolve(found);
  }));
  const reconnect = () => act(async () => { for (const fn of [...reconnected]) fn(); });
  const client: LatexClient = {
    status: async () => status("ready"),
    install: async () => status("installing"),
    cancelInstall: async () => status("missing"),
    compile,
    mainFile,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    onChanged: () => () => {},
    onCompiled: () => () => {},
    onReconnected: (fn) => { reconnected.add(fn); return () => { reconnected.delete(fn); }; },
  };
  setLatexClient(client);
  return { compile, asked, mainFile, held, reconnect };
}

beforeEach(() => { localStorage.clear(); listeners.clear(); pdfMounts = 0; });
afterEach(() => { cleanup(); setLatexClient(null); });

function renderPane(active: string) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [MAIN, SECTION], activePath: active, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [MAIN]: PAPER, [SECTION]: MODEL } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api };
}

/** Another app, an agent or another tab writes the file. */
function writeOutside(api: ReturnType<typeof fakeApi>, path: string, text: string) {
  api.data.documentFiles[DOCS_ID]![path] = text;
  act(() => { for (const cb of [...listeners]) cb({ environmentId: ENV, path, hash: `h:${text.length}:${text}` }); });
}
const openTab = (path: string) =>
  fireEvent.click(document.querySelector(`.documents-tab[data-path="${path}"] .documents-tab-label`)!);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });

describe("a section of a paper", () => {
  it("compiles the paper it is part of", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.mainFile).toHaveBeenCalledWith({ spaceId: "s1", path: `${ROOT}/${SECTION}` });
    expect(latex.asked[0]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex" });
  });

  it("compiles nothing while the paper is being looked up", async () => {
    const latex = fakeLatex(PAPER_FOUND, { hold: true });
    renderPane(SECTION);
    await waitFor(() => expect(latex.held).toHaveLength(1));
    await settle();
    expect(latex.compile).not.toHaveBeenCalled();
    await latex.held[0]!();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.asked[0]!.params.main).toBe("main.tex");
  });

  it("keeps the paper's PDF in the same viewer going between the main file and a section", async () => {
    const latex = fakeLatex(PAPER_FOUND, { hold: true });
    renderPane(MAIN);
    await waitFor(() => expect(latex.held).toHaveLength(1));
    await latex.held[0]!();
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer();
    const pdf = await screen.findByTestId("pdf");

    openTab(SECTION);
    await waitFor(() => expect(latex.held).toHaveLength(2));
    // While the section's answer is out, the paper's PDF stays where it was.
    expect(screen.getByTestId("pdf")).toBe(pdf);
    await latex.held[1]!();
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(latex.asked[1]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex" });
    await latex.asked[1]!.answer();
    expect(screen.getByTestId("pdf")).toBe(pdf);

    openTab(MAIN);
    await waitFor(() => expect(latex.held).toHaveLength(3));
    expect(screen.getByTestId("pdf")).toBe(pdf);
    await latex.held[2]!();
    await waitFor(() => expect(latex.asked).toHaveLength(3));
    await latex.asked[2]!.answer();
    expect(screen.getByTestId("pdf")).toBe(pdf);
    expect(pdf).toHaveAttribute("data-version", "2");
    expect(pdfMounts).toBe(1);
  });

  it("makes the paper again once when the open section is saved", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    const { api } = renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer();
    writeOutside(api, SECTION, "The model, revised.\n");
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(latex.mainFile).toHaveBeenCalledTimes(2);
    expect(latex.asked[1]!.params.main).toBe("main.tex");
    await latex.asked[1]!.answer();
    await settle();
    expect(latex.asked).toHaveLength(2);
  });

  it("makes the paper again when another of its files changes on disk", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    const { api } = renderPane(MAIN);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer();
    writeOutside(api, SECTION, "The model, by an agent.\n");
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    expect(latex.asked[1]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex" });
    // The main file's own lookup is not asked again: its file did not change.
    expect(latex.mainFile).toHaveBeenCalledTimes(1);
  });

  it("compiles the file alone, as before, when no main file is found", async () => {
    const latex = fakeLatex(null);
    renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.asked[0]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers/sections`, main: "model.tex" });
  });

  it("keeps the paper when the lookup cannot reach the server, and asks again on reconnect", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    const { api } = renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    await latex.asked[0]!.answer();
    latex.mainFile.mockRejectedValueOnce(new Error("disconnected"));
    writeOutside(api, SECTION, "The model, revised.\n");
    await waitFor(() => expect(latex.asked).toHaveLength(2));
    // Not the section alone, which would show the section's missing documentclass as an error.
    expect(latex.asked[1]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers`, main: "main.tex" });
    expect(latex.mainFile).toHaveBeenCalledTimes(2);
    await latex.reconnect();
    await waitFor(() => expect(latex.mainFile).toHaveBeenCalledTimes(3));
  });

  it("compiles the file alone when the first lookup cannot reach the server", async () => {
    const latex = fakeLatex(PAPER_FOUND);
    latex.mainFile.mockRejectedValueOnce(new Error("disconnected"));
    renderPane(SECTION);
    await waitFor(() => expect(latex.asked).toHaveLength(1));
    expect(latex.asked[0]!.params).toEqual({ spaceId: "s1", project: `${ROOT}/papers/sections`, main: "model.tex" });
  });
});
