import { describe, expect, it } from "vitest";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { sessionEvent } from "@realm/contracts";
import { lineChange, summarize, summaryWords } from "./agent-change";
import { agentHunks, agentSummary, claimReload, undoAgentEdits, watchAgentEdits, firstAgentLine } from "./agent-marks";
import { writesFile } from "./agent-writes";

const BEFORE = "\\begin{equation}\n  t = 1\n\\end{equation}\n\n\\begin{table}\n";
const ADDED = "The gap halves every ln 2 / k.\n";
const AFTER = BEFORE.replace("\\end{equation}\n", `\\end{equation}\n${ADDED}`);

function editor(doc: string): EditorView {
  const view = new EditorView({ state: EditorState.create({ doc }) });
  watchAgentEdits(view);
  return view;
}
/** The code editor's reload from disk: the whole file replaced, off the undo stack. */
function reload(view: EditorView, text: string): void {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, annotations: Transaction.addToHistory.of(false) });
}
function type(view: EditorView, at: number, text: string): void {
  view.dispatch({ changes: { from: at, insert: text }, userEvent: "input.type" });
}
const marked = (view: EditorView) => [...view.dom.querySelectorAll(".cm-latex-added-line")].map((l) => l.textContent);

describe("lineChange", () => {
  it("finds an added line as whole lines", () => {
    expect(lineChange(BEFORE, AFTER)).toEqual({ at: BEFORE.indexOf("\n\\begin{table}"), was: "", wrote: ADDED });
  });
  it("finds a removed line and a changed one", () => {
    expect(lineChange(AFTER, BEFORE)).toEqual({ at: BEFORE.indexOf("\n\\begin{table}"), was: ADDED, wrote: "" });
    expect(lineChange("a\nb\nc\n", "a\nB\nc\n")).toEqual({ at: 2, was: "b\n", wrote: "B\n" });
    expect(lineChange("same", "same")).toBeNull();
  });
  it("costs one scan on a 512 KB single line", () => {
    const line = "x".repeat(512 * 1024);
    const changed = `${line.slice(0, 200_000)}y${line.slice(200_001)}`;
    const t = performance.now();
    const c = lineChange(line, changed)!;
    expect(performance.now() - t).toBeLessThan(100);
    expect(c.at).toBe(0);
    expect(c.wrote).toBe(changed);
  });
  it("words the pill", () => {
    expect(summaryWords(summarize([{ was: "", wrote: ADDED }])!)).toBe("1 line added by the agent");
    expect(summaryWords(summarize([{ was: "b\n", wrote: "B\nC\n" }])!)).toBe("2 lines changed by the agent");
    expect(summaryWords(summarize([{ was: "a\nb\n", wrote: "" }])!)).toBe("2 lines removed by the agent");
  });
});

describe("agent marks", () => {
  it("marks the agent's line, keeps it on its line while the person types round it, and Undo puts back only the agent's part", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    claimReload(view, true);
    expect(agentSummary(view)).toEqual({ lines: 1, kind: "added" });
    expect(marked(view)).toEqual([ADDED.trimEnd()]);
    type(view, 0, "% note\n");
    type(view, view.state.doc.length, "more\n");
    expect(marked(view)).toEqual([ADDED.trimEnd()]);
    expect(firstAgentLine(view)).toBe(5);
    expect(undoAgentEdits(view)).toBe("undone");
    expect(view.state.doc.toString()).toBe(`% note\n${BEFORE}more\n`);
    expect(marked(view)).toEqual([]);
    view.destroy();
  });

  it("keeps a line typed just above the agent's out of it, so Undo leaves it", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    claimReload(view, true);
    type(view, AFTER.indexOf(ADDED), "% above\n");
    expect(marked(view)).toEqual([ADDED.trimEnd()]);
    expect(undoAgentEdits(view)).toBe("undone");
    expect(view.state.doc.toString()).toBe(BEFORE.replace("\\end{equation}\n", "\\end{equation}\n% above\n"));
  });

  it("refuses Undo once the person has typed inside the agent's lines, and changes nothing", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    claimReload(view, true);
    const inside = AFTER.indexOf("halves");
    type(view, inside, "quickly ");
    const now = view.state.doc.toString();
    expect(undoAgentEdits(view)).toBe("typed-over");
    expect(view.state.doc.toString()).toBe(now);
  });

  it("marks nothing for a reload that was not the agent's, and takes earlier marks away", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    claimReload(view, true);
    reload(view, `${AFTER}% from git\n`);
    claimReload(view, false);
    expect(agentHunks(view)).toEqual([]);
    expect(marked(view)).toEqual([]);
  });

  it("keeps the marks when the new version is the editor's own save, however long after the agent's write", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    expect(claimReload(view, true)).toBe(true);
    type(view, 0, "% note\n");
    expect(claimReload(view, false)).toBe(false);
    expect(marked(view)).toEqual([ADDED.trimEnd()]);
    expect(agentSummary(view)).toEqual({ lines: 1, kind: "added" });
  });

  it("folds edits in a row into one Undo back to the text before the first", () => {
    const view = editor(BEFORE);
    reload(view, AFTER);
    claimReload(view, true);
    reload(view, AFTER.replace("The gap halves", "The gap T - T_a halves"));
    claimReload(view, true);
    reload(view, view.state.doc.toString().replace("\\begin{table}\n", "\\begin{table}\n\\centering\n"));
    claimReload(view, true);
    expect(agentSummary(view)).toEqual({ lines: 2, kind: "added" });
    expect(marked(view)).toEqual(["The gap T - T_a halves every ln 2 / k.", "\\centering"]);
    expect(undoAgentEdits(view)).toBe("undone");
    expect(view.state.doc.toString()).toBe(BEFORE);
  });
});

describe("writesFile", () => {
  const call = (name: string, input: Record<string, unknown>, extra: { kind?: string; paths?: string[] } = {}) =>
    sessionEvent("tool_call", { toolUseId: "t", name, input, parentToolUseId: null, ...extra });
  it("takes an edit tool that names the file by its whole path, and nothing else", () => {
    expect(writesFile(call("Edit", { file_path: "/p/fit.tex" }), "/p/fit.tex")).toBe(true);
    expect(writesFile(call("Write", { file_path: "/p/fit.tex" }), "/p/fit.tex")).toBe(true);
    expect(writesFile(call("edit the file", {}, { kind: "edit", paths: ["/p/fit.tex"] }), "/p/fit.tex")).toBe(true);
    expect(writesFile(call("Read", { file_path: "/p/fit.tex" }), "/p/fit.tex")).toBe(false);
    expect(writesFile(call("Edit", { file_path: "/p/other.tex" }), "/p/fit.tex")).toBe(false);
    expect(writesFile(call("Bash", { command: "git checkout fit.tex" }), "/p/fit.tex")).toBe(false);
  });
  it("reads a relative path under the session's folder, and takes none when the folder is not known", () => {
    expect(writesFile(call("Edit", { file_path: "sections/fit.tex" }), "/p/sections/fit.tex", "/p")).toBe(true);
    expect(writesFile(call("Edit", { file_path: "./sections/../sections/fit.tex" }), "/p/sections/fit.tex", "/p/")).toBe(true);
    expect(writesFile(call("Edit", { file_path: "fit.tex" }), "/p/sections/fit.tex", "/p")).toBe(false);
    expect(writesFile(call("Edit", { file_path: "sections/fit.tex" }), "/p/sections/fit.tex")).toBe(false);
    expect(writesFile(call("Edit", { file_path: "fit.tex" }), "/fit.tex")).toBe(false);
    expect(writesFile(call("edit", {}, { kind: "edit", paths: ["sections/fit.tex"] }), "/p/sections/fit.tex", "/p")).toBe(true);
  });
  it("takes a Codex apply_patch that changes or moves onto the file, by the paths its changes name", () => {
    const patch = (changes: unknown[]) => call("apply_patch", { changes });
    expect(writesFile(patch([{ path: "/p/fit.tex", kind: { type: "update", move_path: null }, diff: "" }]), "/p/fit.tex")).toBe(true);
    expect(writesFile(patch([{ path: "/p/a.tex", kind: { type: "update" }, diff: "" }, { path: "/p/fit.tex", kind: { type: "add" }, diff: "" }]), "/p/fit.tex")).toBe(true);
    expect(writesFile(patch([{ path: "/p/old.tex", kind: { type: "update", move_path: "/p/fit.tex" }, diff: "" }]), "/p/fit.tex")).toBe(true);
    expect(writesFile(patch([{ path: "/p/other.tex", kind: { type: "update" }, diff: "" }]), "/p/fit.tex")).toBe(false);
    expect(writesFile(call("apply_patch", {}), "/p/fit.tex")).toBe(false);
    expect(writesFile(call("exec_command", { command: "sed -i '' s/a/b/ /p/fit.tex", cwd: "/p" }), "/p/fit.tex")).toBe(false);
  });
});
