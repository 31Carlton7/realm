import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Item, LatexCompileParams, LatexCompileResult, LatexEngineStatus } from "@realm/contracts";

/* The rpc singleton: the pane hears files change through it, and the agent's edits as session events. */
const listeners = new Map<string, Set<(p: unknown) => void>>();
vi.mock("../../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, cb: (p: unknown) => void) => {
      let set = listeners.get(event); if (!set) { set = new Set(); listeners.set(event, set); }
      set.add(cb);
      return () => set!.delete(cb);
    },
  }),
}));
/* The agent's marks have their own tests (agent-edits*.test); here the head only has to ask about the open
   file by its absolute path and say what it hears. */
const agentEdited = new Set<string>();
const agentListeners = new Set<() => void>();
const setAgentEdited = (file: string, on: boolean) => act(() => { if (on) agentEdited.add(file); else agentEdited.delete(file); for (const l of agentListeners) l(); });
vi.mock("./AgentEdits", async (real) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await real<typeof import("./AgentEdits")>()),
    useEditedByAgent: (file: string | null) => useSyncExternalStore((l) => { agentListeners.add(l); return () => agentListeners.delete(l); }, () => file !== null && agentEdited.has(file)),
  };
});
vi.mock("../PdfView", () => ({ PdfView: ({ path }: { path: string }) => <div data-testid="pdf" data-path={path} /> }));

import { DocumentsPane } from "../DocumentsPane";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi, item } from "../../../state/store.test-fakes";
import { setLatexClient, type LatexClient } from "./engine";
import { setPlainLatex } from "./plain-text";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const ROOT = "/Users/u/Realm/spaces/paper";
const PATH = "papers/main.tex";
const FILE = `${ROOT}/${PATH}`;
const PAPER = "\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n";
const BUILT = "/Users/u/Realm/latex/builds/abc/current/main.pdf";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

const ready: LatexEngineStatus = { state: "ready", version: "0.17.0", totalBytes: 1, receivedBytes: 1, error: null, confined: true };
const ok = (p: LatexCompileParams): LatexCompileResult => ({ state: "ok", project: p.project, main: `${p.project}/${p.main}`,
  pdfPath: BUILT, synctexPath: null, errors: [], log: "", durationMs: 400, confined: true });

function fakeLatex() {
  const client: LatexClient = {
    status: async () => ready,
    install: async () => ready,
    cancelInstall: async () => ready,
    compile: vi.fn(async (p: LatexCompileParams) => ok(p)),
    mainFile: async () => null,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    exportPaper: async () => ({ path: "/Users/u/Realm/latex/builds/abc/main.zip", files: ["main.tex"], left: [] }),
    onChanged: () => () => {},
    onCompiled: () => () => {},
    onReconnected: () => () => {},
  };
  setLatexClient(client);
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
let saveCopy: ReturnType<typeof vi.fn<(path: string) => Promise<string | null>>>;
beforeEach(() => {
  localStorage.clear(); listeners.clear(); paneWidth = 1100;
  saveCopy = vi.fn(async (path: string) => `/Users/u/Downloads/${path.split("/").at(-1)}`);
  (window as { realm?: unknown }).realm = { files: { saveCopy, reveal: vi.fn() } };
  fakeLatex();
});
afterEach(() => { agentEdited.clear(); cleanup(); setLatexClient(null); setPlainLatex(false); delete (window as { realm?: unknown }).realm; });

function renderPane() {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths: [PATH], activePath: PATH, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { [PATH]: PAPER } },
  });
  const store = createAppStore(api);
  store.setState({ environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never } });
  render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api };
}

const head = () => document.querySelector(".documents-head") as HTMLElement;
const state = () => document.querySelector(".documents-state");
const upToDate = () => waitFor(() => expect(state()?.textContent).toMatch(/PDF up to date$/));
const pickView = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name }));
const openMore = () => fireEvent.click(within(head()).getByRole("button", { name: "More" }));
const exportButton = () => within(head()).queryByRole("button", { name: "Export" });

describe("the LaTeX head", () => {
  it("has the files column's switch after the view switch, and it opens and shuts the column", async () => {
    renderPane();
    await upToDate();
    const toggle = within(head()).getByRole("button", { name: "Files and outline" });
    expect(toggle.previousElementSibling?.previousElementSibling).toBe(screen.getByRole("group", { name: "View" }));
    const was = toggle.getAttribute("aria-pressed");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe(was === "true" ? "false" : "true");
  });

  it("reads \"Edited by the agent\" while the open file's last change is the agent's, and \"Saved\" after", async () => {
    renderPane();
    await upToDate();
    expect(state()?.textContent).toBe("Saved · PDF up to date");
    setAgentEdited(`${ROOT}/papers/other.tex`, true);
    expect(state()?.textContent).toBe("Saved · PDF up to date");
    setAgentEdited(FILE, true);
    expect(state()?.textContent).toBe("Edited by the agent · PDF up to date");
    setAgentEdited(FILE, false);
    expect(state()?.textContent).toBe("Saved · PDF up to date");
  });

  it("keeps to the PDF's own state in a pane too narrow for Both, where the lines and their pill say it was the agent", async () => {
    paneWidth = 465;
    renderPane();
    await upToDate();
    expect(state()?.textContent).toBe("PDF up to date");
    setAgentEdited(FILE, true);
    expect(state()?.textContent).toBe("PDF up to date");
  });

  it("folds the whole path into one menu in a pane too narrow for Both", async () => {
    paneWidth = 465;
    renderPane();
    await upToDate();
    const path = within(head()).getByRole("navigation", { name: "Path" });
    expect(path.textContent).toBe("…");
    fireEvent.click(within(path).getByRole("button", { name: "Folders" }));
    const menu = await screen.findByRole("menu", { name: "Folders" });
    expect(within(menu).getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["Library", "papers"]);
  });

  it("keeps the Finder button in the head of a pane wide enough for Both", async () => {
    renderPane();
    await upToDate();
    expect(within(head()).queryByRole("button", { name: /^Show main\.tex in / })).not.toBeNull();
  });

  it("leaves the Finder to More in a pane too narrow for Both", async () => {
    paneWidth = 465;
    renderPane();
    await upToDate();
    expect(within(head()).queryByRole("button", { name: /^Show main\.tex in / })).toBeNull();
    openMore();
    expect(screen.getByRole("menuitem", { name: /^Show in / })).toBeTruthy();
  });

  it.each(["Source", "Both", "PDF"])("has Export in the head in the %s view of a wide pane", async (view) => {
    renderPane();
    await upToDate();
    pickView(view);
    await waitFor(() => expect(exportButton()).not.toBeNull());
    openMore();
    expect(screen.queryByRole("menuitem", { name: "Export…" })).toBeNull();
  });

  it.each(["Source", "PDF"])("folds Export into More in the %s view of a pane too narrow for Both, and opens the same menu from there", async (view) => {
    paneWidth = 465;
    renderPane();
    await waitFor(() => expect(screen.getByRole("group", { name: "View" }).querySelectorAll("button")).toHaveLength(2));
    pickView(view);
    await waitFor(() => expect(within(head()).getByRole("button", { name: "More" })).toBeTruthy());
    expect(exportButton()).toBeNull();
    openMore();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export…" }));
    const menu = await screen.findByRole("menu", { name: "Export" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^main\.tex/ }));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(FILE));
  });

  it("offers the .tex and the paper as a ZIP in More when the file is kept as plain text", async () => {
    setPlainLatex(true);
    renderPane();
    await screen.findByLabelText("Edit main.tex");
    expect(exportButton()).toBeNull();
    openMore();
    expect(screen.getByRole("menuitem", { name: "Make the PDF" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Export main.tex…" }));
    await waitFor(() => expect(saveCopy).toHaveBeenCalledWith(FILE));
    openMore();
    expect(screen.getByRole("menuitem", { name: "Export the paper as ZIP…" })).toBeTruthy();
  });
});
