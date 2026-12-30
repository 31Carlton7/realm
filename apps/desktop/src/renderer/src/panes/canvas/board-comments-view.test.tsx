import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState, type CommentThread, type Item, type Layout } from "@realm/contracts";

/* A board service in miniature, for comments: each op lands on `threads` and answers with its inverse. */
type Card = { id: string; kind: string; file?: string; title?: string; x: number; y: number; w: number; h: number };
let cards: Card[] = [];
let threads: CommentThread[] = [];
let removed: CommentThread[] = [];
let made = 0;
const calls: { method: string; params: any }[] = [];
const listeners = new Map<string, (p: any) => void>();

function applyOp(op: BoardOp): BoardApplyResult {
  const done = (inverse: BoardOp): BoardApplyResult => ({ rev: 1, cards: [], inverse, conflict: null });
  const find = (id: string) => threads.find((t) => t.id === id)!;
  switch (op.op) {
    case "comment.add": {
      const id = `t${made++}`;
      threads.push({ id, card: op.card, at: op.at, resolved: false, messages: [{ id: "m0", by: "you", at: Date.now(), text: op.text }] });
      return done({ op: "comment.remove", thread: id });
    }
    case "comment.resolve": {
      const t = find(op.thread), was = t.resolved;
      t.resolved = op.resolved;
      return done({ op: "comment.resolve", thread: op.thread, resolved: was });
    }
    case "comment.remove":
      removed.push(find(op.thread));
      threads = threads.filter((t) => t.id !== op.thread);
      return done({ op: "comment.restore", thread: op.thread });
    case "comment.restore":
      threads.push(removed.find((t) => t.id === op.thread)!);
      removed = removed.filter((t) => t.id !== op.thread);
      return done({ op: "comment.remove", thread: op.thread });
    case "comment.reply": {
      find(op.thread).messages.push({ id: `m${made++}`, by: "you", at: Date.now(), text: op.text });
      return done({ op: "comment.retract", thread: op.thread, message: "m", retracted: true });
    }
    default: throw new Error(`unexpected ${op.op}`);
  }
}

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, fn: (p: any) => void) => { listeners.set(event, fn); return () => listeners.delete(event); },
    call: async (method: string, params: any) => {
      calls.push({ method, params: JSON.parse(JSON.stringify(params)) });
      if (method === "canvas.apply") return applyOp(params.op);
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.read") return state(params.bodies);
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(bodies: string[]): BoardState {
  return {
    board: "boards/b.board", rev: 1, tokens: null, broken: null, notices: [], selection: [],
    comments: JSON.parse(JSON.stringify({ threads, removed })),
    doc: BoardSchema.parse({ format: "realm-board/1", cards: JSON.parse(JSON.stringify(cards)) }),
    bodies: bodies.map((id) => ({ id, text: `text of ${id}`, hash: "h" })),
  };
}
const note = (id: string, x: number, y = 0, title = ""): Card => ({ id, kind: "note", file: `cards/${id}.md`, title, x, y, w: 200, h: 100 });

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  calls.length = 0; listeners.clear(); threads = []; removed = []; made = 0;
  localStorage.clear();
  cards = [note("aaaaaa", 0, 0, "Why"), note("bbbbbb", 300, 0, "Plan")];
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

let board = "";
async function open() {
  board = `/space/boards/b${++boards}.board`;
  const store = createAppStore(fakeApi());
  render(
    <StoreContext.Provider value={store}>
      <BoardView spaceId="s1" documentsId="docs1" board={board} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(document.querySelectorAll(".board-card")).toHaveLength(2));
  return store;
}

const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const pointer = (target: Element, type: string, x: number, y: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
/** Where board point (x, y) is on the ground. */
const screenOf = (x: number, y: number): [number, number] => {
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>(".board-layer")!.style.transform)!;
  return [x * Number(m[3]) + Number(m[1]), y * Number(m[3]) + Number(m[2])];
};
const press = (x: number, y: number) => {
  const [sx, sy] = screenOf(x, y);
  const target = document.querySelector(`[data-card="${cards.find((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h)?.id}"]`) ?? ground();
  pointer(target, "pointerdown", sx, sy);
  pointer(ground(), "pointerup", sx, sy);
};
const applied = () => calls.filter((c) => c.method === "canvas.apply").map((c) => c.params.op as BoardOp);
const pins = () => [...document.querySelectorAll<HTMLElement>(".board-pin:not([data-draft])")];
/** An agent answered on the board: the service tells the window, which reads it again. */
const agentAnswers = (thread: string, text: string) => {
  threads.find((t) => t.id === thread)!.messages.push({ id: "a1", by: "Claude", at: Date.now() + 1000, text });
  listeners.get("canvas.changed")?.({ spaceId: "s1", board: "boards/b.board", rev: 2, cards: [threads.find((t) => t.id === thread)!.card], broken: null });
};

describe("placing a comment", () => {
  it("C, then a card, opens a box there with the keyboard in it; Return keeps it where it was put", async () => {
    await open();
    fireEvent.keyDown(ground(), { key: "c", code: "KeyC" });
    expect(ground().dataset.tool).toBe("comment");
    press(40, 30);
    const field = await screen.findByRole("textbox", { name: "Comment" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "Say why first\nthen how" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(applied()).toEqual([]);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(applied()).toEqual([{ op: "comment.add", card: "aaaaaa", at: { x: 40, y: 30 }, text: "Say why first\nthen how" }]));
    await waitFor(() => expect(pins()).toHaveLength(1));
    expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
  });

  it("leaves nothing behind on Escape", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    press(350, 50);
    const field = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.change(field, { target: { value: "never mind" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
    expect(document.querySelector(".board-pin")).toBeNull();
    expect(applied()).toEqual([]);
  });
});

describe("a thread", () => {
  beforeEach(() => {
    threads = [{ id: "t1", card: "aaaaaa", at: { x: 20, y: 20 }, resolved: false, messages: [{ id: "m0", by: "you", at: 1_000, text: "Shorter?" }] }];
  });

  it("an answer not yet read puts a dot on the pin and its row; opening the thread clears it, on this Mac", async () => {
    await open();
    await waitFor(() => expect(pins()).toHaveLength(1));
    expect(pins()[0]!.dataset.unread).toBeUndefined();
    agentAnswers("t1", "Cut it to one line.");
    await waitFor(() => expect(pins()[0]!.dataset.unread).toBe(""));
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1 open, 1 with new answers/ }));
    const list = screen.getByRole("complementary", { name: "Comments" });
    expect(within(list).getByRole("button", { name: /new answer/ })).toBeTruthy();

    fireEvent.click(pins()[0]!);
    const thread = await screen.findByRole("dialog", { name: "Comment on Why" });
    expect(within(thread).getByText("Cut it to one line.")).toBeTruthy();
    await waitFor(() => expect(pins()[0]!.dataset.unread).toBeUndefined());
    expect(within(list).queryByRole("button", { name: /new answer/ })).toBeNull();
    expect(JSON.parse(localStorage.getItem("realm.boards.comments-seen")!)[board].t1).toBeGreaterThan(1_000);
    // Never in the board's file: nothing was sent for reading it.
    expect(applied()).toEqual([]);
  });

  it("resolved, leaves the board and stays in the list under Resolved, where it opens again", async () => {
    await open();
    await waitFor(() => expect(pins()).toHaveLength(1));
    fireEvent.click(pins()[0]!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(pins()).toHaveLength(0));
    expect(applied()).toEqual([{ op: "comment.resolve", thread: "t1", resolved: true }]);
    fireEvent.click(screen.getByRole("button", { name: /^Comments/ }));
    const resolved = screen.getByRole("region", { name: "Resolved" });
    fireEvent.click(within(resolved).getByRole("button", { name: /Why: Shorter\?/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(pins()).toHaveLength(1));
  });

  it("is yours to delete, and ⌘Z brings it back", async () => {
    await open();
    await waitFor(() => expect(pins()).toHaveLength(1));
    fireEvent.click(pins()[0]!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete thread" }));
    await waitFor(() => expect(pins()).toHaveLength(0));
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(pins()).toHaveLength(1));
    expect(applied()).toEqual([{ op: "comment.remove", thread: "t1" }, { op: "comment.restore", thread: "t1" }]);
  });

  it("an agent's thread can be answered but not deleted", async () => {
    threads[0]!.messages[0]!.by = "Claude";
    await open();
    await waitFor(() => expect(pins()).toHaveLength(1));
    fireEvent.click(pins()[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Delete thread" })).toBeNull();
    const reply = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(reply, { target: { value: "Yes" } });
    fireEvent.keyDown(reply, { key: "Enter" });
    await waitFor(() => expect(applied()).toEqual([{ op: "comment.reply", thread: "t1", text: "Yes" }]));
  });

  it("is put in the prompter of the session beside the board, to send or not; nothing is sent for you", async () => {
    const store = await open();
    expect(screen.queryByRole("button", { name: /^Ask/ })).toBeNull();
    const item = (id: string, kind: Item["kind"], refId: string) => ({ id, spaceId: "s1", kind, refId, title: id }) as Item;
    act(() => store.setState({
      items: [item("chat", "session", "sa"), item("doc", "documents", "docs1")],
      layout: { type: "split", id: "r", dir: "row", sizes: [0.5, 0.5], children: [{ type: "leaf", id: "1", itemId: "chat" }, { type: "leaf", id: "2", itemId: "doc" }] } as Layout,
    }));
    fireEvent.click(pins()[0]!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Ask/ }));
    const about = store.getState().drafts.sa!;
    expect(about).toContain("boards/b.board");
    expect(about).toContain("Shorter?");
    act(() => store.setState({ drafts: {} }));
    fireEvent.click(screen.getByRole("button", { name: /^Comments/ }));
    fireEvent.click(within(screen.getByRole("complementary", { name: "Comments" })).getByRole("button", { name: /^Ask/ }));
    expect(store.getState().drafts.sa).toBe(about);
    expect(applied()).toEqual([]);
  });

  it("is listed in a sentence that says how to add one, when there are none", async () => {
    threads = [];
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Comments/ }));
    expect(screen.getByText(/Press C, then a card or an element in a screen/)).toBeTruthy();
  });
});
