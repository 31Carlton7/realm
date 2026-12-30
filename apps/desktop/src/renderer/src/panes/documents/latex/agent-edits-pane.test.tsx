import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { sessionEvent } from "@realm/contracts";
import { useAgentEdits } from "./AgentEdits";

/* The rpc singleton, so the test can fire an agent's tool call as the server broadcasts it. */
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
const fire = (event: string, p: unknown) => { act(() => { for (const cb of [...(listeners.get(event) ?? [])]) cb(p); }); };

const FILE = "/p/paper/main.tex";
const BEFORE = "\\begin{equation}\n  t = 1\n\\end{equation}\n\n\\begin{table}\n";
const ADDED = "The gap halves every ln 2 / k.\n";
const AFTER = BEFORE.replace("\\end{equation}\n", `\\end{equation}\n${ADDED}`);

let view: EditorView | null = null;
afterEach(() => { view?.destroy(); view = null; listeners.clear(); });

function Pane({ version, pdfSeq, ringLine }: { version: string; pdfSeq: number; ringLine: (line: number | null) => void }) {
  const side = useRef<HTMLDivElement>(null);
  const { pill } = useAgentEdits({ side, file: FILE, version, pdfSeq, ringLine });
  return (
    <>
      <div ref={side} data-testid="side" />
      {pill}
    </>
  );
}

function setUp() {
  const ringLine = vi.fn();
  const r = render(<Pane version="1" pdfSeq={1} ringLine={ringLine} />);
  view = new EditorView({ state: EditorState.create({ doc: BEFORE }) });
  screen.getByTestId("side").append(view.dom);
  return { ringLine, at: (version: string, pdfSeq: number) => r.rerender(<Pane version={version} pdfSeq={pdfSeq} ringLine={ringLine} />) };
}
const editCall = (file_path: string) => ({ seq: 1, sessionId: "s1", event: sessionEvent("tool_call", { toolUseId: "t", name: "Edit", input: { file_path }, parentToolUseId: null }) });
/** The code editor's reload from disk: the whole file replaced, off the undo stack. */
const reload = (text: string) => act(() => { view!.dispatch({ changes: { from: 0, to: view!.state.doc.length, insert: text }, annotations: Transaction.addToHistory.of(false) }); });
/** Once the marks module has loaded and found the editor in the side, as the pane's first render does. */
const watching = async () => {
  await import("./agent-marks");
  await new Promise((done) => setTimeout(done, 50));
};

describe("the agent's edit in the pane", () => {
  /* THE mutants: the ring sent before a newer PDF is in, or sent again on the editor's own save. */
  it("rings the agent's first line once a newer PDF is in, keeps it through the editor's own save, and takes it away on Undo", async () => {
    const { ringLine, at } = setUp();
    await watching();
    fire("session.event", editCall(FILE));
    reload(AFTER);
    // A PDF that lands with the new version was made before it.
    at("2", 2);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 line added by the agent"));
    expect(ringLine).not.toHaveBeenCalled();
    at("2", 3);
    expect(ringLine).toHaveBeenCalledWith(4);
    ringLine.mockClear();
    act(() => { view!.dispatch({ changes: { from: 0, insert: "% note\n" }, userEvent: "input.type" }); });
    at("3", 3);
    at("3", 4);
    expect(ringLine).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("1 line added by the agent");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(ringLine).toHaveBeenCalledWith(null);
    expect(view!.state.doc.toString()).toBe(`% note\n${BEFORE}`);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("marks nothing when no agent named the file", async () => {
    const { ringLine, at } = setUp();
    await watching();
    fire("session.event", editCall("/p/paper/other.tex"));
    reload(AFTER);
    at("2", 1);
    at("2", 2);
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole("status")).toBeNull();
    expect(ringLine).not.toHaveBeenCalledWith(expect.any(Number));
  });
});
