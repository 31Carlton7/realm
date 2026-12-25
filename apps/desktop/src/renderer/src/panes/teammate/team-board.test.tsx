import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOARD_PERSON, type BoardRow, type Teammate } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { boardRow, fakeApi, item, session, space, teammate } from "../../state/store.test-fakes";
import { subscribeTeamBoard } from "../../App";
import { boardGroups, boardMark, staleVerdict } from "./board-model";
import { SpacePage } from "../space/SpacePage";

afterEach(cleanup);

const lead = teammate("lead", "s1", { name: "Lead", lead: true });
const cto = teammate("cto", "s1", { name: "CTO", sortOrder: 1 });
const pr = (number: number) => ({ owner: "acme", repo: "widgets", number });
const ago = (min: number) => Date.now() - min * 60_000;

/** The space's own page, on its Team tab. */
async function mount(teamBoard: BoardRow[], teammates: Teammate[] = [lead, cto]) {
  const api = fakeApi({
    spaces: [space("s1", "p1", "Atlas"), space("s2", "p1", "Other")], teammates, teamBoard,
    items: { s1: [item("i-chat", "s1", { kind: "session", refId: "chat", title: "Chat" })] }, sessions: [session("chat", "s1")],
  });
  const store = createAppStore(api); await store.getState().boot();
  await act(async () => { await store.getState().refreshTeammates(); store.getState().setSpacePageTab("s1", "team"); });
  render(<StoreContext.Provider value={store}><SpacePage item={item("pg", "s1", { kind: "space-page", refId: "s1" })} visible /></StoreContext.Provider>);
  if (teammates.length > 0) await screen.findByRole("region", { name: "Board" });
  return { api, store };
}
const board = () => within(screen.getByRole("region", { name: "Board" }));
const shown = () => board().getAllByRole("group").map((g) => [g.getAttribute("aria-label"), within(g).getAllByRole("button").map((b) => b.querySelector("b")!.textContent)]);

describe("the board's groups", () => {
  it("puts the person's rows first, then each teammate's in the Team list's order, then nobody's, the longest-standing first", async () => {
    await mount([
      boardRow(1, "s1", { title: "Idle" }),
      boardRow(2, "s1", { title: "For CTO", next: "cto" }),
      boardRow(3, "s1", { title: "Yours, new", next: BOARD_PERSON, movedAt: ago(1) }),
      boardRow(4, "s1", { title: "Yours, old", next: BOARD_PERSON, movedAt: ago(90) }),
      boardRow(5, "s1", { title: "For Lead", next: "lead" }),
    ]);
    expect(shown()).toEqual([["Waiting on you", ["Yours, old", "Yours, new"]], ["Waiting on Lead", ["For Lead"]], ["Waiting on CTO", ["For CTO"]], ["Nobody next", ["Idle"]]]);
  });

  it("gives failed checks to the owner, whoever is next, and a teammate put away to nobody", () => {
    const groups = boardGroups([boardRow(1, "s1", { pr: pr(1), ownerId: "cto", next: BOARD_PERSON, checks: "failed" }), boardRow(2, "s1", { next: "gone" })], [lead, cto]);
    expect(groups.map((g) => [g.next, g.rows.map((r) => r.id)])).toEqual([["cto", [1]], [null, [2]]]);
  });
});

describe("a row", () => {
  it("says its number, title, owner, state, how long it has stood so and its note", async () => {
    await mount([boardRow(1, "s1", { pr: pr(7), title: "Faster search", ownerId: "cto", checks: "failed", movedAt: ago(125), note: "Flaky on Linux" })]);
    const row = board().getByRole("button", { name: "#7 Faster search, Checks failed, 2h, owner CTO, Flaky on Linux" });
    expect(row).toHaveTextContent("#7Faster searchFlaky on LinuxChecks failed2h");
  });

  it("says a verdict given at an older commit is out of date, and does not take its state from it", () => {
    const row = boardRow(1, "s1", { pr: pr(7), verdict: "ready", verdictHead: "a".repeat(40), verdictBy: "@review", headSha: "b".repeat(40), checks: "passed" });
    expect(staleVerdict(row)).toBe("“Ready” from @review is out of date");
    expect(boardMark(row).words).toBe("Checks passed");
    expect(staleVerdict({ ...row, headSha: "a".repeat(40) })).toBeNull();
    expect(boardMark({ ...row, headSha: "a".repeat(40) }).words).toBe("Ready to merge");
  });

  it("opens its pull request beside the session in front", async () => {
    const { store } = await mount([boardRow(1, "s1", { pr: pr(7), title: "Faster search" })]);
    const openPullRequest = vi.fn(async () => {});
    await act(async () => { await store.getState().openItem("i-chat"); store.setState({ openPullRequest }); });
    fireEvent.click(board().getByRole("button", { name: /Faster search/ }));
    await waitFor(() => expect(openPullRequest).toHaveBeenCalledWith(pr(7), { sessionId: "chat" }));
  });

  it("opens the session that added it when it has no pull request, and says so when that is gone", async () => {
    const { store } = await mount([boardRow(1, "s1", { title: "Write the plan", sessionId: "chat" }), boardRow(2, "s1", { title: "Old plan", sessionId: "gone" })]);
    const revealSession = vi.fn(async (id: string) => id === "chat");
    act(() => store.setState({ revealSession }));
    fireEvent.click(board().getByRole("button", { name: /Write the plan/ }));
    await waitFor(() => expect(revealSession).toHaveBeenCalledWith("chat", "s1"));
    expect(store.getState().toasts).toHaveLength(0);
    fireEvent.click(board().getByRole("button", { name: /Old plan/ }));
    await waitFor(() => expect(store.getState().toasts[0]?.text).toBe("The session that added “Old plan” is gone"));
  });
});

describe("the board on the Team page", () => {
  it("keeps what closed this week behind a fold, the latest first", async () => {
    await mount([boardRow(1, "s1", { title: "Older", state: "done", closedAt: 1 }), boardRow(2, "s1", { title: "Newer", pr: pr(2), state: "merged", closedAt: 2 })]);
    const fold = board().getByRole("button", { name: "Done this week 2" });
    const rest = document.getElementById(fold.getAttribute("aria-controls")!)!;
    expect(rest).toHaveAttribute("inert");
    fireEvent.click(fold);
    expect(rest).not.toHaveAttribute("inert");
    expect([...rest.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["Newer", "Older"]);
    expect(rest).toHaveTextContent("Merged");
  });

  it("says what will show on an empty board, and has no board where there are no teammates", async () => {
    await mount([]);
    expect(board().getByText("Pull requests your teammates open, and work they add, show here until they are done.")).toBeInTheDocument();
    cleanup();
    const { api } = await mount([boardRow(1, "s1")], []);
    expect(screen.queryByRole("region", { name: "Board" })).toBeNull();
    expect(api.calls).not.toContain("teamBoard:s1");
  });

  it("follows teams.board.changed while it is open, and never shows another space's rows", async () => {
    const rows = [boardRow(1, "s1", { title: "Here" }), boardRow(2, "s2", { title: "Elsewhere" })];
    const { api, store } = await mount(rows);
    expect(shown()).toEqual([["Nobody next", ["Here"]]]);
    let hear!: (p: { spaceId: string }) => void;
    const off = vi.fn();
    const stop = subscribeTeamBoard(store, (_event, fn) => { hear = fn as typeof hear; return off; });
    rows[0] = { ...rows[0]!, next: BOARD_PERSON };
    api.calls.length = 0;
    await act(async () => { hear({ spaceId: "s1" }); });
    await waitFor(() => expect(shown()).toEqual([["Waiting on you", ["Here"]]]));
    // The board of a space with no teammates is not read.
    await act(async () => { hear({ spaceId: "s2" }); });
    expect(api.calls.filter((c) => c.startsWith("teamBoard:"))).toEqual(["teamBoard:s1"]);
    stop();
    expect(off).toHaveBeenCalled();
  });

  it("is never drawn after the teammates below it, which would push them down", async () => {
    const { api, store } = await mount([boardRow(1, "s1", { title: "Here" })]);
    act(() => store.setState({ teammates: {}, teamBoard: {} }));
    const page = document.querySelector(".space-team")!;
    const listFirst: boolean[] = [];
    const seen = new MutationObserver(() => listFirst.push(page.textContent!.includes("CTO") && !page.querySelector(".tm-board")));
    seen.observe(page, { childList: true, subtree: true });
    let answer!: () => void;
    const read = api.teamBoard.bind(api);
    api.teamBoard = (id) => new Promise((resolve) => { answer = () => resolve(read(id)); });
    const refreshed = store.getState().refreshTeammates("s1");
    await act(async () => { await vi.waitFor(() => expect(answer).toBeDefined()); });
    expect(page).not.toHaveTextContent("CTO");
    await act(async () => { answer(); await refreshed; });
    await waitFor(() => expect(page).toHaveTextContent("CTO"));
    expect(shown()).toEqual([["Nobody next", ["Here"]]]);
    seen.disconnect();
    expect(listFirst.length).toBeGreaterThan(0);
    expect(listFirst).not.toContain(true);
  });

  it("shows the teammates even when the board cannot be read", async () => {
    const { api, store } = await mount([boardRow(1, "s1")]);
    act(() => store.setState({ teammates: {}, teamBoard: {} }));
    api.teamBoard = async () => { throw new Error("no"); };
    await act(() => store.getState().refreshTeammates("s1"));
    expect(document.querySelector(".space-team")).toHaveTextContent("CTO");
  });

  it("is read again with every space's teammates, as after the socket was down", async () => {
    const { api, store } = await mount([boardRow(1, "s1")]);
    api.calls.length = 0;
    await act(() => store.getState().refreshTeammates("s1"));
    expect(api.calls).not.toContain("teamBoard:s1");
    await act(() => store.getState().refreshTeammates());
    expect(api.calls).toContain("teamBoard:s1");
  });
});
