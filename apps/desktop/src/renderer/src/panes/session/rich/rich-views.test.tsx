import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DiffView } from "./DiffView";
import { CodeBlock, CommandView, MatchList, RequestView, TerminalView, TodoList, ToolChanges, UploadView, clampGroups } from "./ToolViews";
import { fileDiffsFor, parseUnifiedDiff } from "./diff";
import { PermissionCard } from "../PermissionCard";
import { ToolCard, ToolCwd } from "../ToolCard";
import type { ToolBlock } from "../tool-group";
import { loadRichLibs } from "./rich-libs";

// KaTeX and highlight.js load after boot in the app; these cases are about what they draw.
beforeAll(loadRichLibs);

const q = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const text = (sel: string) => q(sel).map((e) => e.textContent);

describe("DiffView", () => {
  const edit = fileDiffsFor("Edit", {
    file_path: "/src/app.ts",
    old_string: "const a = 1;\nconst timeout = 30;\nreturn a;",
    new_string: "const a = 1;\nconst timeout = 60;\nreturn a;",
  })!;

  it("names the file and states what the change cost", () => {
    render(<DiffView files={edit} />);
    expect(screen.getByTitle("/src/app.ts")).toHaveTextContent("/src/app.ts");
    expect(text(".fd-add")).toEqual(["+1"]);
    expect(text(".fd-del")).toEqual(["−1"]);
  });

  it("tints only the span that actually changed", () => {
    render(<DiffView files={edit} />);
    expect(text(".fd-mark")).toEqual(["3", "6"]);
  });

  it("leaves the gutters empty for a fragment edit, which has no file line numbers to give", () => {
    render(<DiffView files={edit} />);
    expect(text(".fd-no").every((t) => t === "")).toBe(true);
    expect(q(".fd-body")[0]).not.toHaveAttribute("data-numbered");
  });

  it("shows the file's own numbers when the source carried them", () => {
    render(<DiffView files={parseUnifiedDiff("--- a/x\n+++ b/x\n@@ -10,2 +10,2 @@\n-old\n+new\n ctx")} />);
    expect(q(".fd-body")[0]).toHaveAttribute("data-numbered");
    expect(text(".fd-no")).toEqual(["10", "", "", "10", "11", "11"]);
  });

  it("says how many unchanged lines it skipped instead of jumping silently", () => {
    const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
    render(<DiffView files={fileDiffsFor("Edit", { file_path: "/x", old_string: long, new_string: long.replace("line 20", "CHANGED") })!} />);
    expect(q(".fd-skip")[0]).toHaveTextContent("16 unchanged lines");
  });

  it("folds a file longer than the clamp and says how much is behind the fold", () => {
    const content = Array.from({ length: 400 }, (_, i) => `l${i}`).join("\n");
    render(<DiffView files={fileDiffsFor("Write", { file_path: "/big.ts", content })!} />);
    expect(q(".fd-line")).toHaveLength(300);
    const more = screen.getByRole("button", { name: "Show all 400 lines" });
    fireEvent.click(more);
    expect(q(".fd-line")).toHaveLength(400);
  });

  it("carries a binary file's note rather than drawing an empty diff", () => {
    render(<DiffView files={parseUnifiedDiff("diff --git a/l.png b/l.png\nBinary files a/l.png and b/l.png differ")} />);
    expect(q(".fd-note")[0]).toHaveTextContent("Binary file");
    expect(q(".fd-line")).toHaveLength(0);
  });
});

describe("TodoList", () => {
  const todos = [
    { content: "Parse the payload", status: "completed" as const, activeForm: null },
    { content: "Draw the card", status: "in_progress" as const, activeForm: "Drawing the card" },
    { content: "Test it", status: "pending" as const, activeForm: null },
  ];

  it("states the plan's real arithmetic and fills the bar to match", () => {
    render(<TodoList todos={todos} />);
    expect(q(".todo-count")[0]).toHaveTextContent("1 of 3");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(q(".todo-fill")[0]!.style.width).toBe(`${(1 / 3) * 100}%`);
  });

  it("shows the in-flight item in its own words", () => {
    render(<TodoList todos={todos} />);
    expect(q(".todo-active")[0]).toHaveTextContent("Drawing the card");
  });

  it("draws the next in-flight item as a new label, so its shimmer sweeps again", () => {
    // The shimmer rests after three sweeps; a label element React reused would stay at rest.
    const { rerender } = render(<TodoList todos={todos} />);
    const first = q(".todo-active")[0];
    rerender(<TodoList todos={todos.map((t, i) => ({ ...t, status: i < 2 ? "completed" as const : "in_progress" as const }))} />);
    expect(q(".todo-active")[0]).toHaveTextContent("Test it");
    expect(q(".todo-active")[0]).not.toBe(first);
  });

  it("falls back to the item's title when it carries no activeForm", () => {
    render(<TodoList todos={[{ content: "Just this", status: "in_progress", activeForm: null }]} />);
    expect(q(".todo-active")[0]).toHaveTextContent("Just this");
  });

  it("keeps finished items in the list rather than deleting them", () => {
    render(<TodoList todos={todos} />);
    expect(text(".todo-text")).toEqual(["Parse the payload", "Draw the card", "Test it"]);
    expect(q(".todo-list li").map((li) => li.dataset["status"])).toEqual(["completed", "in_progress", "pending"]);
  });
});

describe("CodeBlock", () => {
  it("colours a language it knows", () => {
    render(<CodeBlock text="const a = 1;" lang="typescript" />);
    expect(q(".code-body .hljs-keyword")[0]).toHaveTextContent("const");
  });

  it("leaves an unknown language uncoloured rather than guessing at it", () => {
    render(<CodeBlock text="const a = 1;" lang={null} />);
    expect(q(".code-body span")).toHaveLength(0);
    expect(q(".code-body")[0]).toHaveTextContent("const a = 1;");
  });

  it("escapes markup in the source instead of mounting it", () => {
    render(<CodeBlock text="<img src=x onerror=alert(1)>" lang={null} />);
    expect(q(".code-body img")).toHaveLength(0);
    expect(q(".code-body")[0]).toHaveTextContent("<img src=x onerror=alert(1)>");
  });

  it("runs the number rail from the file's own first line", () => {
    render(<CodeBlock text={"a\nb\nc"} lang={null} firstLine={40} />);
    expect(q(".code-gutter")[0]).toHaveTextContent("40 41 42");
  });

  it("has no rail at all when the listing carried no numbering", () => {
    render(<CodeBlock text={"a\nb"} lang={null} firstLine={null} />);
    expect(q(".code-gutter")).toHaveLength(0);
  });

  it("folds past the clamp and opens on demand", () => {
    render(<CodeBlock text={Array.from({ length: 12 }, (_, i) => `l${i}`).join("\n")} lang={null} clamp={5} />);
    expect(q(".code-body")[0]!.textContent!.split("\n")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show all 12 lines" }));
    expect(q(".code-body")[0]!.textContent!.split("\n")).toHaveLength(12);
  });
});

describe("CommandView / TerminalView", () => {
  it("wears no edge dissolve in the transcript", () => {
    // THE MUTANT: useDissolve back inside CommandView, on every command row.
    render(<CommandView command="pnpm test" cwd={null} description={null} />);
    expect(document.querySelector(".cmd")).not.toHaveAttribute("data-dissolve");
  });
  it("keeps the prompt glyph out of the copyable command", () => {
    render(<CommandView command="pnpm test" cwd="/repo" description="Run the suite" />);
    expect(q(".cmd-line code")[0]).toHaveTextContent("pnpm test");
    expect(q(".cmd-line code")[0]!.textContent).not.toContain("$");
    expect(q(".cmd-meta")[0]).toHaveTextContent("Run the suite");
    expect(q(".cmd-meta")[0]).toHaveTextContent("in /repo");
  });

  it("badges an exit code only where the result carried one", () => {
    const { unmount } = render(<TerminalView output="boom" exitCode={1} />);
    expect(q(".term-exit")[0]).toHaveTextContent("exit 1");
    expect(q(".term-exit")[0]).toHaveAttribute("data-bad");
    unmount();
    render(<TerminalView output="fine" exitCode={null} />);
    expect(q(".term-exit")).toHaveLength(0);
  });
});

describe("MatchList", () => {
  const groups = [
    { path: "/repo/a.ts", matches: [{ line: 1, text: "one" }, { line: 9, text: "nine" }] },
    { path: "/repo/b.ts", matches: [] },
  ];

  it("groups matches under their file and keeps each line's number", () => {
    render(<MatchList groups={groups} note={null} />);
    expect(text(".match-path")).toEqual(["/repo/a.ts", "/repo/b.ts"]);
    expect(text(".match-no")).toEqual(["1", "9"]);
  });

  it("shows the search's own note about itself", () => {
    render(<MatchList groups={groups} note="Found 2 files" />);
    expect(q(".matches-note")[0]).toHaveTextContent("Found 2 files");
  });

  it("clamps the FIRST files whole rather than one row from each", () => {
    // The search returned them in this order and that is the order being scanned; trimming a row off
    // every file would leave nothing readable anywhere.
    const many = Array.from({ length: 10 }, (_, i) => ({ path: `/f${i}.ts`, matches: [{ line: 1, text: "x" }, { line: 2, text: "y" }] }));
    expect(clampGroups(many, 5)).toEqual([
      { path: "/f0.ts", matches: [{ line: 1, text: "x" }, { line: 2, text: "y" }] },
      { path: "/f1.ts", matches: [{ line: 1, text: "x" }] },
    ]);
  });
});

describe("RequestView", () => {
  it("pulls the host out as its own chip — on a permission card it is the whole question", () => {
    render(<RequestView url="https://docs.example.com/a/b?c=1" query={null} prompt="What does it say?" />);
    expect(q(".req-host")[0]).toHaveTextContent("docs.example.com");
    expect(q(".req-prompt")[0]).toHaveTextContent("What does it say?");
  });

  it("shows a search with no host at all rather than inventing one", () => {
    render(<RequestView url={null} query="realm electron" prompt={null} />);
    expect(q(".req-host")).toHaveLength(0);
    expect(q(".req-target")[0]).toHaveTextContent("realm electron");
  });
});

describe("UploadView", () => {
  it("names the destination and every file with its size — the list IS the question", () => {
    render(<UploadView host="devpost.com" element="Choose files" files={[
      { name: "hero.png", size: "1.2 MB", path: null },
      { name: "shot-2.png", size: "880 KB", path: null },
    ]} />);
    expect(q(".req-host")[0]).toHaveTextContent("devpost.com");
    expect(q(".req-target")[0]).toHaveTextContent("Choose files");
    expect(text(".upl-name")).toEqual(["hero.png", "shot-2.png"]);
    expect(text(".upl-size")).toEqual(["1.2 MB", "880 KB"]);
  });

  it("quotes a file from outside the space folder IN FULL, and says why that line is there", () => {
    render(<UploadView host="youtube.com" element="Select files" files={[
      { name: "demo.mp4", size: "40.0 MB", path: "/Users/me/Movies/demo.mp4" },
    ]} />);
    expect(q(".upl-path")[0]).toHaveTextContent("/Users/me/Movies/demo.mp4");
    expect(q(".upl-note")[0]).toHaveTextContent("outside this space's folder");
  });

  it("says nothing about outside paths when every file came from inside the space folder", () => {
    render(<UploadView host="devpost.com" element="Choose files" files={[{ name: "hero.png", size: "1.2 MB", path: null }]} />);
    expect(q(".upl-path")).toHaveLength(0);
    expect(q(".upl-note")).toHaveLength(0);
  });
});

const tool = (name: string, input: Record<string, unknown>, result: string | null = null): ToolBlock =>
  ({ kind: "tool", toolUseId: "t1", name, input, result: result === null ? null : { content: result, isError: false }, ts: 0 });

describe("ToolCard with a drawn payload", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: /tool call/ }));

  it("an opened Edit shows the diff alone — its receipt is in Show raw, with the exact payloads", () => {
    render(<ToolCard sessionStatus="idle" block={tool("Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" }, "The file /a.ts has been updated.")} />);
    open();
    expect(q(".tool-diff-line")).toHaveLength(2);
    expect(q(".tool-well")).toHaveLength(0);
    expect(document.querySelector(".tool-body")).not.toHaveTextContent("has been updated");
    fireEvent.click(screen.getByRole("button", { name: "Show raw" }));
    expect(text(".tool-label > span")).toEqual(["Input", "Result"]);
    expect(q(".tool-well")[1]).toHaveTextContent("The file /a.ts has been updated.");
  });

  it("a command and what it printed are ONE body, and each copy takes its own raw string", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ToolCard sessionStatus="idle" block={tool("Bash", { command: "ls -la" }, "total 8")} />);
    open();
    expect(document.querySelector(".tool-command-input code")).toHaveTextContent("ls -la");
    expect(document.querySelector(".tool-command-output .term-out")).toHaveTextContent("total 8");
    fireEvent.click(screen.getByRole("button", { name: "Copy command" }));
    expect(writeText).toHaveBeenLastCalledWith("ls -la");
    // The raw input is still a click away, and copy there is the payload as the tool was handed it.
    fireEvent.click(screen.getByRole("button", { name: "Show raw" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy input" }));
    expect(writeText).toHaveBeenLastCalledWith(JSON.stringify({ command: "ls -la" }, null, 2));
  });

  it("ends a command on its exit code: the one stated, or 0 for a command that came back without an error", () => {
    render(<ToolCard sessionStatus="idle" block={tool("exec_command", { command: "false" }, "nope\n[exit 1]")} />);
    open();
    expect(document.querySelector(".tool-command-foot")).toHaveTextContent("Exit 1");
    expect(document.querySelector(".term-out")).toHaveTextContent(/^nope$/);
    cleanup();
    render(<ToolCard sessionStatus="idle" block={tool("Bash", { command: "true" }, "fine")} />);
    open();
    expect(document.querySelector(".tool-command-foot")).toHaveTextContent("Exit 0");
    cleanup();
    // A command only sent to the background has not exited.
    render(<ToolCard sessionStatus="idle" block={{ ...tool("Bash", { command: "pnpm dev", run_in_background: true }, "started") }} />);
    open();
    expect(document.querySelector(".tool-command-foot")?.textContent ?? "").not.toContain("Exit");
  });

  it("reads Claude's exit line as the foot's code rather than as output, and names the test runner", () => {
    render(<ToolCard sessionStatus="idle" block={{ ...tool("Bash", { command: "pnpm typecheck" }, ""), result: { content: "Exit code 2\nboom", isError: true } }} />);
    open();
    expect(document.querySelector(".tool-command-foot")).toHaveTextContent("Exit 2");
    expect(document.querySelector(".term-out")).toHaveTextContent(/^boom$/);
    cleanup();
    render(<ToolCard sessionStatus="idle" block={tool("Bash", { command: "pnpm test" }, " RUN  v3.2.4 /w\n\n Tests  48 passed (48)")} />);
    open();
    expect(document.querySelector(".tool-command-runner")).toHaveTextContent("vitest 3.2");
  });

  it("numbers an edit's lines from the patch its result reports, and counts them on the row", () => {
    const block = { ...tool("Edit", { file_path: "/w/a.ts", old_string: "b", new_string: "c\nd" }, "ok"),
      result: { content: "ok", isError: false, patch: "--- /w/a.ts\n+++ /w/a.ts\n@@ -23,3 +23,4 @@\n x\n y\n-b\n+c\n+d" } };
    render(<ToolCard sessionStatus="idle" block={block} />);
    expect(document.querySelector(".tool-row .tool-stat")).toHaveTextContent("+2−1");
    open();
    // One line of context above the change, not three.
    expect(text(".tool-diff-no")).toEqual(["24", "25", "25", "26"]);
  });

  it("folds a long diff after six rows, saying when only additions are behind the fold", () => {
    render(<ToolCard sessionStatus="idle" block={tool("Edit", { file_path: "/w/a.ts", old_string: "a", new_string: Array.from({ length: 12 }, (_, i) => `n${i}`).join("\n") }, "ok")} />);
    open();
    expect(document.querySelectorAll(".tool-diff-line:not([data-kind=fold])")).toHaveLength(6);
    expect(document.querySelector(".tool-diff-line[data-kind=fold]")).toHaveTextContent("7 more added lines");
  });

  it("opens Changes on the edited file, and draws no such control where there is nowhere to go", () => {
    const edit = tool("Edit", { file_path: "/w/app/src/b.ts", old_string: "a", new_string: "b" }, "ok");
    const openChanges = vi.fn();
    render(<ToolChanges.Provider value={openChanges}><ToolCwd.Provider value="/w/app"><ToolCard sessionStatus="idle" block={edit} /></ToolCwd.Provider></ToolChanges.Provider>);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Open in Changes" }));
    expect(openChanges).toHaveBeenCalledWith("src/b.ts");
    cleanup();
    render(<ToolCard sessionStatus="idle" block={edit} />);
    open();
    expect(screen.queryByRole("button", { name: "Open in Changes" })).toBeNull();
  });

  it("says how much a search found on its row: lines, or files where only names came back", () => {
    render(<ToolCard sessionStatus="idle" block={tool("Grep", { pattern: "x" }, "a.ts:1:x\na.ts:2:x\nb.ts:3:x")} />);
    expect(document.querySelector(".tool-result-count")).toHaveTextContent("3 results");
    cleanup();
    render(<ToolCard sessionStatus="idle" block={tool("Glob", { pattern: "*.ts" }, "src/a.ts")} />);
    expect(document.querySelector(".tool-result-count")).toHaveTextContent("1 file");
  });

  it("an MCP call lists its arguments by key and draws a JSON result as JSON", () => {
    render(<ToolCard sessionStatus="idle" block={tool("mcp__linear__save_issue", { team: "REA", title: "Tool card redesign", priority: 2 }, '{"id":"REA-412"}')} />);
    open();
    expect(document.querySelector(".tool-panel-head")).toHaveTextContent("Linearsave_issue");
    expect(text(".tool-arg dt")).toEqual(["team", "title", "priority"]);
    expect(q(".tool-arg dd").map((d) => d.getAttribute("data-form"))).toEqual(["code", "prose", "code"]);
    expect(document.querySelector(".tool-panel-text")).toHaveTextContent('"id": "REA-412"');
    expect(document.querySelector(".tool-panel-text")).toHaveAttribute("data-form", "code");
  });

  it("a read says which lines of the file it holds, numbered as the file numbers them", () => {
    render(<ToolCard sessionStatus="idle" block={tool("Read", { file_path: "/w/a.ts" }, "    40\tconst a = 1;\n    41\tconst b = 2;")} />);
    open();
    expect(document.querySelector(".tool-command-actions")).toHaveTextContent("lines 40–41");
    expect(document.querySelector(".code-gutter")).toHaveTextContent("40 41");
  });

  it("names an MCP call by the field that says what it is about, and lists a short list as a list", () => {
    render(<ToolCard sessionStatus="idle" block={tool("mcp__linear__save_issue", { team: "REA", title: "Tool card redesign", labels: ["design", "transcript"] }, "{}")} />);
    // The row's object is the issue's title, not the team key that happened to come first.
    expect(document.querySelector(".tool-row .tool-summary")).toHaveTextContent("Tool card redesign");
    open();
    expect(text(".tool-arg dd")[2]).toBe("design, transcript");
  });

  it("says a read's path from the session's folder, so the lines it holds keep their room", () => {
    render(<ToolCwd.Provider value="/w/app"><ToolCard sessionStatus="idle" block={tool("Read", { file_path: "/w/app/src/a.ts" }, "     1\tx")} /></ToolCwd.Provider>);
    open();
    expect(document.querySelector(".tool-command-input code")).toHaveTextContent(/^src\/a\.ts$/);
    cleanup();
    // An edit's diff names its file the same way.
    render(<ToolCwd.Provider value="/w/app"><ToolCard sessionStatus="idle" block={tool("Edit", { file_path: "/w/app/src/b.ts", old_string: "a", new_string: "b" }, "ok")} /></ToolCwd.Provider>);
    open();
    expect(document.querySelector(".tool-command-input code")).toHaveTextContent(/^src\/b\.ts$/);
  });

  it("names where a command ran in the input line's tooltip", () => {
    render(<ToolCard sessionStatus="idle" block={tool("Bash", { command: "ls", cwd: "/Users/me/work/realm/apps/desktop" }, "x")} />);
    open();
    expect(document.querySelector(".tool-command-input")).toHaveAttribute("title", "/Users/me/work/realm/apps/desktop");
  });

  it("a tool Realm has no panel for keeps both wells, named Arguments and Result", () => {
    render(<ToolCard sessionStatus="idle" block={tool("frobnicate", { anything: 1 }, "some result")} />);
    open();
    expect(q(".tool-well")).toHaveLength(2);
    expect(text(".tool-label > span")).toEqual(["Arguments", "Result"]);
    expect(screen.queryByRole("button", { name: "Show raw" })).toBeNull(); // they ARE the raw payloads
  });

});

describe("PermissionCard preview", () => {
  const ask = (toolName: string, input: Record<string, unknown>) =>
    render(<PermissionCard permission={{ requestId: "r1", toolName, input, title: "Edit this file?" }} onDecide={() => {}} />);

  it("shows the diff being approved OPEN — 'Allow' on a change nobody has seen is not consent", () => {
    ask("Edit", { file_path: "/a.ts", old_string: "const timeout = 30;", new_string: "const timeout = 60;" });
    expect(q(".permission-preview .fd-line")).toHaveLength(2);
    expect(text(".fd-mark")).toEqual(["3", "6"]);
    // The disclosure is still there, still shut, and still holds the exact payload.
    expect(q("details.permission-details")[0]).not.toHaveAttribute("open");
    expect(q("details.permission-details pre")[0]).toHaveTextContent('"old_string"');
  });

  it("shows the files an upload is about to send, with an outside-the-space path quoted in full", () => {
    ask("browser_upload", {
      browserId: "b1", ref: 11, origin: "devpost.com", element: "Choose files",
      files: [{ name: "hero.png", size: "1.2 MB" }, { name: "demo.mp4", size: "40.0 MB", path: "/Users/me/Movies/demo.mp4" }],
    });
    expect(text(".permission-preview .upl-name")).toEqual(["hero.png", "demo.mp4"]);
    expect(q(".permission-preview .upl-path")[0]).toHaveTextContent("/Users/me/Movies/demo.mp4");
  });

  it("keeps the plain 'Input' label where there is no drawing, so nothing reads as a lesser copy", () => {
    ask("mcp__x__do", { anything: 1 });
    expect(q(".permission-preview")).toHaveLength(0);
    expect(q("details.permission-details summary")[0]).toHaveTextContent("Input");
  });
});
