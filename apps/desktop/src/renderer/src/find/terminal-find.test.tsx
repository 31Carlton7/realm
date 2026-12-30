import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { useKeybindings } from "../keys/use-keybindings";
import { createAppStore } from "../state/store";
import { fakeApi, item } from "../state/store.test-fakes";
import { TerminalPane } from "../panes/TerminalPane";
import { TerminalHub, setTerminalHubForTests, type HubTransport, type SearchLike, type TerminalLike } from "../panes/terminal-hub";

type Results = { resultIndex: number; resultCount: number };

/** xterm's search addon as the bar drives it: what it was asked to find, and a way to answer with a count. */
function fakeSearch() {
  let listener: ((r: Results) => void) | null = null;
  const search = {
    findNext: vi.fn(() => true),
    findPrevious: vi.fn(() => true),
    clearDecorations: vi.fn(),
    onDidChangeResults: (fn: (r: Results) => void) => { listener = fn; return { dispose: () => { listener = null; } }; },
  } satisfies SearchLike;
  return { search, answer: (r: Results) => act(() => listener?.(r)) };
}

/** A hub whose terminal opens xterm's focusable helper the way xterm does, inside an `.xterm` root. */
function fakeHub(search: SearchLike) {
  const transport: HubTransport = {
    on: () => () => {},
    call: async (method) => (method === "terminals.read"
      ? { runId: "r1", seq: 0, live: "", truncated: false, running: true, history: null }
      : { ok: true }),
  };
  let helper: HTMLTextAreaElement | null = null;
  const term: TerminalLike = {
    cols: 80, rows: 24, write: () => {}, dispose: () => {},
    open: (parent) => {
      const root = document.createElement("div");
      root.className = "xterm";
      helper = document.createElement("textarea");
      root.appendChild(helper);
      parent.appendChild(root);
    },
    focus: () => helper?.focus(),
    onData: () => ({ dispose() {} }), onResize: () => ({ dispose() {} }),
  };
  return { hub: new TerminalHub(transport, () => ({ term, fit: { fit() {} }, search })), helper: () => helper! };
}

async function mount() {
  const { search, answer } = fakeSearch();
  const { hub, helper } = fakeHub(search);
  setTerminalHubForTests(hub);
  const terminal = item("i1", "s1", { kind: "terminal" as const, refId: "t1", title: "zsh" });
  const store = createAppStore(fakeApi({ items: { s1: [terminal] } }));
  await store.getState().boot();
  act(() => store.setState({ layout: { type: "leaf", id: "L1", itemId: "i1" }, focusedLeafId: "L1" }));
  renderHook(() => useKeybindings(store));
  render(<TerminalPane item={terminal} visible />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  helper().focus();
  return { search, answer, helper, hub };
}

const meta = (key: string, shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key, metaKey: true, shiftKey });

describe("⌘F in a terminal", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
  afterEach(() => { setTerminalHubForTests(null); vi.unstubAllGlobals(); });

  it("opens the find bar over the terminal, with the keyboard in it", async () => {
    // THE BUG: a terminal pane registered no finder, so ⌘F there was not even consumed.
    await mount();
    expect(meta("f")).toBe(false);
    const field = screen.getByRole("searchbox", { name: "Find in terminal" });
    expect(document.activeElement).toBe(field);
  });

  it("finds what is typed, says where it is among the matches, and steps on ⌘G, ⇧⌘G, ↩ and ⇧↩", async () => {
    const { search, answer } = await mount();
    meta("f");
    const field = screen.getByRole("searchbox", { name: "Find in terminal" });
    fireEvent.change(field, { target: { value: "needle" } });
    expect(search.findNext).toHaveBeenLastCalledWith("needle", expect.objectContaining({ incremental: true, decorations: expect.any(Object) }));

    answer({ resultIndex: 0, resultCount: 3 });
    expect(screen.getByText("1 of 3")).toBeInTheDocument();

    search.findNext.mockClear();
    meta("g");
    expect(search.findNext).toHaveBeenCalledWith("needle", expect.not.objectContaining({ incremental: true }));
    meta("g", true);
    expect(search.findPrevious).toHaveBeenCalledTimes(1);
    expect(search.findPrevious).toHaveBeenLastCalledWith("needle", expect.objectContaining({ decorations: expect.any(Object) }));
    fireEvent.keyDown(field, { key: "Enter" });
    expect(search.findNext).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(search.findPrevious).toHaveBeenCalledTimes(2);

    answer({ resultIndex: 2, resultCount: 3 });
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    answer({ resultIndex: -1, resultCount: 0 });
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });

  it("closes on Esc, takes its highlights with it and hands the keyboard back to the shell", async () => {
    const { search, helper } = await mount();
    meta("f");
    const field = screen.getByRole("searchbox", { name: "Find in terminal" });
    fireEvent.change(field, { target: { value: "needle" } });
    search.clearDecorations.mockClear();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    expect(search.clearDecorations).toHaveBeenCalled();
    expect(document.activeElement).toBe(helper());
  });

  it("marks the matches again in the new colours when the theme changes", async () => {
    const { search, hub } = await mount();
    meta("f");
    fireEvent.change(screen.getByRole("searchbox", { name: "Find in terminal" }), { target: { value: "needle" } });
    search.findNext.mockClear();
    search.clearDecorations.mockClear();
    act(() => hub.refreshColors());
    expect(search.clearDecorations).toHaveBeenCalledTimes(1);
    expect(search.findNext).toHaveBeenCalledWith("needle", expect.objectContaining({ incremental: true, decorations: expect.any(Object) }));
  });

  it("clears its highlights when the field is emptied, and steps on nothing", async () => {
    const { search } = await mount();
    meta("f");
    const field = screen.getByRole("searchbox", { name: "Find in terminal" });
    fireEvent.change(field, { target: { value: "needle" } });
    search.findNext.mockClear();
    search.clearDecorations.mockClear();
    fireEvent.change(field, { target: { value: "" } });
    expect(search.clearDecorations).toHaveBeenCalled();
    meta("g");
    expect(search.findNext).not.toHaveBeenCalled();
  });
});
