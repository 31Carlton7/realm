import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { CARET_DEFAULT, DOCUMENT_MAX_BYTES, platformCapabilities, type Item } from "@realm/contracts";

/** The pane subscribes to `documents.fileChanged` through the rpc singleton, which needs a real
 *  server port. Mocked here so the test can also FIRE that event — live reload and conflict handling
 *  are the behaviours most worth covering, and they are unreachable without it. */
const listeners = new Set<(p: { environmentId: string; path: string; hash: string | null }) => void>();
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, cb: (p: any) => void) => {
      if (event !== "documents.fileChanged") return () => {};
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  }),
}));
const fireChange = (p: { environmentId: string; path: string; hash: string | null }) => {
  act(() => { for (const cb of [...listeners]) cb(p); });
};

import { DocumentsPane, unshownReason } from "./DocumentsPane";
import { useDocumentsMenuItems } from "./shown-file";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";
import { exited } from "../../components/popover-exit.test-fakes";
import type { CellRun } from "../../state/notebooks-slice";
import { EditorView } from "@codemirror/view";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

function renderPane(files: Record<string, string>, openPaths: string[] = [], activePath: string | null = null) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths, activePath, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { ...files } },
  });
  const store = createAppStore(api);
  const ui = render(
    <StoreContext.Provider value={store}>
      <DocumentsPane item={paneItem} visible />
    </StoreContext.Provider>,
  );
  return { api, store, ui };
}

/** Switch the pane to Source. The buffer, tab and conflict behaviours under test are mode-independent;
 *  the textarea is simply the surface that can be driven directly. Rich mode has its own tests below. */
async function useSource() {
  fireEvent.click(await screen.findByRole("button", { name: "Source" }));
}

beforeEach(() => { listeners.clear(); vi.useRealTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("DocumentsPane", () => {
  it("keeps a grid loader in the pane until the active file is ready", async () => {
    renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    const loader = screen.getByRole("status", { name: "Loading documents" });
    expect(loader.querySelectorAll(".spinner-cell")).toHaveLength(9);
    expect(loader).toHaveTextContent(/^$/);
    await screen.findByRole("tab", { name: /^a\b/ });
    expect(loader).not.toBeInTheDocument();
  });

  it("reopens the tabs the workspace persisted, on the active one", async () => {
    renderPane({ "a.md": "# A", "b.md": "# B" }, ["a.md", "b.md"], "b.md");
    await screen.findByRole("tab", { name: /^b\b/ });
    await useSource();
    expect(screen.getByRole("tab", { name: /^a\b/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tab", { name: /^b\b/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByLabelText("Edit b.md")).toHaveValue("# B");
  });

  it("marks each open file's tab with its kind, not one page glyph for all", async () => {
    renderPane({ "notes.md": "# N", "server.ts": "export {}", "budget.csv": "a,b" }, ["notes.md", "server.ts", "budget.csv"], "notes.md");
    await screen.findByRole("tab", { name: /^notes\b/ });
    const marks = [...document.querySelectorAll(".documents-tab:not(.documents-home-tab) .file-mark")].map((m) => m.getAttribute("data-mark"));
    expect(marks).toEqual(["markdown", "typescript", "table"]);
  });

  it("switches tabs and shows the other document's text", async () => {
    renderPane({ "a.md": "# A", "b.md": "# B" }, ["a.md", "b.md"], "a.md");
    await useSource();
    await screen.findByLabelText("Edit a.md");
    fireEvent.click(screen.getByTitle("b.md"));
    expect(await screen.findByLabelText("Edit b.md")).toHaveValue("# B");
  });

  it("closing a tab drops it and falls back to another", async () => {
    renderPane({ "a.md": "# A", "b.md": "# B" }, ["a.md", "b.md"], "a.md");
    await useSource();
    await screen.findByLabelText("Edit a.md");
    fireEvent.click(screen.getByLabelText("Close a.md"));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.md/ })).toBeNull());
    expect(await screen.findByLabelText("Edit b.md")).toBeTruthy();
  });

  it("marks a tab unsaved while typing, then saves and clears it", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    const box = await screen.findByLabelText("Edit a.md");
    fireEvent.change(box, { target: { value: "# A edited" } });
    expect(await screen.findByLabelText("Unsaved")).toBeTruthy();
    // Autosave is debounced; wait it out rather than reaching into the timer.
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("writeDocument:"))).toBe(true), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByLabelText("Unsaved")).toBeNull());
    expect(api.data.documentFiles[DOCS_ID]?.["a.md"]).toBe("# A edited");
  });

  it("adopts an outside edit silently while the buffer is clean", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    await screen.findByLabelText("Edit a.md");
    api.data.documentFiles[DOCS_ID]!["a.md"] = "# rewritten by an agent";
    fireChange({ environmentId: ENV, path: "a.md", hash: "h-new" });
    await waitFor(() => expect(screen.getByLabelText("Edit a.md")).toHaveValue("# rewritten by an agent"));
    expect(screen.queryByRole("alert")).toBeNull(); // no prompt for a document you were only reading
  });

  /** The behaviour the whole conflict policy exists for: unsaved text is never silently replaced. */
  it("raises a conflict instead of clobbering unsaved text", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    const box = await screen.findByLabelText("Edit a.md");
    fireEvent.change(box, { target: { value: "the user's paragraph" } });

    api.data.documentFiles[DOCS_ID]!["a.md"] = "the agent's rewrite";
    fireChange({ environmentId: ENV, path: "a.md", hash: "h-agent" });

    expect(await screen.findByRole("alert")).toHaveTextContent(/changed on disk/i);
    expect(screen.getByLabelText("Edit a.md")).toHaveValue("the user's paragraph");
    expect(screen.getByLabelText("Needs attention")).toBeTruthy();
  });

  it("take-theirs adopts the version on disk", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    fireEvent.change(await screen.findByLabelText("Edit a.md"), { target: { value: "mine" } });
    api.data.documentFiles[DOCS_ID]!["a.md"] = "theirs";
    fireChange({ environmentId: ENV, path: "a.md", hash: "h-theirs" });
    fireEvent.click(await screen.findByText("Take theirs"));
    await waitFor(() => expect(screen.getByLabelText("Edit a.md")).toHaveValue("theirs"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keep-mine resolves the conflict and writes the user's text", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    fireEvent.change(await screen.findByLabelText("Edit a.md"), { target: { value: "mine" } });
    api.data.documentFiles[DOCS_ID]!["a.md"] = "theirs";
    fireChange({ environmentId: ENV, path: "a.md", hash: "h-theirs" });
    fireEvent.click(await screen.findByText("Keep mine"));
    await waitFor(() => expect(api.data.documentFiles[DOCS_ID]?.["a.md"]).toBe("mine"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a deletion without losing the text", async () => {
    renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    await screen.findByLabelText("Edit a.md");
    fireChange({ environmentId: ENV, path: "a.md", hash: null });
    expect(await screen.findByRole("alert")).toHaveTextContent(/deleted on disk/i);
    expect(screen.getByLabelText("Edit a.md")).toHaveValue("# A");
  });

  it("ignores changes from another environment", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    await screen.findByLabelText("Edit a.md");
    api.data.documentFiles[DOCS_ID]!["a.md"] = "should not appear";
    fireChange({ environmentId: "some-other-env", path: "a.md", hash: "h-other" });
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.getByLabelText("Edit a.md")).toHaveValue("# A");
  });

  it("opens a markdown document in rich mode by default", async () => {
    renderPane({ "a.md": "# Heading\n\nSome prose.\n" }, ["a.md"], "a.md");
    const surface = await screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
    expect(surface.querySelector("h1")?.textContent).toBe("Heading");
    // The source textarea is not mounted in rich mode — the two views are exclusive.
    expect(screen.queryByLabelText("Edit a.md")).toBeNull();
  });

  it("draws a picture beside a Markdown file outside the space from the preview listener (#1621)", async () => {
    // THE MUTANT: leave an outside file's src as written. The <img> loads `shot.png` against the
    // app's own origin and draws a broken image.
    renderPane({ "/tmp/notes/brief.md": "![x](shot.png)\n" }, ["/tmp/notes/brief.md"], "/tmp/notes/brief.md");
    const surface = await screen.findByLabelText("Rich text editor", {}, { timeout: 4000 });
    await waitFor(() => expect(surface.querySelector("img")?.getAttribute("src")).toBe(`http://127.0.0.1:4321/p/tok/${DOCS_ID}//tmp/notes/shot.png`));
  });

  it("opens a spreadsheet in the grid, with Source one click away", async () => {
    renderPane({ "q3.csv": "A,B\n1,2\n" }, ["q3.csv"], "q3.csv");
    // The sheet stack is lazy; the formula bar arriving means the chunk loaded and the grid mounted.
    await screen.findByTitle("Add column", {}, { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(await screen.findByLabelText("Edit q3.csv")).toHaveValue("A,B\n1,2\n");
  });

  it("with nothing open and no files anywhere, says where files will come from and offers to make one", async () => {
    // THE MUTANT this replaced: "Nothing open yet" over an empty pane, with one button and no word
    // about what the pane is for.
    renderPane({});
    expect(await screen.findByText("Nothing in this library yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New document" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add files" }).length).toBeGreaterThan(0);
    // The mockup's empty library has nothing to search, and says so rather than drawing a field.
    expect(screen.queryByRole("searchbox", { name: "Search files" })).toBeNull();
    // The strip holds only the Library: there is no file open for it to hold.
    expect(within(screen.getByRole("tablist", { name: "Library and pinned documents" })).getAllByRole("tab")).toHaveLength(1);
    expect(within(screen.getByRole("tablist", { name: "Open documents" })).queryAllByRole("tab")).toHaveLength(0);
  });
});

/**
 * Creating a document, and naming it afterwards.
 *
 * The old flow refused to create anything until a name was typed into the picker: five disabled
 * buttons behind a text field, for a file that did not exist yet. These cover the shape that replaced
 * it — pick a kind, get a working document, rename it whenever (or never).
 */

describe("DocumentsPane — making a document", () => {
  /** New, from wherever it is: the strip's "+" once something is open, the home's own button before. */
  const addMenu = async () => {
    await exited();
    const strip = screen.queryByRole("button", { name: "Add a document" });
    fireEvent.click(strip ?? await screen.findByRole("button", { name: "More" }));
  };

  it("marks each row of the folder picker with its file's kind", async () => {
    renderPane({ "shot.png": "", "server.ts": "export {}" });
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /A file in this folder/ }));
    await screen.findByRole("button", { name: "server.ts" });
    const marks = [...document.querySelectorAll(".documents-picker-list .file-mark")].map((m) => m.getAttribute("data-mark"));
    expect(marks).toEqual(["image", "typescript"]);
  });

  it("lets the folder picker open a notebook, and still greys what the pane cannot show", async () => {
    // THE MUTANT: the picker greying `.ipynb` as it did when notebooks were `unsupported`.
    renderPane({ "churn.ipynb": "{}", "archive.zip": "" });
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /A file in this folder/ }));
    expect(await screen.findByRole("button", { name: "churn.ipynb" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "archive.zip" })).toBeDisabled();
  });

  it("creates and opens a document from one menu pick — no name asked for", async () => {
    const { api } = renderPane({});
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Document" }));
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:Untitled document.md"));
    // It is OPEN, not merely created: the point of the change is that you land in the document.
    expect(await screen.findByRole("tab", { name: /Untitled document/ })).toHaveAttribute("aria-selected", "true");
  });

  it("gives each kind its own extension, so the editor that opens is the one the menu named", async () => {
    const { api } = renderPane({});
    for (const [label, path] of [
      ["Spreadsheet", "Untitled spreadsheet.csv"],
      ["Presentation", "Untitled presentation.slides.md"],
    ] as const) {
      await addMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      await waitFor(() => expect(api.calls).toContain(`createDocumentFile:docs1:${path}`));
    }
  });

  it("asks for a LaTeX paper's template and name before making it", async () => {
    const { api } = renderPane({});
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "LaTeX" }));
    expect(await screen.findByRole("dialog", { name: "New LaTeX document" })).toBeTruthy();
    expect(api.calls.some((c) => c.startsWith("createDocumentFile"))).toBe(false);
  });

  it("asks the same from the home's More", async () => {
    const { api } = renderPane({});
    await exited();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "LaTeX" }));
    expect(await screen.findByRole("dialog", { name: "New LaTeX document" })).toBeTruthy();
    expect(api.calls.some((c) => c.startsWith("createDocumentFile"))).toBe(false);
  });

  it("numbers the second untitled document instead of failing on the name that is taken", async () => {
    const { api } = renderPane({ "Untitled document.md": "# one" });
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Document" }));
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:Untitled document 2.md"));
  });

  it("lands with the name selected, so the next keystroke replaces it", async () => {
    renderPane({});
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Document" }));
    const field = await screen.findByLabelText("Document name") as HTMLInputElement;
    expect(field.value).toBe("Untitled document");
    expect(field).toHaveFocus();
  });

  it("a new document named over its placeholder takes the name as its title too", async () => {
    // It is made holding "# Untitled document". Typing a name over the field renamed the file and
    // left the heading saying Untitled document, the first thing on the page.
    const { api } = renderPane({});
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Document" }));
    const field = await screen.findByLabelText("Document name");
    fireEvent.change(field, { target: { value: "Q3 review" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.data.documentFiles.docs1?.["Q3 review.md"]).toBe("# Q3 review\n\n"), { timeout: 3000 });
  });

  it("a document someone has written in keeps its heading when renamed", async () => {
    const { api } = renderPane({ "Untitled document.md": "# Untitled document\n\nMy words.\n" }, ["Untitled document.md"], "Untitled document.md");
    fireEvent.click(await screen.findByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "Q3 review" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("renameDocumentFile:docs1:Untitled document.md:Q3 review.md"));
    await new Promise((r) => setTimeout(r, 900));
    expect(api.data.documentFiles.docs1?.["Q3 review.md"]).toBe("# Untitled document\n\nMy words.\n");
  });

  it("renames the file on disk, keeping the extension the user never typed", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    fireEvent.click(await screen.findByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "Q3 review" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("renameDocumentFile:docs1:a.md:Q3 review.md"));
    expect(await screen.findByRole("tab", { name: /Q3 review/ })).toBeTruthy();
  });

  it("keeps a deck a deck: the compound extension is not the user's to lose", async () => {
    const { api } = renderPane({ "d.slides.md": "---\nmarp: true\n---\n" }, ["d.slides.md"], "d.slides.md");
    fireEvent.click(await screen.findByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "Kickoff" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("renameDocumentFile:docs1:d.slides.md:Kickoff.slides.md"));
  });

  it("Escape abandons the rename, and an emptied name is not a rename at all", async () => {
    const { api } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    fireEvent.click(await screen.findByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "gone" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await screen.findByTitle("a.md — click to rename");

    fireEvent.click(screen.getByTitle(/click to rename/));
    const again = screen.getByLabelText("Document name");
    fireEvent.change(again, { target: { value: "   " } });
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(screen.getByTitle("a.md — click to rename")).toBeTruthy());
    expect(api.calls.some((c) => c.startsWith("renameDocumentFile:"))).toBe(false);
  });

  it("a second document switches the open name field to it", async () => {
    // The real guard for this is in documents-pane-live.mjs, not here: the failure mode is a field
    // that does NOT remount when the active document changes, and jsdom remounts it anyway, so this
    // passes with or without the `key` that fixes it. Kept as a statement of the intended behaviour.
    const { api } = renderPane({});
    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Document" }));
    await waitFor(() => expect((screen.getByLabelText("Document name") as HTMLInputElement).value).toBe("Untitled document"));

    await addMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Spreadsheet" }));
    await waitFor(() => expect((screen.getByLabelText("Document name") as HTMLInputElement).value).toBe("Untitled spreadsheet"));

    fireEvent.blur(screen.getByLabelText("Document name"));
    await waitFor(() => expect(api.data.documentFiles.docs1?.["Untitled spreadsheet.csv"]).toBeDefined());
    expect(api.calls.some((c) => c.startsWith("renameDocumentFile:"))).toBe(false);
  });

  it("the open editor survives the rename — its text is not reloaded from disk", async () => {
    renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    await useSource();
    fireEvent.change(await screen.findByLabelText("Edit a.md"), { target: { value: "unsaved words" } });
    fireEvent.click(screen.getByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "renamed" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByLabelText("Edit renamed.md")).toHaveValue("unsaved words");
  });
});

describe("the code editor's own cursors follow the caret, not the terminal", () => {
  it("blink with the caret's animation, and hold still where it is Solid, whatever the terminal's switch says", async () => {
    /* THE shared-switch mutant, and the one a settings test cannot see: the terminal's blink and the
       caret's animation both say "blink" somewhere, and the page looks right either way — while the
       editor answers to the terminal's control. The editor's primary caret is the app's now; what
       CodeMirror still draws (a second selection's cursors) follows the caret it stands beside.

       The two are set to OPPOSITE answers on purpose: reading the wrong one is the only way to fail. */
    const { store, ui } = renderPane({ "a.ts": "const x = 1;" }, ["a.ts"], "a.ts");
    act(() => store.setState({ terminalCursorBlink: false, caret: { ...CARET_DEFAULT, animation: "pulse" } }));
    const rate = async () => {
      const layer = await waitFor(() => {
        const el = ui.container.querySelector(".cm-cursorLayer") as HTMLElement | null;
        if (!el) throw new Error("no cursor layer yet");
        return el;
      });
      return layer.style.animationDuration;
    };
    expect(await rate()).toBe("1200ms");

    act(() => store.setState({ terminalCursorBlink: true, caret: { ...CARET_DEFAULT, animation: "solid" } }));
    await waitFor(async () => expect(await rate()).toBe("0ms"));
  });
});

/** The space's folder, so a notebook has the absolute path its runs are kept by and the page shows Run. */
const inSpace = (store: ReturnType<typeof createAppStore>) => act(() => store.setState({
  activeSpaceId: "s1",
  environments: { [ENV]: { id: ENV, spaceId: "s1", path: "/work", branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never },
}));

describe("a notebook", () => {
  const nb = JSON.stringify({
    nbformat: 4, metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python" } },
    cells: [{ cell_type: "markdown", metadata: {}, source: "# Churn" }, { cell_type: "code", metadata: {}, execution_count: 3, source: "x = 1", outputs: [] }],
  });

  it("opens in the Notebook view, as a page of its cells", async () => {
    // THE MUTANT: the pane defaulting to Source, and a notebook opens as its JSON.
    const { ui } = renderPane({ "churn.ipynb": nb }, ["churn.ipynb"], "churn.ipynb");
    expect(await screen.findByRole("tab", { name: /^churn\.ipynb/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Notebook" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(ui.container.querySelector(".documents-editor .nb-page")).not.toBeNull());
    expect(ui.container.querySelector(".nb-md h1")!.textContent).toBe("Churn");
    expect(ui.container.querySelector('.nb-cell[data-kind="code"] .nb-count')!.textContent).toBe("[3]");
    expect(ui.container.querySelector(".cm-content")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });

  it("says Saved for a notebook in the space, and that the cells are read-only for one outside it with Run buttons", async () => {
    // THE MUTANT: `readsOnly` still taking every notebook, which reads "Cells are read-only" for a file the page writes.
    const { store, ui } = renderPane({ "churn.ipynb": nb }, ["churn.ipynb"], "churn.ipynb");
    inSpace(store);
    await waitFor(() => expect(ui.container.querySelector(".nb-run")).not.toBeNull());
    expect(screen.getByRole("status").textContent).toBe("Saved");
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    await waitFor(() => expect(ui.container.querySelector(".cm-content")).not.toBeNull());
    expect(screen.getByRole("status").textContent).toBe("Saved");
    ui.unmount();

    const outside = renderPane({ "/elsewhere/churn.ipynb": nb }, ["/elsewhere/churn.ipynb"], "/elsewhere/churn.ipynb");
    inSpace(outside.store);
    fireEvent.click(await screen.findByRole("button", { name: "Notebook" }));
    await waitFor(() => expect(outside.ui.container.querySelector(".nb-run")).not.toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent("Cells are read-only");
    fireEvent.click(outside.ui.container.querySelector<HTMLElement>(".nb-source pre")!);
    expect(outside.ui.container.querySelector(".nb-source[data-editing]")).toBeNull();
  });

  it("says which of the space's folders it is in, and never that it is outside the space", async () => {
    // THE MUTANT: the crumb kept for the files the pane writes, which a notebook is not.
    const { ui } = renderPane({ "week 3/churn.ipynb": nb }, ["week 3/churn.ipynb"], "week 3/churn.ipynb");
    await screen.findByRole("tab", { name: /^churn\.ipynb/ });
    await waitFor(() => expect([...ui.container.querySelectorAll(".documents-crumb .seg")].map((n) => n.textContent)).toEqual(["Library", "week 3"]));
    expect(ui.container.querySelector(".documents-where")).toBeNull();
  });

  it("shows its JSON in Source, read-only: typing changes nothing", async () => {
    const { ui, api } = renderPane({ "churn.ipynb": nb }, ["churn.ipynb"], "churn.ipynb");
    fireEvent.click(await screen.findByRole("button", { name: "Source" }));
    const content = await waitFor(() => {
      const el = ui.container.querySelector(".cm-content");
      if (!el) throw new Error("no code editor yet");
      return el as HTMLElement;
    });
    expect(content).toHaveAttribute("contenteditable", "false");
    expect(content.textContent).toContain('"nbformat":4');
    fireEvent.keyDown(content, { key: "a" });
    fireEvent.input(content, { data: "a" });
    expect(content.textContent).not.toContain('a{"nbformat"');
    expect(ui.container.querySelector("textarea.documents-source")).toBeNull();
    expect(api.calls.some((c) => c.startsWith("writeDocument"))).toBe(false);
  });

  describe("keeping its runs", () => {
    const ABS = "/work/churn.ipynb";
    // As Jupyter wrote it: one space a level, a newline at the end. The code cell has no id, so it is `cell-1`.
    const saved = `${JSON.stringify(JSON.parse(nb), null, 1)}\n`;
    const runOf = (cell: CellRun) => ({ kernel: { kernelId: "k1", displayName: "Python 3" }, starting: false, setup: null, waiting: [], error: null, cells: { "cell-1": cell } });
    const ran: CellRun = { state: "done", count: 7, outputs: [{ output: { output_type: "stream", name: "stdout", text: "ran\n" }, displayId: null }], clearOnNext: false };

    /** Writes wait for `land()`, and each one's base hash is kept. */
    function holdWrites(api: ReturnType<typeof renderPane>["api"]) {
      const write = api.writeDocument.bind(api);
      const held = { bases: [] as (string | null)[], land: null as null | (() => void) };
      api.writeDocument = (id, path, text, base) => new Promise((res) => {
        held.bases.push(base);
        held.land = () => res(write(id, path, text, base));
      });
      return held;
    }

    it("writes a finished run into the file through the guard, and draws the file's again once it is there", async () => {
      const { api, store, ui } = renderPane({ "churn.ipynb": saved }, ["churn.ipynb"], "churn.ipynb");
      inSpace(store);
      await waitFor(() => expect(ui.container.querySelector(".nb-run")).not.toBeNull());
      const held = holdWrites(api);
      act(() => store.setState({ notebookRuns: { [ABS]: runOf(ran) } }));
      await waitFor(() => expect(held.land).not.toBeNull(), { timeout: 3000 });
      // THE MUTANT: the run forgotten as soon as the text has it, before the file does.
      expect(store.getState().notebookRuns[ABS]!.cells["cell-1"]).toBe(ran);
      expect(screen.getByRole("status").textContent).toBe("Saving…");
      expect(held.bases).toEqual([`h:${saved.length}:${saved}`]);
      await act(async () => held.land!());
      // THE MUTANT: the run never forgotten, so the page keeps the window's outputs over the file's.
      await waitFor(() => expect(store.getState().notebookRuns[ABS]!.cells["cell-1"]).toBeUndefined());
      const disk = api.data.documentFiles[DOCS_ID]!["churn.ipynb"]!;
      expect(JSON.parse(disk).cells[1]).toMatchObject({ execution_count: 7, outputs: [{ name: "stdout", output_type: "stream", text: ["ran\n"] }] });
      // Everything before the run's values is the file's own bytes.
      const before = saved.indexOf('"execution_count"');
      expect(disk.slice(0, before)).toBe(saved.slice(0, before));
      expect(ui.container.querySelector('.nb-cell[data-cell="cell-1"] .nb-count')!.textContent).toBe("[7]");
      expect(ui.container.querySelector('.nb-cell[data-cell="cell-1"] .nb-text')!.textContent).toBe("ran\n");
    });

    it("lets a finished run go when the file is rewritten under its tab, and never writes it over the new outputs", async () => {
      // THE MUTANT: the reload not forgetting the run, and the page writes [7] over the agent's [12] once the tab is shown.
      const { api, store, ui } = renderPane({ "churn.ipynb": saved, "notes.md": "# N" }, ["churn.ipynb", "notes.md"], "notes.md");
      inSpace(store);
      await screen.findByRole("tab", { name: /^churn\.ipynb/ });
      act(() => store.setState({ notebookRuns: { [ABS]: runOf(ran) } }));
      const rewritten = JSON.parse(saved);
      rewritten.cells[1].execution_count = 12;
      rewritten.cells[1].outputs = [{ output_type: "stream", name: "stdout", text: ["agent\n"] }];
      const agent = `${JSON.stringify(rewritten, null, 1)}\n`;
      api.data.documentFiles[DOCS_ID]!["churn.ipynb"] = agent;
      fireChange({ environmentId: ENV, path: "churn.ipynb", hash: "h-agent" });
      await waitFor(() => expect(store.getState().notebookRuns[ABS]!.cells["cell-1"]).toBeUndefined());

      fireEvent.click(screen.getByTitle("churn.ipynb"));
      await waitFor(() => expect(ui.container.querySelector(".nb-page")).not.toBeNull());
      await new Promise((r) => setTimeout(r, 1200));
      expect(api.calls.some((c) => c.startsWith("writeDocument"))).toBe(false);
      expect(api.data.documentFiles[DOCS_ID]!["churn.ipynb"]).toBe(agent);
      expect(ui.container.querySelector('.nb-cell[data-cell="cell-1"] .nb-count')!.textContent).toBe("[12]");
    });

    it("leaves a run that is still going out of the file", async () => {
      // THE MUTANT: a running cell counted as finished, and its half-printed outputs written.
      const { api, store, ui } = renderPane({ "churn.ipynb": saved }, ["churn.ipynb"], "churn.ipynb");
      inSpace(store);
      await waitFor(() => expect(ui.container.querySelector(".nb-run")).not.toBeNull());
      act(() => store.setState({ notebookRuns: { [ABS]: runOf({ ...ran, state: "running" }) } }));
      await new Promise((r) => setTimeout(r, 1200));
      expect(api.calls.some((c) => c.startsWith("writeDocument"))).toBe(false);
      expect(store.getState().notebookRuns[ABS]!.cells["cell-1"]!.state).toBe("running");
    });

    it("opens a cell's editor with the caret before the character clicked, before the editor has laid out a line", async () => {
      // THE MUTANT: the click's place left for CodeMirror to find after it measures, so the caret starts at 0.
      const { ui } = renderPane({ "churn.ipynb": saved }, ["churn.ipynb"], "churn.ipynb");
      await waitFor(() => expect(ui.container.querySelector(".nb-page")).not.toBeNull());
      const pre = ui.container.querySelector<HTMLElement>('.nb-cell[data-cell="cell-1"] .nb-source pre')!;
      const text = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT).nextNode()!;
      document.caretPositionFromPoint = () => ({ offsetNode: text, offset: 3 }) as CaretPosition;
      try {
        fireEvent.click(pre, { clientX: 40, clientY: 12 });
      } finally {
        delete (document as Partial<Document>).caretPositionFromPoint;
      }
      const content = await waitFor(() => {
        const el = ui.container.querySelector<HTMLElement>(".nb-source[data-editing] .cm-content");
        if (!el) throw new Error("no cell editor yet");
        return el;
      });
      expect(EditorView.findFromDOM(content)!.state.selection.main.head).toBe(3);
    });

    it("edits a code cell's source where it is read, and writes that cell's source alone", async () => {
      // THE MUTANT: the pane not handing the page its onChange, and a click in the code does nothing.
      const { api, ui } = renderPane({ "churn.ipynb": saved }, ["churn.ipynb"], "churn.ipynb");
      await waitFor(() => expect(ui.container.querySelector(".nb-page")).not.toBeNull());
      fireEvent.click(ui.container.querySelector<HTMLElement>('.nb-cell[data-cell="cell-1"] .nb-source pre')!);
      const content = await waitFor(() => {
        const el = ui.container.querySelector<HTMLElement>('.nb-cell[data-cell="cell-1"] .nb-source[data-editing] .cm-content');
        if (!el) throw new Error("no cell editor yet");
        return el;
      });
      const view = EditorView.findFromDOM(content)!;
      act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "\nprint(x)" } }));
      await waitFor(() => expect(api.calls.some((c) => c.startsWith("writeDocument:"))).toBe(true), { timeout: 3000 });
      const disk = api.data.documentFiles[DOCS_ID]!["churn.ipynb"]!;
      expect(disk).toBe(saved.replace('"source": "x = 1"', '"source": [\n    "x = 1\\n",\n    "print(x)"\n   ]'));
      fireEvent.keyDown(content, { key: "Escape" });
      await waitFor(() => expect(ui.container.querySelector(".nb-source[data-editing]")).toBeNull());
      expect(ui.container.querySelector('.nb-cell[data-cell="cell-1"] .nb-source pre')!.textContent).toBe("x = 1\nprint(x)");
    });

    it("runs the cell on ⇧↵ in its editor, without breaking the line", async () => {
      // THE MUTANT: the cell's keys taken on the way up, after the editor has put a newline in.
      const { api, store, ui } = renderPane({ "churn.ipynb": saved }, ["churn.ipynb"], "churn.ipynb");
      inSpace(store);
      await waitFor(() => expect(ui.container.querySelector(".nb-run")).not.toBeNull());
      fireEvent.click(ui.container.querySelector<HTMLElement>('.nb-cell[data-cell="cell-1"] .nb-source pre')!);
      const content = await waitFor(() => {
        const el = ui.container.querySelector<HTMLElement>(".nb-source[data-editing] .cm-content");
        if (!el) throw new Error("no cell editor yet");
        return el;
      });
      fireEvent.keyDown(content, { key: "Enter", shiftKey: true });
      await waitFor(() => expect(api.calls).toContain("notebookRun:k1:cell-1"));
      expect(EditorView.findFromDOM(content)!.state.doc.toString()).toBe("x = 1");
    });
  });

  it("offers the source of a notebook that is not JSON", async () => {
    const { ui } = renderPane({ "broken.ipynb": '{"cells": [' }, ["broken.ipynb"], "broken.ipynb");
    expect(await screen.findByText("This notebook isn't valid JSON.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show source" }));
    await waitFor(() => expect(ui.container.querySelector(".cm-content")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("an HTML page longer than the editors take", () => {
  it("shows its source read-only, and a page within the ceiling stays editable", async () => {
    // THE MUTANT: the source textarea editable at any length, where a 10 MB page took 3 s a keystroke.
    const big = `<p>${"x".repeat(DOCUMENT_MAX_BYTES)}</p>`;
    const { api } = renderPane({ "big.html": big, "small.html": "<p>s</p>" }, ["big.html", "small.html"], "big.html");
    await useSource();
    const source = await screen.findByLabelText("Read big.html");
    expect(source).toHaveAttribute("readonly");
    expect(screen.getByRole("status")).toHaveTextContent("Read-only");
    expect(screen.getByRole("status")).toHaveAttribute("title", "The pane edits a page's source up to 2 MB. Open this one in another editor to change it.");
    fireEvent.change(source, { target: { value: "typed" } });
    expect(api.calls.some((c) => c.startsWith("writeDocument"))).toBe(false);

    fireEvent.click(screen.getByTitle("small.html"));
    expect(await screen.findByLabelText("Edit small.html")).not.toHaveAttribute("readonly");
    expect(screen.getByRole("status")).not.toHaveTextContent("Read-only");
  });

  it("leaves a source file that long editable: the code editor draws only what is on screen", async () => {
    renderPane({ "run.log": "x".repeat(DOCUMENT_MAX_BYTES + 1) }, ["run.log"], "run.log");
    await screen.findByRole("tab", { name: /^run\.log/ });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
  });
});

describe("a file the pane cannot show", () => {
  it("says why in a sentence, from the read's refusal", () => {
    const err = (code: string, message = "x") => Object.assign(new Error(message), { code });
    expect(unshownReason("/a/huge.md", err("TOO_LARGE"))).toEqual({ says: "huge.md is too large to show here. The pane opens files up to 2 MB.", gone: false });
    expect(unshownReason("/a/plots.ipynb", err("TOO_LARGE"))).toEqual({ says: "plots.ipynb is too large to show here. The pane opens notebooks up to 64 MB.", gone: false });
    expect(unshownReason("/a/run.log", err("TOO_LARGE"))).toEqual({ says: "run.log is too large to show here. The pane opens code and text files up to 10 MB.", gone: false });
    expect(unshownReason("/a/scan.html", err("TOO_LARGE"))).toEqual({ says: "scan.html is too large to show here. The pane opens HTML pages up to 16 MB.", gone: false });
    expect(unshownReason("/a/blob.json", err("BINARY"))).toEqual({ says: "blob.json is not text, so the pane cannot show it.", gone: false });
    expect(unshownReason("/a/latin.ts", err("NOT_UTF8"))).toEqual({ says: "latin.ts is not UTF-8 text, so the pane cannot show it.", gone: false });
    expect(unshownReason("/a/gone.md", err("INTERNAL", "ENOENT: no such file or directory, stat '/a/gone.md'"))).toEqual({ says: "gone.md is no longer on disk.", gone: true });
  });
});

describe("a video in the documents pane", () => {
  it("plays in Realm's player — a file from outside the space included — and is never read as text", async () => {
    // THE MUTANT: leave video `unsupported`. The tab opened on "render.mp4 is not text", and the only
    // way to watch it was the OS.
    const stat = vi.fn(async (paths: readonly string[]) => paths.map((path) => ({ path, mime: "video/mp4", kind: "video" as const, size: 10 })));
    vi.stubGlobal("realm", { media: { stat, poster: vi.fn(async () => null), reveal: vi.fn(), open: vi.fn() } });
    const { api, ui } = renderPane({}, ["/tmp/render.mp4"], "/tmp/render.mp4");
    const video = await waitFor(() => {
      const v = ui.container.querySelector<HTMLVideoElement>(".video-player video");
      if (!v) throw new Error("no player yet");
      return v;
    });
    expect(video.getAttribute("src")).toBe("realm-media://f/%2Ftmp%2Frender.mp4");
    expect(api.calls.some((c) => c.startsWith("readDocument"))).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("Show in Finder", () => {
  const ROOT = "/Users/u/Realm/spaces/notes";
  const withRoot = (store: ReturnType<typeof createAppStore>) => act(() => store.setState({
    environments: { [ENV]: { id: ENV, spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never },
  }));
  const reveal = vi.fn(async () => true);
  beforeEach(() => { reveal.mockClear(); vi.stubGlobal("realm", { files: { reveal } }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("reveals the open document by its absolute path, from the document's head", async () => {
    // THE MUTANT: hand main the tab's path, which is relative to the space's folder. Main resolves a
    // relative path against nothing and refuses it, so the button did nothing.
    const { store } = renderPane({ "lectures/week 1.md": "# Week 1" }, ["lectures/week 1.md"], "lectures/week 1.md");
    withRoot(store);
    const button = await screen.findByRole("button", { name: "Show week 1.md in Finder" });
    expect(button).toHaveAttribute("title", "Show in Finder");
    fireEvent.click(button);
    expect(reveal).toHaveBeenCalledWith(`${ROOT}/lectures/week 1.md`);
  });

  it("reveals a file from outside the space at its own path", async () => {
    const { store } = renderPane({ "/Users/u/Desktop/brief.md": "# Brief" }, ["/Users/u/Desktop/brief.md"], "/Users/u/Desktop/brief.md");
    withRoot(store);
    fireEvent.click(await screen.findByRole("button", { name: "Show brief.md in Finder" }));
    expect(reveal).toHaveBeenCalledWith("/Users/u/Desktop/brief.md");
  });

  it("reveals the space's folder when no document is open", async () => {
    const { store } = renderPane({});
    withRoot(store);
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Show in Finder" }));
    expect(reveal).toHaveBeenCalledWith(ROOT);
  });

  it("names the platform's file manager off a Mac", async () => {
    vi.stubGlobal("realm", { files: { reveal }, capabilities: platformCapabilities("win32") });
    const { store } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    withRoot(store);
    expect(await screen.findByRole("button", { name: "Show a.md in File Explorer" })).toHaveAttribute("title", "Show in File Explorer");
  });

  it("is not offered without the bridge, where it could only fail", async () => {
    vi.stubGlobal("realm", {});
    const { store } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    withRoot(store);
    await screen.findByRole("tab", { name: /^a\b/ });
    expect(screen.queryByRole("button", { name: /in Finder$/ })).toBeNull();
  });

  it("is a row of the pane's menu for any open file, at the same path", async () => {
    const { store } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    withRoot(store);
    await screen.findByRole("button", { name: "Show a.md in Finder" });
    const { result } = renderHook(() => useDocumentsMenuItems(paneItem));
    expect(result.current.map((r) => ("label" in r ? r.label : null))).toEqual(["Reveal in Finder"]);
    act(() => { (result.current[0] as { onSelect: () => void }).onSelect(); });
    expect(reveal).toHaveBeenCalledWith(`${ROOT}/a.md`);
  });

  /* THE mutant: drop the row from the head's ⋯. A picture, a PDF and a Markdown file all take it, and
     only the picture's info counts pixels. */
  it("offers Get info in the head's ⋯ for a picture, a PDF and a Markdown file", async () => {
    const stat = vi.fn(async (path: string) => ({ path, size: 2048, mtimeMs: 1, birthtimeMs: 1 }));
    vi.stubGlobal("realm", { files: { reveal, stat } });
    for (const name of ["shot.png", "brief.pdf", "plan.md"]) {
      const { store } = renderPane({ [name]: "" }, [name], name);
      withRoot(store);
      await screen.findByRole("button", { name: `Show ${name} in Finder` });
      fireEvent.click(document.querySelector<HTMLButtonElement>(".documents-more")!);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Get info" }));
      const info = await screen.findByRole("dialog", { name: `Info for ${name}` });
      await waitFor(() => expect(info.querySelector(".file-info-row")).not.toBeNull());
      expect(stat).toHaveBeenCalledWith(`${ROOT}/${name}`);
      cleanup();
    }
  });

  /* THE mutants: the row missing beside Reveal, offered without the bridge, or handed another path. */
  it("offers Download as PDF beside Reveal for a text file, at the same path", async () => {
    const savePdf = vi.fn(async () => null);
    vi.stubGlobal("realm", { files: { reveal, savePdf } });
    const { store } = renderPane({ "a.md": "# A" }, ["a.md"], "a.md");
    withRoot(store);
    await screen.findByRole("button", { name: "Show a.md in Finder" });
    const { result } = renderHook(() => useDocumentsMenuItems(paneItem));
    expect(result.current.map((r) => ("label" in r ? r.label : null))).toEqual(["Reveal in Finder", "Download as PDF…"]);
    act(() => { (result.current[1] as { onSelect: () => void }).onSelect(); });
    expect(savePdf).toHaveBeenCalledWith(`${ROOT}/a.md`);
  });
});
