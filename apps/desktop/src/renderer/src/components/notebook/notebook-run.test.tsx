import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NotebookOutput, NotebookSetup } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { withCellState, withClear, withOutput, type CellRun } from "../../state/notebooks-slice";
import { NotebookView } from "./NotebookView";

const PATH = "/work/nb/analysis.ipynb";
const notebook = JSON.stringify({
  nbformat: 4, nbformat_minor: 5,
  metadata: { kernelspec: { display_name: "Python 3 (ipykernel)", language: "python" } },
  cells: [
    { cell_type: "markdown", id: "intro", source: "# Title", metadata: {} },
    { cell_type: "code", id: "a", source: "print('hi')", execution_count: 4, metadata: {}, outputs: [{ output_type: "stream", name: "stdout", text: "saved\n" }] },
    { cell_type: "code", id: "b", source: "1/0", execution_count: null, metadata: {}, outputs: [] },
  ],
});
const NO_JUPYTER: NotebookSetup = { server: null, kernel: null, canInstallUv: true, installing: false, installError: null };

function setUp(over: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi(over);
  const store = createAppStore(api);
  store.setState({ activeSpaceId: "s1" });
  const view = render(<StoreContext.Provider value={store}><NotebookView text={notebook} path={PATH} /></StoreContext.Provider>);
  const cell = (id: string) => view.container.querySelector<HTMLElement>(`.nb-cell[data-cell="${id}"]`)!;
  const count = (id: string) => cell(id).querySelector(".nb-count")!.textContent;
  const send = (fn: (s: ReturnType<typeof store.getState>) => void) => act(() => fn(store.getState()));
  return { api, store, view, cell, count, send };
}

const stdout = (text: string): NotebookOutput => ({ output_type: "stream", name: "stdout", text });

describe("running a cell", () => {
  it("starts the notebook's kernel, then runs the cell's code in it", async () => {
    const { api, cell } = setUp();
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    const order = api.calls.filter((c) => c.startsWith("notebook") && c !== "notebookKernels");
    expect(order).toEqual([`notebookSetup:${PATH}`, `notebookKernelStart:s1:${PATH}`, "notebookRun:k1:a"]);
  });

  it("streams the kernel's outputs in place of the file's, and counts the run", async () => {
    const { api, cell, count, send } = setUp();
    expect(cell("a").querySelector(".nb-text")!.textContent).toBe("saved\n");
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    send((s) => s.applyNotebookCell({ kernelId: "k1", cellId: "a", state: "queued", count: null }));
    expect(count("a")).toBe("[*]");
    expect(cell("a").querySelector(".nb-text")).toBeNull();
    send((s) => s.applyNotebookOutput({ kernelId: "k1", cellId: "a", output: stdout("hi\n"), displayId: null, replace: false }));
    send((s) => s.applyNotebookOutput({ kernelId: "k1", cellId: "a", output: stdout("there\n"), displayId: null, replace: false }));
    expect(cell("a").querySelector(".nb-text")!.textContent).toBe("hi\nthere\n");
    send((s) => s.applyNotebookCell({ kernelId: "k1", cellId: "a", state: "done", count: 1 }));
    expect(count("a")).toBe("[1]");
  });

  it("draws an error as the status row, through the saved output's parse", async () => {
    const { api, cell, send } = setUp();
    fireEvent.click(cell("b").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:b"));
    send((s) => s.applyNotebookOutput({
      kernelId: "k1", cellId: "b", displayId: null, replace: false,
      output: { output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback: ["\x1b[31mZeroDivisionError\x1b[0m"] },
    }));
    expect(cell("b").querySelector(".nb-error-text")!.textContent).toBe("ZeroDivisionError: division by zero");
  });

  it("runs on ⇧↵ and moves to the next code cell", async () => {
    const { api, cell } = setUp();
    cell("a").focus();
    fireEvent.keyDown(cell("a"), { key: "Enter", shiftKey: true });
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    expect(document.activeElement).toBe(cell("b"));
    fireEvent.keyDown(cell("b"), { key: "Enter" });
    expect(api.calls).not.toContain("notebookRun:k1:b");
  });

  it("runs every code cell in order from Run all, and shows the kernel's state", async () => {
    const { api, send } = setUp();
    expect(document.querySelector(".nb-chip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run all" }));
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:b"));
    expect(api.calls.filter((c) => c.startsWith("notebookRun:"))).toEqual(["notebookRun:k1:a", "notebookRun:k1:b"]);
    send((s) => s.applyNotebookStatus({ kernelId: "k1", state: "busy" }));
    expect(document.querySelector(".nb-chip")!.textContent).toBe("Busy");
    fireEvent.click(screen.getByRole("button", { name: "Interrupt" }));
    await waitFor(() => expect(api.calls).toContain("notebookInterrupt:k1"));
    send((s) => s.applyNotebookStatus({ kernelId: "k1", state: "idle" }));
    expect(document.querySelector(".nb-chip")!.textContent).toBe("Idle");
    expect(screen.getByRole("button", { name: "Interrupt" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(api.calls).toContain("notebookRestart:k1"));
  });

  it("holds a cell run during a restart until the new kernel is up", async () => {
    const { api, cell } = setUp();
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    let restarted!: () => void;
    api.notebookRestart = async (kernelId) => { api.calls.push(`notebookRestart:${kernelId}`); await new Promise<void>((r) => { restarted = r; }); };
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    await waitFor(() => expect(document.querySelector(".nb-chip")!.textContent).toBe("Restarting"));
    fireEvent.click(cell("b").querySelector("button.nb-run")!);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls).not.toContain("notebookRun:k1:b");
    await act(async () => restarted());
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:b"));
    expect(document.querySelector(".nb-chip")!.textContent).toBe("Idle");
  });

  it("holds runs pressed while the kernel starts, and sends them in order once it is up", async () => {
    const { api, store } = setUp();
    let up!: () => void;
    const start = api.notebookKernelStart;
    api.notebookKernelStart = async (spaceId, path) => { await new Promise<void>((r) => { up = r; }); return start(spaceId, path); };
    const run = (id: string) => store.getState().runNotebookCells("s1", PATH, [{ id, code: id }]);
    const first = run("a");
    await waitFor(() => expect(store.getState().notebookRuns[PATH]!.starting).toBe(true));
    void run("b");
    void run("c");
    expect(api.calls.filter((c) => c.startsWith("notebookRun:"))).toEqual([]);
    up();
    await first;
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("notebookRun:"))).toEqual(["notebookRun:k1:a", "notebookRun:k1:b", "notebookRun:k1:c"]));
    expect(store.getState().notebookRuns[PATH]!.waiting).toEqual([]);
  });

  it("drops the held runs, and shows the error, when the kernel will not start", async () => {
    const { api, store } = setUp();
    let fail!: () => void;
    api.notebookKernelStart = () => new Promise((_, reject) => { fail = () => reject(new Error("no kernel")); });
    const run = (id: string) => store.getState().runNotebookCells("s1", PATH, [{ id, code: id }]);
    const first = run("a");
    await waitFor(() => expect(store.getState().notebookRuns[PATH]!.starting).toBe(true));
    void run("b");
    fail();
    await first;
    const state = store.getState().notebookRuns[PATH]!;
    expect(state).toMatchObject({ starting: false, error: "no kernel", waiting: [] });
    expect(api.calls.some((c) => c.startsWith("notebookRun:"))).toBe(false);
  });

  it("starts a new kernel once the last one has stopped", async () => {
    const { api, cell, send } = setUp();
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    send((s) => s.applyNotebookStatus({ kernelId: "k1", state: "dead" }));
    expect(document.querySelector(".nb-chip")!.textContent).toBe("Stopped");
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("notebookKernelStart"))).toHaveLength(2));
  });
});

describe("a Mac with no Jupyter", () => {
  it("asks before installing uv, and runs the waiting cell once it is in", async () => {
    const { api, cell } = setUp({ notebookSetup: NO_JUPYTER });
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await screen.findByText("Running cells needs Python with Jupyter");
    expect(api.calls.some((c) => c.startsWith("notebookInstallUv") || c.startsWith("notebookKernelStart"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Install uv" }));
    await waitFor(() => expect(api.calls).toContain("notebookRun:k1:a"));
    expect(api.calls).toContain(`notebookInstallUv:${PATH}`);
    expect(screen.queryByText("Running cells needs Python with Jupyter")).toBeNull();
  });

  it("goes away on Not now, having installed nothing", async () => {
    const { api, cell } = setUp({ notebookSetup: NO_JUPYTER });
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Running cells needs Python with Jupyter")).toBeNull();
    expect(api.calls.some((c) => c.startsWith("notebookInstallUv"))).toBe(false);
  });

  it("offers no install where uv cannot be installed", async () => {
    const { cell } = setUp({ notebookSetup: { ...NO_JUPYTER, canInstallUv: false } });
    fireEvent.click(cell("a").querySelector("button.nb-run")!);
    await screen.findByText("Install Jupyter or uv, then run the cell again.");
    expect(screen.queryByRole("button", { name: "Install uv" })).toBeNull();
  });
});

describe("without a store", () => {
  it("is the read-only page, with nothing to run", () => {
    const { container } = render(<NotebookView text={notebook} path={PATH} />);
    expect(container.querySelector(".nb-run, .nb-runbar")).toBeNull();
    expect(container.querySelector("[data-cell=\"a\"] .nb-count")!.textContent).toBe("[4]");
  });

  it("edits no code where it is not handed a way to write the file: the viewer's page, and an nbformat 3 notebook", () => {
    // THE MUTANT: the editor offered on every page, whose typing would go nowhere.
    const { container, rerender } = render(<NotebookView text={notebook} path={PATH} />);
    fireEvent.click(container.querySelector<HTMLElement>("[data-cell=\"a\"] .nb-source pre")!);
    expect(container.querySelector(".nb-source[data-editing], pre[data-editable]")).toBeNull();
    const v3 = JSON.stringify({ nbformat: 3, metadata: {}, worksheets: [{ cells: [{ cell_type: "code", input: "1", outputs: [] }] }] });
    rerender(<NotebookView text={v3} path={PATH} onChange={() => {}} />);
    expect(container.querySelector(".nb-source pre")).not.toBeNull();
    expect(container.querySelector("pre[data-editable]")).toBeNull();
  });
});

describe("forgetting a run the file has", () => {
  it("forgets the run it was asked about, and keeps a newer one", () => {
    // THE MUTANT: forgetting whatever run the cell has now, which drops a run started since the write.
    const { store } = setUp();
    const old: CellRun = { state: "done", count: 1, outputs: [], clearOnNext: false };
    const newer: CellRun = { state: "queued", count: null, outputs: [], clearOnNext: false };
    const run = { kernel: null, starting: false, setup: null, waiting: [], error: null, cells: { a: newer, b: old } };
    act(() => store.setState({ notebookRuns: { [PATH]: run } }));
    act(() => store.getState().forgetNotebookCellRun(PATH, "a", old));
    act(() => store.getState().forgetNotebookCellRun(PATH, "b", old));
    expect(store.getState().notebookRuns[PATH]!.cells).toEqual({ a: newer });
  });
});

describe("a run's outputs", () => {
  const out = (text: string, displayId: string | null = null) => ({ output: stdout(text), displayId });
  const cells = (outputs: Record<string, ReturnType<typeof out>[]>): Record<string, CellRun> =>
    Object.fromEntries(Object.entries(outputs).map(([id, o]) => [id, { state: "running", count: null, outputs: o, clearOnNext: false }]));

  it("replaces every output sharing the display's id, in any cell, and adds none", () => {
    const before = cells({ a: [out("1", "d"), out("x")], b: [out("2", "d")] });
    const after = withOutput(before, "a", out("3", "d"), true);
    expect(after.a!.outputs.map((o) => o.output.text)).toEqual(["3", "x"]);
    expect(after.b!.outputs.map((o) => o.output.text)).toEqual(["3"]);
    expect(withOutput(before, "a", out("4", "other"), true)).toEqual(before);
  });

  it("clears at once, or with wait only when the next output comes", () => {
    const before = cells({ a: [out("1")] });
    expect(withClear(before, "a", false).a!.outputs).toEqual([]);
    const waiting = withClear(before, "a", true);
    expect(waiting.a!.outputs).toHaveLength(1);
    expect(withOutput(waiting, "a", out("2"), false).a!.outputs.map((o) => o.output.text)).toEqual(["2"]);
  });

  it("starts a queued run empty, and keeps the count a later state leaves out", () => {
    const ran = withCellState(cells({ a: [out("1")] }), "a", "queued", null);
    expect(ran.a).toEqual({ state: "queued", count: null, outputs: [], clearOnNext: false });
    const counted = withCellState(withCellState(ran, "a", "running", 7), "a", "aborted", null);
    expect(counted.a!.count).toBe(7);
  });
});
