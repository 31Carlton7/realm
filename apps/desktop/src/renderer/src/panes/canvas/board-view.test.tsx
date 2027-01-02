import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardState, type Item } from "@realm/contracts";

const calls: { method: string; params: any }[] = [];
let cards: Record<string, unknown>[] = [];
let texts: Record<string, string> = {};
let broken: BoardState["broken"] = null;
let notices: string[] = [];
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: any) => {
      calls.push({ method, params });
      if (method === "canvas.apply") return { rev: 1, cards: [], inverse: null, conflict: null };
      if (method === "canvas.read") return state(params.bodies);
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";
import { DocumentsPane } from "../documents/DocumentsPane";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";

function state(bodies: string[]): BoardState {
  return {
    board: "boards/launch.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken, notices, selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }),
    bodies: bodies.map((id) => ({ id, text: texts[id] ?? "", hash: "h" })),
  };
}
const note = (id: string, x: number) => ({ id, kind: "note", file: `cards/${id}.md`, x, y: 0, w: 300, h: 200 });

/* jsdom lays nothing out: the ground is given a size, as a pane would give it. */
let sized: { restore: () => void }[] = [];
beforeEach(() => {
  calls.length = 0; cards = []; texts = {}; broken = null; notices = [];
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600),
  ].map((s) => ({ restore: () => s.mockRestore() }));
});
afterEach(() => { for (const s of sized) s.restore(); });

const mounted = () => [...document.querySelectorAll(".board-card")].map((c) => c.getAttribute("data-card"));
const bodiesRead = () => calls.filter((c) => c.method === "canvas.read").flatMap((c) => c.params.bodies as string[]);

function renderBoard(board = "/space/boards/launch.board") {
  const store = createAppStore(fakeApi());
  return render(
    <StoreContext.Provider value={store}>
      <BoardView spaceId="s1" documentsId="docs1" board={board} path="boards/launch.board" />
    </StoreContext.Provider>,
  );
}

describe("BoardView", () => {
  it("shows frontmost cards first when Layers fits and keeps a manual choice across resizes", async () => {
    let resize!: () => void;
    let width = 500;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.stubGlobal("ResizeObserver", class {
      constructor(private measure: () => void) {}
      observe(el: Element) { if (el.matches(".board-ground")) resize = this.measure; }
      disconnect() {}
    });
    try {
      cards = [note("aaaaaa", 0), note("bbbbbb", 400)];
      renderBoard("/space/boards/layers.board");
      await waitFor(() => expect(mounted()).toHaveLength(2));
      const toggle = screen.getByRole("button", { name: "Layers" });
      const panel = () => screen.queryByRole("complementary", { name: "Layers" });
      const size = (w: number) => act(() => { width = w; resize(); });
      expect(panel()).toBeNull();
      size(1000);
      const first = panel()!.querySelector("button")!;
      expect(first.textContent).toContain("bbbbbb");
      fireEvent.click(first);
      expect(document.querySelector(".board-sel")?.getAttribute("data-sel")).toBe("bbbbbb");
      size(500);
      expect(panel()).toBeNull();
      size(1000);
      fireEvent.click(toggle);
      size(500);
      size(1000);
      expect(panel()).toBeNull();
      fireEvent.click(toggle);
      size(500);
      expect(panel()).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("mounts only the cards near the view, and reads only their text", async () => {
    // At the lowest zoom the board is still wider than the ground and its margin, so fit shows the middle.
    cards = [note("aaaaaa", 0), note("bbbbbb", 15_000), note("cccccc", 30_000)];
    texts = { bbbbbb: "middle" };
    renderBoard("/space/boards/far.board");
    await waitFor(() => expect(mounted()).toEqual(["bbbbbb"]));
    await waitFor(() => expect(screen.getByText("middle")).toBeInTheDocument());
    expect(bodiesRead()).toEqual(["bbbbbb"]);
  });

  it("mounts fewer cards zoomed in, and the label names a table", async () => {
    cards = [note("aaaaaa", 0), note("bbbbbb", 400), note("cccccc", 800)];
    texts = { aaaaaa: "| A | B |\n| --- | --- |\n| 1 | 2 |", bbbbbb: "words", cccccc: "words" };
    renderBoard("/space/boards/zoom.board");
    await waitFor(() => expect(mounted()).toHaveLength(3));
    await waitFor(() => expect(document.querySelector('[data-card="aaaaaa"] .board-card-label')?.textContent).toBe("Table"));
    const ground = document.querySelector(".board-ground")!;
    for (let i = 0; i < 12; i++) fireEvent.keyDown(ground, { key: "=", code: "Equal" });
    await waitFor(() => expect(mounted().length).toBeLessThan(3));
  });

  it("says why a board.json that is a link is not read, and shows the service's notices", async () => {
    cards = [note("aaaaaa", 0)];
    broken = { file: "board.json", line: null, message: "board.json is a link, which Realm does not follow" };
    notices = ["comments.json is a link, which Realm does not follow"];
    renderBoard("/space/boards/linked.board");
    expect(await screen.findByRole("alert")).toHaveTextContent("board.json is a link, which Realm does not follow, so this is the last good board, read-only.");
    expect(screen.getByText(notices[0]!)).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("shows the empty state on a board with no cards", async () => {
    renderBoard("/space/boards/empty.board");
    expect(await screen.findByText("A new board")).toBeInTheDocument();
    expect(screen.getByText("New")).toBeInTheDocument();
  });
});

describe("New ▸ Board", () => {
  const ROOT = "/Users/u/Realm/spaces/notes";
  const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: "docs1" });

  it("makes a board folder through the canvas service and opens it", async () => {
    const api = fakeApi({
      documentWorkspaces: { docs1: { id: "docs1", spaceId: "s1", environmentId: "env-s1", openPaths: [], activePath: null, createdAt: 0, updatedAt: 0 } },
      documentFiles: { docs1: {} },
    });
    const store = createAppStore(api);
    render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
    act(() => store.setState({
      environments: { "env-s1": { id: "env-s1", spaceId: "s1", path: ROOT, branch: null, kind: "folder", portBlockStart: 41000, createdAt: 0, updatedAt: 0 } as never },
    }));
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Board/ }));
    await waitFor(() => expect(api.calls).toContain("createDocumentFolder:docs1:boards/Untitled board.board"));
    expect(api.calls).toContain("createDocumentFolder:docs1:boards");
    expect(api.calls.some((c) => c.startsWith("createDocumentFile"))).toBe(false);
    const made = calls.find((c) => c.method === "canvas.apply");
    expect(made?.params).toMatchObject({ spaceId: "s1", board: `${ROOT}/boards/Untitled board.board`, op: { op: "board.set" } });
    expect(await screen.findByText("A new board")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "canvas.read" && c.params.board === `${ROOT}/boards/Untitled board.board`)).toBe(true);
  });
});
