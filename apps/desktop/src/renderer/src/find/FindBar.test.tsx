import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { FindBar } from "./FindBar";
import { finderFor } from "./finders";
import { findRanges } from "./text-find";

describe("findRanges", () => {
  it("finds a phrase across inline formatting, ignoring case", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>Set the <strong>Retry</strong> budget, then retry.</p>";
    const ranges = findRanges(root, "retry budget");
    expect(ranges.map((r) => r.toString())).toEqual(["Retry budget"]);
    expect(findRanges(root, "retry")).toHaveLength(2);
  });

  it("skips the column's chrome", () => {
    // THE MUTANT: walking every text node, so "Copy" on a message's button counts as transcript.
    const root = document.createElement("div");
    root.innerHTML = "<p>copy the file</p><button>Copy</button><span aria-hidden='true'>copy</span>";
    expect(findRanges(root, "copy")).toHaveLength(1);
  });

  it("finds nothing for a blank query", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>a b</p>";
    expect(findRanges(root, " ")).toEqual([]);
  });
});

function Pane({ children }: { children: string }) {
  const pane = useRef<HTMLDivElement>(null);
  return (
    <div ref={pane}>
      <FindBar itemId="i1" paneRef={pane} />
      <div className="transcript-wrap"><div className="transcript"><div className="transcript-col"><p>{children}</p></div></div></div>
      <textarea aria-label="Prompter" />
    </div>
  );
}

describe("FindBar", () => {
  it("counts the matches, steps through them, and gives the keyboard back on Escape", () => {
    render(<Pane>alpha beta alpha gamma alpha</Pane>);
    const prompter = screen.getByLabelText("Prompter");
    prompter.focus();
    act(() => finderFor("i1")!.open());
    const field = screen.getByLabelText("Find in session");
    expect(document.activeElement).toBe(field);

    fireEvent.change(field, { target: { value: "alpha" } });
    expect(screen.getByText("1 of 3")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByText("2 of 3")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(screen.getByText("3 of 3")).toBeTruthy();

    fireEvent.change(field, { target: { value: "delta" } });
    expect(screen.getByText("No matches")).toBeTruthy();

    // THE MUTANT: closing without handing focus back, leaving the keyboard nowhere.
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    expect(document.activeElement).toBe(prompter);
  });

  it("says there may be more while earlier messages are left to draw", () => {
    function Paged() {
      const pane = useRef<HTMLDivElement>(null);
      return (
        <div ref={pane}>
          <FindBar itemId="i1" paneRef={pane} />
          <div className="transcript-wrap"><div className="transcript"><div className="transcript-col">
            <button className="transcript-earlier">Show earlier messages</button><p>alpha</p>
          </div></div></div>
        </div>
      );
    }
    render(<Paged />);
    act(() => finderFor("i1")!.open({ query: "alpha" }));
    expect(screen.getByText("1 of 1+")).toBeTruthy();
  });
});
