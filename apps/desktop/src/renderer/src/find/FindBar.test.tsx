import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, type ReactNode } from "react";

const searched: unknown[] = [];
vi.mock("../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: { spaceId: string; query: string }) => {
      if (method !== "search.sessions") throw new Error(`unexpected ${method}`);
      searched.push(params);
      return [
        { sessionId: "sess1", spaceId: "s1", title: "Agent", seq: 4, snippet: [{ text: "the ", match: false }, { text: "alpha", match: true }] },
        { sessionId: "sess2", spaceId: "s1", title: "Queue tuning", seq: 9, snippet: [{ text: "alpha", match: true }, { text: " again", match: false }] },
      ];
    },
  }),
}));

import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { FindBar } from "./FindBar";
import { finderFor, registerFinder } from "./finders";
import { findRanges } from "./text-find";

async function storeWithTwoSessions() {
  const store = createAppStore(fakeApi({
    sessions: [session("sess1", "s1", { status: "idle" }), session("sess2", "s1", { status: "idle" })],
    items: { s1: [
      item("i1", "s1", { kind: "session" as const, refId: "sess1", title: "Agent" }),
      item("i2", "s1", { kind: "session" as const, refId: "sess2", title: "Queue tuning" }),
    ] },
  }));
  await store.getState().boot();
  return store;
}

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

function Pane({ children }: { children: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null);
  return (
    <div ref={pane}>
      <FindBar itemId="i1" sessionId="sess1" spaceId="s1" paneRef={pane} />
      <div className="transcript-wrap"><div className="transcript"><div className="transcript-col"><p>{children}</p></div></div></div>
      <textarea aria-label="Prompter" />
    </div>
  );
}

describe("FindBar", () => {
  it("counts the matches, steps through them, and gives the keyboard back on Escape", async () => {
    const store = await storeWithTwoSessions();
    render(<StoreContext.Provider value={store}><Pane>alpha beta alpha gamma alpha</Pane></StoreContext.Provider>);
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

  it("says there may be more while earlier messages are left to draw", async () => {
    function Paged() {
      const pane = useRef<HTMLDivElement>(null);
      return (
        <div ref={pane}>
          <FindBar itemId="i1" sessionId="sess1" spaceId="s1" paneRef={pane} />
          <div className="transcript-wrap"><div className="transcript"><div className="transcript-col">
            <button className="transcript-earlier">Show earlier messages</button><p>alpha</p>
          </div></div></div>
        </div>
      );
    }
    const store = await storeWithTwoSessions();
    render(<StoreContext.Provider value={store}><Paged /></StoreContext.Provider>);
    act(() => finderFor("i1")!.open({ query: "alpha" }));
    expect(screen.getByText("1 of 1+")).toBeTruthy();
  });

  it("widens to every session in the space with one click, and opens another session finding the same words", async () => {
    // jsdom lays nothing out and has no scrollIntoView.
    Element.prototype.scrollIntoView = () => {};
    const store = await storeWithTwoSessions();
    render(<StoreContext.Provider value={store}><Pane>alpha</Pane></StoreContext.Provider>);
    act(() => finderFor("i1")!.open({ query: "alpha" }));
    expect(screen.getByText("1 of 1")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("All sessions"));
    await waitFor(() => expect(screen.getByText("2 sessions")).toBeTruthy());
    // THE MUTANT: asking for the profile instead of the session's space.
    expect(searched.at(-1)).toEqual({ spaceId: "s1", query: "alpha" });
    expect(screen.getByRole("option", { name: /Agent/ }).textContent).toContain("This session");

    const other = { open: vi.fn(), step: vi.fn() };
    const unregister = registerFinder("i2", other);
    const field = screen.getByLabelText("Find in all sessions");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    // THE MUTANT: leaving out the hit's seq, so the other session finds only in its newest turns.
    await waitFor(() => expect(other.open).toHaveBeenCalledWith({ query: "alpha", scope: "session", seq: 9 }));
    unregister();

    // The row for this session goes back to finding in it.
    fireEvent.click(screen.getByRole("option", { name: /Agent/ }));
    expect(screen.getByLabelText("Find in session")).toBeTruthy();
  });

  it("keeps an arrow pressed on rows that have only just been drawn", async () => {
    Element.prototype.scrollIntoView = () => {};
    const store = await storeWithTwoSessions();
    render(<StoreContext.Provider value={store}><Pane>alpha</Pane></StoreContext.Provider>);
    act(() => finderFor("i1")!.open({ query: "alpha", scope: "all" }));
    const field = screen.getByLabelText("Find in all sessions");
    // React yields between drawing the rows and running their passive effects once a time slice is
    // spent, as on a loaded machine. A clock that jumps spends every slice.
    let now = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 10));
    // THE MUTANT: going back to the first row in an effect, over an arrow already pressed.
    await waitFor(() => {
      screen.getByText("2 sessions");
      fireEvent.keyDown(field, { key: "ArrowDown" });
    });
    clock.mockRestore();
    expect(screen.getByRole("option", { name: /Queue tuning/ }).getAttribute("aria-selected")).toBe("true");
  });
});
