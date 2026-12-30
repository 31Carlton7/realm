import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState } from "@realm/contracts";

/* A board service in miniature: it applies each op to `cards` and answers with the op that takes it back. */
type Card = { id: string; kind: string; file?: string; title?: string; x: number; y: number; w: number; h: number; z?: number; rev?: number };
let cards: Card[] = [];
let bin: Card[] = [];
let broken: BoardState["broken"] = null;
let refuse: string | null = null;
let made = 0;
const calls: { method: string; params: any }[] = [];
const listeners = new Map<string, (p: any) => void>();

function applyOp(op: BoardOp): BoardApplyResult {
  const done = (ids: string[], inverse: BoardOp): BoardApplyResult => ({ rev: 1, cards: ids, inverse, conflict: null });
  switch (op.op) {
    case "card.set": {
      const c = cards.find((x) => x.id === op.id);
      if (!c || op.id === refuse) throw new Error(`no card ${op.id} on this board`);
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(op.fields)) before[k] = (c as Record<string, unknown>)[k];
      Object.assign(c, op.fields);
      c.rev = (c.rev ?? 1) + 1;
      return done([op.id], { op: "card.set", id: op.id, fields: before });
    }
    case "card.remove":
      bin.push(...cards.filter((c) => op.ids.includes(c.id)));
      cards = cards.filter((c) => !op.ids.includes(c.id));
      return done(op.ids, { op: "card.restore", ids: op.ids });
    case "card.restore":
      cards.push(...bin.filter((c) => op.ids.includes(c.id)));
      bin = bin.filter((c) => !op.ids.includes(c.id));
      return done(op.ids, { op: "card.remove", ids: op.ids });
    case "card.add": {
      const ids = op.cards.map((n) => { const id = `f0000${made++}`; cards.push({ ...(n.card as Card), id }); return id; });
      return done(ids, { op: "card.remove", ids });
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
    board: "boards/b.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards: JSON.parse(JSON.stringify(cards)) }),
    bodies: bodies.map((id) => ({ id, text: `text of ${id}`, hash: "h" })),
  };
}
const note = (id: string, x: number, y = 0): Card => ({ id, kind: "note", file: `cards/${id}.md`, x, y, w: 200, h: 100 });

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  calls.length = 0; listeners.clear(); bin = []; broken = null; refuse = null; made = 0;
  // Two notes side by side fit an 800 × 600 ground at 100%, so a pixel is a board unit.
  cards = [note("aaaaaa", 0), note("bbbbbb", 300), note("cccccc", 0, 200)];
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

async function open() {
  const store = createAppStore(fakeApi());
  render(
    <StoreContext.Provider value={store}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/b${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(document.querySelectorAll(".board-card")).toHaveLength(3));
  const layer = document.querySelector<HTMLElement>(".board-layer")!;
  expect(layer.style.transform).toMatch(/scale\(1\)/);
  return store;
}

const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const face = (id: string) => document.querySelector(`[data-card="${id}"] .board-face`)!;
const handle = (id: string, corner: string) => document.querySelector(`[data-handle="${corner}"][data-card="${id}"]`)!;
/** jsdom implements no PointerEvent; a MouseEvent under its name carries the fields React reads. */
const pointer = (target: Element, type: string, x: number, y: number, init: MouseEventInit = {}) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...init }));
const click = (target: Element, x = 10, y = 10, init: MouseEventInit = {}) => {
  pointer(target, "pointerdown", x, y, init);
  pointer(ground(), "pointerup", x, y, init);
};
function drag(target: Element, from: [number, number], to: [number, number], init: MouseEventInit = {}) {
  pointer(target, "pointerdown", from[0], from[1], init);
  pointer(ground(), "pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, init);
  pointer(ground(), "pointermove", to[0], to[1], init);
  pointer(ground(), "pointerup", to[0], to[1], init);
}
const key = (k: string, code: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(ground(), { key: k, code, ...init });

const selectedIds = () => [...document.querySelectorAll<HTMLElement>(".board-sel")].map((el) => el.dataset.sel);
const labelled = () => [...document.querySelectorAll<HTMLElement>(".board-card[data-selected]")].map((el) => el.dataset.card);
const applied = () => calls.filter((c) => c.method === "canvas.apply").map((c) => c.params.op as BoardOp);
const told = () => calls.filter((c) => c.method === "canvas.select").map((c) => c.params.cards as string[]);
const at = (id: string) => { const c = cards.find((x) => x.id === id)!; return { x: c.x, y: c.y, w: c.w, h: c.h }; };

describe("selecting cards", () => {
  it("a click chooses a card, ⇧-click adds and takes away, and a click on the ground clears", async () => {
    await open();
    click(face("aaaaaa"));
    expect(selectedIds()).toEqual(["aaaaaa"]);
    expect(labelled()).toEqual(["aaaaaa"]);
    expect(document.querySelectorAll('[data-sel="aaaaaa"] [data-handle]')).toHaveLength(4);
    click(face("bbbbbb"), 10, 10, { shiftKey: true });
    expect(selectedIds()).toEqual(["aaaaaa", "bbbbbb"]);
    click(face("aaaaaa"), 10, 10, { shiftKey: true });
    expect(selectedIds()).toEqual(["bbbbbb"]);
    click(ground(), 700, 500);
    expect(selectedIds()).toEqual([]);
    await waitFor(() => expect(told()).toEqual([["aaaaaa"], ["aaaaaa", "bbbbbb"], ["bbbbbb"], []]));
  });

  it("a box drawn on the ground chooses what it touches, and the server hears it once, when it lifts", async () => {
    await open();
    pointer(ground(), "pointerdown", 790, 590);
    for (const [x, y] of [[600, 400], [400, 250], [150, 50]]) pointer(ground(), "pointermove", x!, y!);
    expect(document.querySelector(".board-marquee")).not.toBeNull();
    expect(told()).toEqual([]);
    pointer(ground(), "pointerup", 150, 50);
    expect(document.querySelector(".board-marquee")).toBeNull();
    // The layer sits at the fit's offset, so the box's numbers are read back through it.
    await waitFor(() => expect(told()).toHaveLength(1));
    expect(new Set(told()[0])).toEqual(new Set(selectedIds()));
    expect(selectedIds().length).toBeGreaterThan(0);
  });

  it("⌘A takes every card and Escape lets them go", async () => {
    await open();
    key("a", "KeyA", { metaKey: true });
    expect(selectedIds()).toEqual(["aaaaaa", "bbbbbb", "cccccc"]);
    key("Escape", "Escape");
    expect(selectedIds()).toEqual([]);
  });
});

describe("moving and sizing", () => {
  it("a drag moves every chosen card, and one card.set each goes out when it lifts", async () => {
    await open();
    click(face("aaaaaa"));
    click(face("bbbbbb"), 10, 10, { shiftKey: true });
    drag(face("aaaaaa"), [10, 10], [50, 30]);
    await waitFor(() => expect(applied()).toHaveLength(2));
    expect(applied()).toEqual([
      { op: "card.set", id: "aaaaaa", fields: { x: 40, y: 20 } },
      { op: "card.set", id: "bbbbbb", fields: { x: 340, y: 20 } },
    ]);
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-card="bbbbbb"]')!.style.left).toBe("340px"));
  });

  it("the card follows the pointer before anything is sent, and Escape puts it back with nothing sent", async () => {
    await open();
    pointer(face("aaaaaa"), "pointerdown", 10, 10);
    pointer(ground(), "pointermove", 60, 10);
    expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("50px");
    expect(applied()).toEqual([]);
    key("Escape", "Escape");
    expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("0px");
    pointer(ground(), "pointerup", 60, 10);
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toEqual([]);
    expect(selectedIds()).toEqual(["aaaaaa"]);
  });

  it("a card taken far past the culling edge stays mounted while it is held", async () => {
    await open();
    pointer(face("aaaaaa"), "pointerdown", 10, 10);
    pointer(ground(), "pointermove", 6000, 10);
    expect(document.querySelector('[data-card="aaaaaa"]')).not.toBeNull();
    pointer(ground(), "pointerup", 6000, 10);
    await waitFor(() => expect(cards.find((c) => c.id === "aaaaaa")!.x).toBe(5990));
  });

  it("a corner sizes the card, never under the least side", async () => {
    await open();
    click(face("aaaaaa"));
    drag(handle("aaaaaa", "br"), [200, 100], [260, 140]);
    await waitFor(() => expect(applied()).toEqual([{ op: "card.set", id: "aaaaaa", fields: { w: 260, h: 140 } }]));
    drag(handle("aaaaaa", "tl"), [0, 0], [900, 900]);
    await waitFor(() => expect(at("aaaaaa")).toEqual({ x: 212, y: 92, w: 48, h: 48 }));
  });

  it("the arrows move by one, ⇧ by ten, and a held run is one change when let go", async () => {
    await open();
    click(face("aaaaaa"));
    key("ArrowRight", "ArrowRight");
    key("ArrowRight", "ArrowRight");
    key("ArrowDown", "ArrowDown", { shiftKey: true });
    expect(applied()).toEqual([]);
    fireEvent.keyUp(ground(), { key: "ArrowDown", code: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(applied()).toEqual([{ op: "card.set", id: "aaaaaa", fields: { x: 2, y: 10 } }]));
  });

  it("a drag whose pointer capture is lost, or whose window goes to the back, ends as Escape ends it", async () => {
    await open();
    pointer(face("aaaaaa"), "pointerdown", 10, 10);
    pointer(ground(), "pointermove", 60, 10);
    expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("50px");
    fireEvent(ground(), new MouseEvent("lostpointercapture", { bubbles: true }));
    expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("0px");
    pointer(ground(), "pointerup", 60, 10);
    pointer(face("aaaaaa"), "pointerdown", 10, 10);
    pointer(ground(), "pointermove", 60, 10);
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("0px");
    pointer(ground(), "pointerup", 60, 10);
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toEqual([]);
  });

  it("a refused move puts the card back and says why", async () => {
    const store = await open();
    refuse = "aaaaaa";
    drag(face("aaaaaa"), [10, 10], [60, 10]);
    await waitFor(() => expect(store.getState().toasts.map((t) => JSON.stringify(t)).join(" ")).toContain("no card aaaaaa on this board"));
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')!.style.left).toBe("0px"));
  });
});

describe("copying, removing and ordering", () => {
  it("⌘D copies the chosen card beside it with its text, and chooses the copy", async () => {
    await open();
    click(face("aaaaaa"));
    key("d", "KeyD", { metaKey: true });
    await waitFor(() => expect(applied()).toHaveLength(1));
    expect(applied()[0]).toMatchObject({ op: "card.add", cards: [{ card: { kind: "note", x: 232, y: 0, w: 200, h: 100 }, body: "text of aaaaaa" }] });
    await waitFor(() => expect(selectedIds()).toEqual(["f00000"]));
  });

  it("Backspace sends the chosen cards to the bin, and the menu orders and removes", async () => {
    await open();
    click(face("aaaaaa"));
    key("Backspace", "Backspace");
    await waitFor(() => expect(applied()).toEqual([{ op: "card.remove", ids: ["aaaaaa"] }]));
    await waitFor(() => expect(document.querySelector('[data-card="aaaaaa"]')).toBeNull());
    fireEvent.contextMenu(face("bbbbbb"), { clientX: 20, clientY: 20 });
    expect(selectedIds()).toEqual(["bbbbbb"]);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent?.replace(/⌘D|⌫/, "").trim())).toEqual(["Duplicate", "Section from selection", "Bring to front", "Send to back", "Remove"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Bring to front/ }));
    await waitFor(() => expect(applied().at(-1)).toEqual({ op: "card.set", id: "bbbbbb", fields: { z: 1 } }));
  });
});

describe("undo", () => {
  it("⌘Z sends back the inverse of a whole drag of two cards, and ⇧⌘Z does it again", async () => {
    await open();
    key("a", "KeyA", { metaKey: true });
    click(face("cccccc"), 10, 10, { shiftKey: true });
    drag(face("aaaaaa"), [10, 10], [30, 50]);
    await waitFor(() => expect(applied()).toHaveLength(2));
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(applied()).toHaveLength(4));
    expect(applied().slice(2)).toEqual([
      { op: "card.set", id: "bbbbbb", fields: { x: 300, y: 0 } },
      { op: "card.set", id: "aaaaaa", fields: { x: 0, y: 0 } },
    ]);
    expect([at("aaaaaa"), at("bbbbbb")]).toEqual([{ x: 0, y: 0, w: 200, h: 100 }, { x: 300, y: 0, w: 200, h: 100 }]);
    key("z", "KeyZ", { metaKey: true, shiftKey: true });
    await waitFor(() => expect(applied()).toHaveLength(6));
    expect([at("aaaaaa"), at("bbbbbb")]).toEqual([{ x: 20, y: 40, w: 200, h: 100 }, { x: 320, y: 40, w: 200, h: 100 }]);
  });

  it("takes back a removal and a copy", async () => {
    await open();
    click(face("aaaaaa"));
    key("Delete", "Delete");
    await waitFor(() => expect(document.querySelector('[data-card="aaaaaa"]')).toBeNull());
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(applied().at(-1)).toEqual({ op: "card.restore", ids: ["aaaaaa"] }));
    await waitFor(() => expect(document.querySelector('[data-card="aaaaaa"]')).not.toBeNull());
  });

  it("never takes back an agent's change: ⌘Z after an agent moved a card undoes the person's own", async () => {
    await open();
    click(face("aaaaaa"));
    drag(face("aaaaaa"), [10, 10], [20, 10]);
    await waitFor(() => expect(at("aaaaaa").x).toBe(10));
    // An agent moves another card, as canvas.apply from its tools would, and every window hears of it.
    cards.find((c) => c.id === "bbbbbb")!.x = 999;
    act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", rev: 3, cards: ["bbbbbb"], broken: null }));
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-card="bbbbbb"]')?.style.left).toBe("999px"));
    const before = applied().length;
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(applied()).toHaveLength(before + 1));
    expect(applied().at(-1)).toEqual({ op: "card.set", id: "aaaaaa", fields: { x: 0 } });
    expect(at("bbbbbb").x).toBe(999);
    key("z", "KeyZ", { metaKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toHaveLength(before + 1);
  });

  it("never takes back an agent's change to the same card: ⌘Z after an agent moved it leaves it there", async () => {
    await open();
    drag(face("aaaaaa"), [10, 10], [20, 10]);
    await waitFor(() => expect(at("aaaaaa").x).toBe(10));
    const agent = cards.find((c) => c.id === "aaaaaa")!;
    agent.x = 999;
    agent.rev = (agent.rev ?? 1) + 1;
    act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", rev: 3, cards: ["aaaaaa"], broken: null }));
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-card="aaaaaa"]')?.style.left).toBe("999px"));
    const before = applied().length;
    key("z", "KeyZ", { metaKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toHaveLength(before);
    expect(at("aaaaaa").x).toBe(999);
  });
});

describe("keys in a text field", () => {
  const field = () => {
    const input = document.createElement("input");
    document.querySelector(".board-pane")!.append(input);
    return input;
  };
  const moved = async () => {
    await open();
    drag(face("aaaaaa"), [10, 10], [60, 10]);
    await waitFor(() => expect(at("aaaaaa").x).toBe(50));
    return applied().length;
  };

  it("⌘Z typed in a field on the board is the field's", async () => {
    const before = await moved();
    fireEvent.keyDown(field(), { key: "z", code: "KeyZ", metaKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toHaveLength(before);
  });

  it("⌘Z with the pointer resting on a field on the board is the field's", async () => {
    const before = await moved();
    fireEvent.pointerOver(field());
    key("z", "KeyZ", { metaKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toHaveLength(before);
    // Moved off it, onto the board, ⌘Z is the board's again.
    fireEvent.pointerOver(face("bbbbbb"));
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(applied()).toHaveLength(before + 1));
  });

  it("a field elsewhere in the window under the pointer, such as the chat box, leaves ⌘Z the board's", async () => {
    const before = await moved();
    const chat = document.createElement("textarea");
    document.body.append(chat);
    fireEvent.pointerOver(chat);
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(applied()).toHaveLength(before + 1));
    chat.remove();
  });
});

describe("a read-only board", () => {
  it("can be chosen from and nothing else: no corners, no moves, no keys that change it, no menu", async () => {
    broken = { file: "board.json", line: 3, message: "Unexpected token" };
    await open();
    click(face("aaaaaa"));
    expect(selectedIds()).toEqual(["aaaaaa"]);
    expect(document.querySelectorAll("[data-handle]")).toHaveLength(0);
    drag(face("aaaaaa"), [10, 10], [60, 10]);
    for (const [k, code, init] of [["Backspace", "Backspace", {}], ["d", "KeyD", { metaKey: true }], ["ArrowRight", "ArrowRight", {}], ["z", "KeyZ", { metaKey: true }]] as const) key(k, code, init);
    fireEvent.keyUp(ground(), { key: "ArrowRight", code: "ArrowRight" });
    fireEvent.contextMenu(face("aaaaaa"), { clientX: 20, clientY: 20 });
    await new Promise((r) => setTimeout(r, 20));
    expect(applied()).toEqual([]);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
