import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardState, type DesignElement } from "@realm/contracts";

/* The server in miniature: one note, and every ask it is handed. `held` keeps an ask on its way. */
const cards = [{ id: "a00001", kind: "note", file: "cards/plan.md", title: "Plan", x: 0, y: 40, w: 300, h: 176 }];
const asks: any[] = [];
let held: Promise<void> | null = null;
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: any) => {
      if (method === "canvas.read") return state();
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.ask") { asks.push(params); if (held) await held; return { ok: true }; }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));
/* Whose tab the board is in: the layout's business, read by `useBoardOwner`, stood in for here. */
let owner: { id: string; title: string } | null = { id: "owner1", title: "Board work" };
vi.mock("./board-ask", async (real) => ({ ...(await real<typeof import("./board-ask")>()), useBoardOwner: () => owner }));

import { BoardView } from "./BoardView";
import { BoardAsk, askPlace, boardAsk, ASK_EDGE, ASK_TOOLS, type AskTarget } from "./board-ask";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(): BoardState {
  return {
    board: "boards/b.board", rev: 1, comments: { threads: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }), bodies: [{ id: "a00001", text: "# Plan\n", hash: "h0" }],
  };
}

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  asks.length = 0;
  held = null;
  owner = { id: "owner1", title: "Board work" };
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const box = () => document.querySelector<HTMLFormElement>(".board-ask");
const field = () => box()?.querySelector<HTMLTextAreaElement>(".board-ask-in") ?? null;

async function openWithNoteChosen() {
  render(
    <StoreContext.Provider value={createAppStore(fakeApi())}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/a${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(document.querySelector('[data-card="a00001"]')).not.toBeNull());
  const face = document.querySelector<HTMLElement>('[data-card="a00001"] .board-face')!;
  fireEvent(face, new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 60 }));
  fireEvent(ground(), new MouseEvent("pointerup", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 60 }));
  await waitFor(() => expect(box()).not.toBeNull());
}

describe("the Ask box on a board", () => {
  it("opens under the one card chosen, and sends the words to the session whose tab the board is in", async () => {
    await openWithNoteChosen();
    expect(field()!.placeholder).toBe("Ask about Plan");
    fireEvent.change(field()!, { target: { value: "Make this shorter" } });
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(asks).toHaveLength(1));
    expect(asks[0]).toMatchObject({ spaceId: "s1", sessionId: "owner1", card: "a00001", prompt: "Make this shorter" });
    expect(asks[0].element).toBeUndefined();
    await waitFor(() => expect(screen.getByText("Sent to Board work.")).toBeTruthy());
    expect(field()!.value).toBe("");
  });

  it("holds a second send while the first is still going, and sends nothing twice", async () => {
    await openWithNoteChosen();
    let let_go!: () => void;
    held = new Promise((r) => { let_go = r; });
    fireEvent.change(field()!, { target: { value: "First" } });
    fireEvent.keyDown(field()!, { key: "Enter" });
    await waitFor(() => expect(asks).toHaveLength(1));
    fireEvent.keyDown(field()!, { key: "Enter" });
    fireEvent.submit(box()!);
    expect(screen.getByText("The last ask is still being sent. This one waits here.")).toBeTruthy();
    expect(asks).toHaveLength(1);
    await act(async () => { let_go(); await held; });
    expect(asks).toHaveLength(1);
  });

  it("says so when no session is beside the board, and offers a new one instead of a field", async () => {
    owner = null;
    await openWithNoteChosen();
    expect(field()).toBeNull();
    expect(screen.getByText("No session is beside this board, so there is nobody to ask.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New session" })).toBeTruthy();
  });

  it("closes on Escape and keeps the card chosen; the board's keys never fire from inside it", async () => {
    await openWithNoteChosen();
    fireEvent.change(field()!, { target: { value: "x" } });
    // Backspace and ⌘A are the board's remove and select-all; typed here they are the field's.
    fireEvent.keyDown(field()!, { key: "Backspace" });
    fireEvent.keyDown(field()!, { key: "a", metaKey: true });
    expect(document.querySelectorAll(".board-sel")).toHaveLength(1);
    fireEvent.keyDown(field()!, { key: "Escape" });
    expect(box()).toBeNull();
    expect(document.querySelector('.board-sel[data-sel="a00001"]')).not.toBeNull();
  });

  it("keeps a draft for its card while the selection is elsewhere", async () => {
    await openWithNoteChosen();
    fireEvent.change(field()!, { target: { value: "Half a thought" } });
    fireEvent(ground(), new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 900, clientY: 700 }));
    fireEvent(ground(), new MouseEvent("pointerup", { bubbles: true, cancelable: true, button: 0, clientX: 900, clientY: 700 }));
    await waitFor(() => expect(box()).toBeNull());
    const face = document.querySelector<HTMLElement>('[data-card="a00001"] .board-face')!;
    fireEvent(face, new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 60 }));
    fireEvent(ground(), new MouseEvent("pointerup", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 60 }));
    await waitFor(() => expect(field()!.value).toBe("Half a thought"));
  });

  it("gives no box while a note is typed in, so the keyboard stays in the note", async () => {
    await openWithNoteChosen();
    fireEvent.doubleClick(ground());
    await waitFor(() => expect(document.querySelector(".board-note-edit")).not.toBeNull());
    expect(box()).toBeNull();
  });
});

describe("an ask about an element", () => {
  const element = { selector: "#go", tag: "button", url: "", text: "Save", rect: { x: 0, y: 0, w: 10, h: 10 } } as unknown as DesignElement;
  const target: AskTarget = { card: "e00001", name: "Button", element };

  it("carries the element, and names only the owner's session", () => {
    const sent = boardAsk({ spaceId: "s1", board: "/b.board" }, { id: "owner1" }, target, "Bigger");
    expect(sent).toEqual({ spaceId: "s1", board: "/b.board", sessionId: "owner1", card: "e00001", prompt: "Bigger", element });
  });

  it("names the element in its chip and placeholder", () => {
    render(<BoardAsk target={target} anchor={{ x: 40, y: 40, w: 100, h: 30 }} ground={{ w: 1000, h: 800 }} owner={{ id: "o", title: "T" }}
      onSend={async () => {}} onNewSession={() => {}} onClose={() => {}} />);
    expect(field()!.placeholder).toBe("Ask about Button");
    expect(box()!.querySelector(".board-ask-target")!.textContent).toBe("Button");
  });
});

describe("where the box goes", () => {
  const size = { w: 360, h: 84 };
  const ground = { w: 1000, h: 800 };
  it("sits under what it is about, its left edge on the anchor's", () => {
    expect(askPlace({ x: 100, y: 100, w: 200, h: 100 }, size, ground)).toEqual({ x: 100, y: 210, above: false });
  });
  it("flips above when the foot has no room before the tool pill", () => {
    const at = askPlace({ x: 100, y: 500, w: 200, h: 200 }, size, ground);
    expect(at.above).toBe(true);
    expect(at.y + size.h).toBeLessThanOrEqual(500);
  });
  it("stays inside the pane's edges and clear of the pill", () => {
    expect(askPlace({ x: 900, y: 10, w: 50, h: 50 }, size, ground).x).toBe(ground.w - size.w - ASK_EDGE);
    expect(askPlace({ x: -300, y: 10, w: 50, h: 50 }, size, ground).x).toBe(ASK_EDGE);
    const tall = askPlace({ x: 10, y: 20, w: 50, h: 760 }, size, ground);
    expect(tall.y + size.h).toBeLessThanOrEqual(ground.h - ASK_TOOLS);
  });
});
