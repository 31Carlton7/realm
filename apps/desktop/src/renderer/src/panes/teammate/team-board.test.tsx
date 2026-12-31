import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOARD_KEPT_MS, BOARD_PERSON, type BoardRow, type Teammate } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { boardRow, fakeApi, item, session, space, teammate } from "../../state/store.test-fakes";
import { subscribeTeamBoard } from "../../App";
import { boardByStage, boardGroups, boardMark, staleVerdict } from "./board-model";
import { SpacePage } from "../space/SpacePage";

afterEach(cleanup);

const lead = teammate("lead", "s1", { name: "Lead", lead: true });
const cto = teammate("cto", "s1", { name: "CTO", sortOrder: 1 });
const pr = (number: number) => ({ owner: "acme", repo: "widgets", number });
const ago = (min: number) => Date.now() - min * 60_000;

/** The space's own page, on its Team tab, its board in the list unless `picked` says otherwise. */
async function mount(teamBoard: BoardRow[], teammates: Teammate[] = [lead, cto], picked: "list" | null = "list") {
  const api = fakeApi({
    settings: picked ? { "ui.teamBoardView": picked } : {},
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

describe("the board as columns", () => {
  const H = "b".repeat(40);
  const NOW = Date.now();
  const rows = [
    boardRow(1, "s1", { pr: pr(1), draft: true }),
    boardRow(2, "s1", { pr: pr(2), checks: "running" }),
    boardRow(3, "s1", { title: "Pick a name", next: BOARD_PERSON }),
    boardRow(4, "s1", { pr: pr(4), checks: "passed", next: "cto" }),
    boardRow(5, "s1", { pr: pr(5), checks: "failed", ownerId: "cto" }),
    boardRow(6, "s1", { pr: pr(6), checks: "passed", conflicts: true, ownerId: "lead" }),
    boardRow(7, "s1", { pr: pr(7), checks: "passed", verdict: "needs fixes", verdictHead: H, headSha: H, next: "cto" }),
    boardRow(8, "s1", { pr: pr(8), checks: "passed", verdict: "ready", verdictHead: H, headSha: H, next: BOARD_PERSON }),
    boardRow(9, "s1", { pr: pr(9), checks: "passed", verdict: "ready", verdictHead: "a".repeat(40), headSha: H }),
    boardRow(10, "s1", { pr: pr(10), state: "merged", closedAt: NOW - 5 * 60_000 }),
  ];
  const ids = (cols: { id: string; rows: BoardRow[] }[]) => cols.map((c) => [c.id, c.rows.map((r) => r.id).sort((a, b) => a - b)]);
  const columns = () => board().getAllByRole("group").map((g) => g.getAttribute("aria-label"));
  const column = (label: string) => within(board().getByRole("group", { name: label }));

  it("puts every state in exactly one stage, a stale verdict by its checks", () => {
    expect(ids(boardByStage(rows, NOW))).toEqual([["working", [1, 2, 3]], ["review", [4, 9]], ["fixes", [5, 6, 7]], ["ready", [8]], ["done", [10]]]);
  });

  it("keeps in Done this week only what closed in the last seven days", () => {
    const old = boardRow(11, "s1", { state: "done", closedAt: NOW - BOARD_KEPT_MS - 1 });
    const edge = boardRow(12, "s1", { state: "closed", closedAt: NOW - BOARD_KEPT_MS + 60_000 });
    expect(boardByStage([...rows, old, edge], NOW).at(-1)!.rows.map((r) => r.id)).toEqual([10, 12]);
  });

  it("is the Team page's board until the list is picked, and every column shows, an empty one saying so", async () => {
    await mount(rows.slice(0, 3), [lead, cto], null);
    expect(columns()).toEqual(["Working", "In review", "Needs fixes", "Ready to merge", "Done this week"]);
    expect(board().getByRole("radio", { name: "Board" })).toBeChecked();
    expect(column("In review").getByText("Nothing waiting for review")).toBeInTheDocument();
    expect(document.querySelector(".space-team")).toHaveAttribute("data-board");
    expect(document.querySelector(".page-content")).toHaveAttribute("data-wide");
  });

  it("writes List and Board to the one setting as they are picked", async () => {
    const { api, store } = await mount(rows, [lead, cto], null);
    fireEvent.click(board().getByRole("radio", { name: "List" }));
    await waitFor(() => expect(api.calls).toContain("setSetting:ui.teamBoardView=list"));
    expect(board().getAllByRole("group").map((g) => g.getAttribute("aria-label"))[0]).toBe("Waiting on you");
    expect(document.querySelector(".space-team")).not.toHaveAttribute("data-board");
    fireEvent.click(board().getByRole("radio", { name: "Board" }));
    await waitFor(() => expect(api.calls).toContain("setSetting:ui.teamBoardView=board"));
    expect(columns()[0]).toBe("Working");
    expect(store.getState().teamBoardView).toBe("board");
  });

  it("comes back in the list when the list was picked", async () => {
    await mount(rows);
    expect(board().queryByRole("group", { name: "Working" })).toBeNull();
    expect(board().getByRole("radio", { name: "List" })).toBeChecked();
  });

  it("shows a column's newest five, then Show all with the whole column's count, which opens the rest in place", async () => {
    const seven = Array.from({ length: 7 }, (_, i) => boardRow(20 + i, "s1", { title: `Task ${i + 1}`, movedAt: ago(70 - i * 10) }));
    await mount(seven, [lead, cto], null);
    const titles = () => column("Working").getAllByRole("button").map((b) => b.querySelector("b")?.textContent ?? b.textContent);
    expect(titles()).toEqual(["Task 7", "Task 6", "Task 5", "Task 4", "Task 3", "Show all 7"]);
    fireEvent.click(column("Working").getByRole("button", { name: "Show all 7" }));
    expect(titles()).toEqual(["Task 7", "Task 6", "Task 5", "Task 4", "Task 3", "Task 2", "Task 1", "Show fewer"]);
    fireEvent.click(column("Working").getByRole("button", { name: "Show fewer" }));
    expect(titles()).toHaveLength(6);
    expect(column("In review").queryByRole("button", { name: /^Show/ })).toBeNull();
  });

  it("says Waiting on you on the person's cards and no one else's", async () => {
    await mount(rows, [lead, cto], null);
    const yours = board().getAllByRole("button").filter((b) => b.textContent!.includes("Waiting on you")).map((b) => b.getAttribute("aria-label"));
    expect(yours).toEqual([expect.stringMatching(/^Waiting on you, Pick a name, /), expect.stringMatching(/^Waiting on you, #8 /)]);
  });
});

describe("a card that changes column", () => {
  /** Lays the board out as columns 200px apart and cards 100px apart, and records every animation started. */
  function layout(reduced = false) {
    const played: [string, Keyframe[]][] = [];
    const real = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => el === document.documentElement
      ? ({ getPropertyValue: (name: string) => ({ "--dur-move": "320ms", "--spring-smooth": "linear(0, 1)" })[name] ?? "" } as CSSStyleDeclaration)
      : real(el, pseudo));
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: reduced && query.includes("reduce"), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const col = this.closest(".tm-col");
      if (!this.matches(".tm-col-card") || !col) return { left: 0, top: 0, width: 1000, height: 1000 } as DOMRect;
      const x = [...col.parentElement!.children].indexOf(col) * 200, y = 40 + [...col.querySelectorAll(".tm-col-card")].indexOf(this) * 100;
      return { left: x, top: y, width: 190, height: 90 } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(90);
    HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, frames: Keyframe[]) { played.push([this.dataset.entry!, frames]); }) as unknown as HTMLElement["animate"];
    return played;
  }
  afterEach(() => { vi.restoreAllMocks(); delete (HTMLElement.prototype as Partial<HTMLElement>).animate; });

  const rows = () => [
    boardRow(1, "s1", { pr: pr(1), checks: "running", movedAt: ago(30) }),
    boardRow(2, "s1", { pr: pr(2), checks: "running", movedAt: ago(20) }),
    boardRow(3, "s1", { pr: pr(3), checks: "passed", movedAt: ago(10) }),
  ];
  /** Row 2's checks pass, as the server says after teams.board.changed. */
  async function pass(api: { calls: string[] }, store: Parameters<typeof subscribeTeamBoard>[0], board: BoardRow[]) {
    let hear!: (p: { spaceId: string }) => void;
    const stop = subscribeTeamBoard(store, (_event, fn) => { hear = fn as typeof hear; return () => {}; });
    board[1] = { ...board[1]!, checks: "passed", movedAt: Date.now() };
    await act(async () => { hear({ spaceId: "s1" }); });
    await waitFor(() => expect(within(screen.getByRole("group", { name: "In review" })).getAllByRole("button")).toHaveLength(2));
    stop();
  }

  it("glides from its old place to its new one over the cards round it, which ease to theirs", async () => {
    const played = layout();
    const board = rows();
    const { api, store } = await mount(board, [lead, cto], null);
    expect(played).toEqual([]);
    await pass(api, store, board);
    expect(played).toEqual(expect.arrayContaining([
      ["2", [{ transform: "translate(-200px, 0px)", zIndex: 3 }, { transform: "none", zIndex: 3 }]],
      ["1", [{ transform: "translate(0px, 100px)", zIndex: 1 }, { transform: "none", zIndex: 1 }]],
      ["3", [{ transform: "translate(0px, -100px)", zIndex: 2 }, { transform: "none", zIndex: 2 }]],
    ]));
    expect(played).toHaveLength(3);
  });

  it("simply appears in its new column under Reduce motion", async () => {
    const played = layout(true);
    const board = rows();
    const { api, store } = await mount(board, [lead, cto], null);
    await pass(api, store, board);
    expect(played).toEqual([]);
  });

  it("does not move on the first paint or when the list turns back into columns", async () => {
    const played = layout();
    await mount(rows(), [lead, cto], null);
    fireEvent.click(board().getByRole("radio", { name: "List" }));
    await waitFor(() => expect(board().queryByRole("group", { name: "Working" })).toBeNull());
    fireEvent.click(board().getByRole("radio", { name: "Board" }));
    await screen.findByRole("group", { name: "Working" });
    expect(played).toEqual([]);
  });
});
