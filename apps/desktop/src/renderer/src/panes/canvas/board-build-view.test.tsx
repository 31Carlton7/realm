import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardState, type CommentThread, type Item, type Layout } from "@realm/contracts";

/* Two screens joined by an arrow, a comment on one, and every picture the board asks for. */
const cards = [
  { id: "aaaaaa", kind: "screen", file: "cards/aaaaaa.html", title: "Sign in", x: 0, y: 0, w: 200, h: 300 },
  { id: "bbbbbb", kind: "screen", file: "cards/bbbbbb.html", title: "Code", x: 300, y: 0, w: 200, h: 300 },
];
const arrows = [{ id: "r1", from: "aaaaaa", to: "bbbbbb", label: "Send code" }];
let threads: CommentThread[] = [];
const pictured: any[] = [];
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: any) => {
      if (method === "canvas.read") return state();
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.cardPicture") { if (params.urgent) pictured.push(params); return { png: btoa("png") }; }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(): BoardState {
  return {
    board: "boards/b.board", rev: 1, comments: { threads: JSON.parse(JSON.stringify(threads)), removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards, arrows }), bodies: [],
  };
}

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  pictured.length = 0;
  threads = [{ id: "t1", card: "aaaaaa", resolved: false, messages: [{ id: "m0", by: "you", at: 1, text: "Bigger title" }] }];
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
  // jsdom's File has no arrayBuffer(); the store reads one to hand a picture's bytes to the main process.
  if (!File.prototype.arrayBuffer) File.prototype.arrayBuffer = async () => new ArrayBuffer(4);
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

const item = (id: string, kind: Item["kind"], refId: string, title = id) => ({ id, spaceId: "s1", kind, refId, title }) as Item;
/** The board as a tab in session `sa`'s side panel. */
const beside: Layout = { type: "split", id: "r", dir: "row", sizes: [0.5, 0.5], children: [{ type: "leaf", id: "1", itemId: "chat" }, { type: "leaf", id: "p", itemId: "doc", tabs: ["doc"], owner: "chat" }] } as Layout;

let board = "";
async function open(layout: Layout | null) {
  board = `/space/boards/b${++boards}.board`;
  const api = fakeApi();
  const store = createAppStore(api);
  act(() => store.setState({ items: [item("chat", "session", "sa", "Sign-in work"), item("doc", "documents", "docs1")], layout }));
  render(
    <StoreContext.Provider value={store}>
      <BoardView spaceId="s1" documentsId="docs1" board={board} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(document.querySelectorAll(".board-card")).toHaveLength(2));
  return { store, api };
}

const face = (id: string) => document.querySelector(`[data-card="${id}"]`)!.lastElementChild!;
const pointer = (target: Element, type: string, init: MouseEventInit = {}) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10, ...init }));
const choose = (id: string, init: MouseEventInit = {}) => { pointer(face(id), "pointerdown", init); pointer(document.querySelector(".board-ground")!, "pointerup", init); };
const menu = (name: string) => {
  fireEvent.contextMenu(face("aaaaaa"), { clientX: 20, clientY: 20 });
  fireEvent.click(screen.getByRole("menuitem", { name }));
};

describe("Build this", () => {
  it("puts both screens, their arrow and their comment under what was already typed, with a picture and a chip each, and sends nothing", async () => {
    const { store, api } = await open(beside);
    act(() => store.setState({ drafts: { sa: "Keep this line" } }));
    choose("aaaaaa");
    choose("bbbbbb", { shiftKey: true });
    menu("Build this");
    await waitFor(() => expect(store.getState().drafts.sa).toContain("Build these 2 screens in this project."));
    const draft = store.getState().drafts.sa!;
    expect(draft.split("\n")).toEqual([
      "Keep this line",
      "From the board @[b" + boards + ".board]: Sign in @[aaaaaa.html] and Code @[bbbbbb.html]",
      "Sign in → Code: Send code",
      "Open comments on them:",
      "- On Sign in: Bigger title",
      "Build these 2 screens in this project.",
    ]);
    expect(store.getState().draftRefs.sa!.map((r) => "path" in r && r.path)).toEqual([board, `${board}/cards/aaaaaa.html`, `${board}/cards/bbbbbb.html`]);
    expect(pictured.map((p) => p.card)).toEqual(["cards/aaaaaa.html", "cards/bbbbbb.html"]);
    expect(store.getState().pendingAttachments.sa!.map((a) => a.name)).toEqual(["Sign in.png", "Code.png"]);
    expect(store.getState().viewFills.sa).toBe(1);
    expect(api.calls.filter((c) => c.startsWith("sendMessage") || c.startsWith("createSession"))).toEqual([]);
  });

  it("leaves a resolved comment out", async () => {
    threads[0]!.resolved = true;
    const { store } = await open(beside);
    choose("aaaaaa");
    menu("Build this");
    await waitFor(() => expect(store.getState().drafts.sa).toContain("Build this screen in this project."));
    expect(store.getState().drafts.sa).not.toContain("Bigger title");
  });

  it("in a new session puts the same draft in a session of its own, and the one beside the board keeps its words", async () => {
    const { store, api } = await open(beside);
    act(() => store.setState({ drafts: { sa: "Mine" } }));
    choose("aaaaaa");
    menu("Build in a new session");
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("createSession"))).toBe(true));
    await waitFor(() => expect(Object.entries(store.getState().drafts).some(([id, t]) => id !== "sa" && t.includes("Build this screen"))).toBe(true));
    expect(store.getState().drafts.sa).toBe("Mine");
    expect(api.calls.filter((c) => c.startsWith("sendMessage"))).toEqual([]);
  });

  it("with no session beside the board, starts one", async () => {
    const { store, api } = await open({ type: "leaf", id: "2", itemId: "doc" } as Layout);
    choose("aaaaaa");
    menu("Build this");
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("createSession"))).toBe(true));
    await waitFor(() => expect(Object.values(store.getState().drafts).some((t) => t.includes("in this project."))).toBe(true));
  });
});
