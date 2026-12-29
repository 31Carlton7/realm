import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { texFacts, type LatexPaperFiles, type LatexPaperFilesParams } from "@realm/contracts";

vi.mock("../../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));
const listed = vi.fn();

import { setLatexClient, type LatexClient } from "./engine";
import { FilesColumn } from "./FilesColumn";
import { resetFilesColumn, setFilesDocked } from "./files-open";
import { NewLatexDialog } from "./NewLatexDialog";
import { StoreContext, createAppStore } from "../../../state/store";
import { fakeApi } from "../../../state/store.test-fakes";

const MAIN = "\\documentclass{article}\n\\begin{document}\n\\section{The model}\n\\input{sections/model}\n\\section{Fitting the constant}\n";
const MODEL = "One.\n\\begin{figure}\\label{fig:the-setup}\\end{figure}\n";
const PAPER: LatexPaperFiles = {
  project: "/real/coffee", main: "main.tex", more: false,
  files: [{ path: "main.tex", kind: "tex" }, { path: "sections/model.tex", kind: "tex" }, { path: "refs.bib", kind: "bib" }],
  outline: {
    "main.tex": texFacts(MAIN).items.map((i) => (i.kind === "include" ? { ...i, file: "sections/model.tex" } : i)),
    "sections/model.tex": texFacts(MODEL).items,
  },
  cites: {},
};

function fakeLatex(o: { newDocument?: LatexClient["newDocument"] } = {}) {
  const paperFiles = vi.fn(async (_p: LatexPaperFilesParams) => PAPER);
  const client: LatexClient = {
    status: async () => ({ state: "ready", version: "0.17.0", totalBytes: 1, receivedBytes: 0, error: null, confined: true }),
    install: async () => { throw new Error("no"); },
    cancelInstall: async () => { throw new Error("no"); },
    compile: async () => { throw new Error("no"); },
    mainFile: async () => null,
    syncToPdf: async () => null,
    syncToSource: async () => null,
    paperFiles,
    newDocument: o.newDocument,
    onChanged: () => () => {},
    onCompiled: () => () => {},
    onReconnected: () => () => {},
  };
  setLatexClient(client);
  return { paperFiles };
}

beforeEach(() => { localStorage.clear(); resetFilesColumn(); listed.mockReset(); });
afterEach(() => { cleanup(); setLatexClient(null); });

type Props = Parameters<typeof FilesColumn>[0];
const props = (o: Partial<Props> = {}): Props => ({
  spaceId: "s1", project: "/real/coffee", main: "main.tex", folder: "/Users/u/space/coffee", file: "/Users/u/space/coffee/sections/model.tex",
  text: MODEL, version: "v1", touched: 0, caretAt: () => 1, onOpen: vi.fn(), onNew: vi.fn(), ...o,
});

describe("the files and outline column", () => {
  it("lists the paper's files and outline, marks the open file and the caret's heading (mockup 5a)", async () => {
    fakeLatex();
    render(<FilesColumn {...props()} />);
    await screen.findByRole("button", { name: /model\.tex/ });
    expect(screen.getByRole("button", { name: /main\.tex/ }).textContent).toContain("Main");
    expect(screen.getByRole("button", { name: /model\.tex/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "sections" }).getAttribute("aria-expanded")).toBe("true");
    const outline = screen.getAllByRole("button").filter((b) => b.classList.contains("latex-files-sec")).map((b) => b.textContent);
    expect(outline).toEqual(["1The model", "Figure 1: the setup", "2Fitting the constant"]);
    expect(screen.getByRole("button", { name: /The model/ }).getAttribute("aria-current")).toBe("location");
  });

  it("asks the server again on a save or another file's change, never for typing", async () => {
    const { paperFiles } = fakeLatex();
    const { rerender } = render(<FilesColumn {...props()} />);
    await screen.findByRole("button", { name: /model\.tex/ });
    expect(paperFiles).toHaveBeenCalledTimes(1);
    rerender(<FilesColumn {...props({ text: `${MODEL}\\section{Typed}` })} />);
    expect(await screen.findByRole("button", { name: /Typed/ })).toBeTruthy();
    expect(paperFiles).toHaveBeenCalledTimes(1);
    rerender(<FilesColumn {...props({ text: `${MODEL}\\section{Typed}`, version: "v2" })} />);
    rerender(<FilesColumn {...props({ text: `${MODEL}\\section{Typed}`, version: "v2", touched: 1 })} />);
    await act(async () => {});
    expect(paperFiles).toHaveBeenCalledTimes(3);
  });

  it("opened again, draws the paper's last list at once while it asks again, and never another paper's", async () => {
    const { paperFiles } = fakeLatex();
    const first = render(<FilesColumn {...props({ spaceId: "again" })} />);
    await screen.findByRole("button", { name: /main\.tex/ });
    first.unmount();
    paperFiles.mockImplementation(() => new Promise(() => {}));
    const files = () => screen.getAllByRole("button").filter((b) => !b.classList.contains("latex-files-sec") && !b.classList.contains("latex-files-add")).map((b) => b.textContent);
    const again = render(<FilesColumn {...props({ spaceId: "again" })} />);
    expect(files()).toEqual(["main.texMain", "sections", "model.tex", "refs.bib"]);
    expect(screen.getByRole("button", { name: /Fitting the constant/ })).toBeTruthy();
    expect(paperFiles).toHaveBeenCalledTimes(2);
    again.rerender(<FilesColumn {...props({ spaceId: "again", main: "other.tex" })} />);
    expect(files()).toEqual(["model.tex"]);
    expect(screen.queryByRole("button", { name: /Fitting the constant/ })).toBeNull();
  });

  it("opens a file where its caret was, and a heading at its line", async () => {
    fakeLatex();
    const onOpen = vi.fn();
    render(<FilesColumn {...props({ onOpen, caretAt: () => 7 })} />);
    fireEvent.click(await screen.findByRole("button", { name: /model\.tex/ }));
    expect(onOpen).toHaveBeenLastCalledWith("/Users/u/space/coffee/sections/model.tex", 7);
    fireEvent.click(screen.getByRole("button", { name: /main\.tex/ }));
    expect(onOpen).toHaveBeenLastCalledWith("/Users/u/space/coffee/main.tex", 1);
    fireEvent.click(screen.getByRole("button", { name: /Fitting the constant/ }));
    expect(onOpen).toHaveBeenLastCalledWith("/Users/u/space/coffee/main.tex", 5);
  });

  it("folds a folder, and walks the rows with the arrow keys", async () => {
    fakeLatex();
    render(<FilesColumn {...props()} />);
    const folder = await screen.findByRole("button", { name: "sections" });
    fireEvent.click(folder);
    expect(screen.queryByRole("button", { name: /model\.tex/ })).toBeNull();
    folder.focus();
    fireEvent.keyDown(folder, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("refs.bib");
  });

  it("floats in a narrow pane and goes once a row is picked", async () => {
    fakeLatex();
    const { useFilesColumn, toggleFilesColumn } = await import("./files-open");
    function Host() {
      const { open } = useFilesColumn();
      return open ? <FilesColumn {...props()} /> : null;
    }
    render(<Host />);
    await screen.findByRole("navigation", { name: "Files and outline" });
    act(() => setFilesDocked(false));
    expect(screen.queryByRole("navigation")).toBeNull();
    act(() => toggleFilesColumn());
    expect(screen.getByRole("navigation").getAttribute("data-floating")).not.toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /main\.tex/ }));
    expect(screen.queryByRole("navigation")).toBeNull();
    // Wide again, the kept choice holds: open.
    act(() => setFilesDocked(true));
    expect(screen.getByRole("navigation")).toBeTruthy();
  });
});

describe("New LaTeX document", () => {
  function renderDialog(onClose = vi.fn()) {
    const store = createAppStore(fakeApi({}));
    store.setState({ spaces: [{ id: "s1", name: "Diff Eq" } as never], listDocumentEntries: (id: string, dir: string) => listed(id, dir) });
    render(<StoreContext.Provider value={store}><NewLatexDialog spaceId="s1" documentsId="d1" onClose={onClose} /></StoreContext.Provider>);
    return onClose;
  }

  it("names the new folder past the ones there, following the template until a name is typed (mockup 5b)", async () => {
    fakeLatex();
    listed.mockResolvedValue([{ name: "problem-set-1" }, { name: "problem-set-2" }, { name: "Problem-set-3" }]);
    renderDialog();
    expect(screen.getByText("Makes a folder with main.tex in Diff Eq.")).toBeTruthy();
    const field = screen.getByLabelText("Name") as HTMLInputElement;
    expect(field.value).toBe("untitled");
    fireEvent.click(screen.getByRole("radio", { name: /Homework/ }));
    await act(async () => {});
    expect(field.value).toBe("problem-set-4");
    fireEvent.change(field, { target: { value: "week-9" } });
    fireEvent.click(screen.getByRole("radio", { name: /Paper/ }));
    expect(field.value).toBe("week-9");
  });

  it("moves the choice with the arrow keys, three to a row", () => {
    fakeLatex();
    listed.mockResolvedValue([]);
    renderDialog();
    const blank = screen.getByRole("radio", { name: /Blank/ });
    fireEvent.keyDown(blank, { key: "ArrowDown" });
    expect(screen.getByRole("radio", { name: /Lab report/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(blank, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: /Letter/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("makes the document with the choice and the name, then closes; says why when it could not", async () => {
    const newDocument = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue({ path: "paper/main.tex" });
    fakeLatex({ newDocument });
    listed.mockResolvedValue([]);
    const onClose = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: /Paper/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect((await screen.findByRole("alert")).textContent).toContain("disk full");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByLabelText("Name"));
    await act(async () => {});
    expect(newDocument).toHaveBeenLastCalledWith({ documentsId: "d1", template: "paper", name: "paper" });
    expect(onClose).toHaveBeenCalled();
  });
});
