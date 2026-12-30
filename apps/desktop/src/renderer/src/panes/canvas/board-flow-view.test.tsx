import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState } from "@realm/contracts";

/* A board service in miniature: it applies each op to `cards` and answers with the op that takes it back. */
type Card = { id: string; kind: string; file?: string; title?: string; x: number; y: number; w: number; h: number; z?: number; rev?: number; of?: string };
let cards: Card[] = [];
let sections: { id: string; name: string; x: number; y: number; w: number; h: number }[] = [];
let arrows: { id: string; from: string; to: string; label?: string }[] = [];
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
    case "section.add":
      sections.push(...op.sections.map((s) => ({ ...s, id: s.id! })));
      return done([], { op: "section.remove", ids: op.sections.map((s) => s.id!) });
    case "section.set": {
      const s = sections.find((x) => x.id === op.id)!;
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(op.fields)) before[k] = (s as Record<string, unknown>)[k];
      Object.assign(s, op.fields);
      return done([], { op: "section.set", id: op.id, fields: before });
    }
    case "section.remove": {
      const gone = sections.filter((s) => op.ids.includes(s.id));
      sections = sections.filter((s) => !op.ids.includes(s.id));
      return done([], { op: "section.add", sections: gone });
    }
    case "arrow.add":
      arrows.push(...op.arrows.map((a) => ({ ...a, id: a.id! })));
      return done([], { op: "arrow.remove", ids: op.arrows.map((a) => a.id!) });
    case "arrow.set": {
      const a = arrows.find((x) => x.id === op.id)!;
      const was = a.label ?? "";
      a.label = op.label;
      return done([], { op: "arrow.set", id: op.id, label: was });
    }
    case "arrow.remove": {
      const gone = arrows.filter((a) => op.ids.includes(a.id));
      arrows = arrows.filter((a) => !op.ids.includes(a.id));
      return done([], { op: "arrow.add", arrows: gone });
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
    doc: BoardSchema.parse({ format: "realm-board/1", cards: JSON.parse(JSON.stringify(cards)), sections: JSON.parse(JSON.stringify(sections)), arrows: JSON.parse(JSON.stringify(arrows)) }),
    bodies: bodies.map((id) => ({ id, text: `text of ${id}`, hash: "h" })),
  };
}
const note = (id: string, x: number, y = 0): Card => ({ id, kind: "note", file: `cards/${id}.md`, x, y, w: 200, h: 100 });

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  calls.length = 0; listeners.clear(); bin = []; sections = []; arrows = []; broken = null; refuse = null; made = 0;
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

const applied = () => calls.filter((c) => c.method === "canvas.apply").map((c) => c.params.op as BoardOp);
const at = (id: string) => { const c = cards.find((x) => x.id === id)!; return { x: c.x, y: c.y }; };
/** Where board point (x, y) is on the ground: the layer's own translate, at 100%. */
const screenOf = (x: number, y: number): [number, number] => {
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(document.querySelector<HTMLElement>(".board-layer")!.style.transform)!;
  return [x + Number(m[1]), y + Number(m[2])];
};
const section = (id: string) => document.querySelector<HTMLElement>(`[data-section="${id}"].board-section`)!;
const tool = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("sections", () => {
  it("drawn with the tool, take a name typed in place, in one write each", async () => {
    await open();
    tool("Section");
    expect(ground().dataset.tool).toBe("section");
    drag(ground(), screenOf(-40, -40), screenOf(560, 160));
    await waitFor(() => expect(applied().at(-1)).toMatchObject({ op: "section.add", sections: [{ name: "", x: -40, y: -40, w: 600, h: 200 }] }));
    const field = await screen.findByRole("textbox", { name: "Section name" });
    fireEvent.change(field, { target: { value: "Sign in" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(applied().at(-1)).toEqual({ op: "section.set", id: sections[0]!.id, fields: { name: "Sign in" } }));
    await waitFor(() => expect(section(sections[0]!.id).textContent).toBe("Sign in"));
    expect(ground().dataset.tool).toBe("select");
  });

  it("moves the cards more than half inside it with it, and one ⌘Z puts all of them back", async () => {
    sections = [{ id: "5ec7a0", name: "Top", x: -20, y: -20, w: 560, h: 150 }];
    await open();
    await waitFor(() => expect(section("5ec7a0")).toBeTruthy());
    const name = section("5ec7a0").querySelector("[data-section-name]")!;
    const [sx, sy] = screenOf(-20, -30);
    drag(name, [sx, sy], [sx + 50, sy + 30]);
    await waitFor(() => expect(sections[0]).toMatchObject({ x: 30, y: 10 }));
    await waitFor(() => expect(at("aaaaaa")).toEqual({ x: 50, y: 30 }));
    expect(at("bbbbbb")).toEqual({ x: 350, y: 30 });
    expect(at("cccccc")).toEqual({ x: 0, y: 200 });
    key("z", "KeyZ", { metaKey: true });
    await waitFor(() => expect(sections[0]).toMatchObject({ x: -20, y: -20 }));
    await waitFor(() => expect(at("aaaaaa")).toEqual({ x: 0, y: 0 }));
    expect(at("bbbbbb")).toEqual({ x: 300, y: 0 });
  });

  it("are chosen by Tab, moved by the arrow keys, and removed by Delete without their cards", async () => {
    sections = [{ id: "5ec7a0", name: "Top", x: -20, y: -20, w: 560, h: 150 }];
    await open();
    await waitFor(() => expect(section("5ec7a0")).toBeTruthy());
    act(() => section("5ec7a0").focus());
    expect(section("5ec7a0").dataset.chosen).toBe("true");
    fireEvent.keyDown(section("5ec7a0"), { key: "ArrowRight", code: "ArrowRight", shiftKey: true });
    fireEvent.keyUp(section("5ec7a0"), { key: "ArrowRight", code: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(sections[0]).toMatchObject({ x: -10 }));
    await waitFor(() => expect(at("aaaaaa")).toEqual({ x: 10, y: 0 }));
    fireEvent.keyDown(section("5ec7a0"), { key: "Delete", code: "Delete" });
    await waitFor(() => expect(sections).toEqual([]));
    expect(cards).toHaveLength(3);
  });

  it("is drawn round the chosen cards from the card menu", async () => {
    await open();
    click(face("aaaaaa"));
    click(face("bbbbbb"), 10, 10, { shiftKey: true });
    fireEvent.contextMenu(face("bbbbbb"), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Section from selection" }));
    await waitFor(() => expect(applied().at(-1)).toMatchObject({ op: "section.add", sections: [{ x: -48, y: -48, w: 596, h: 196 }] }));
  });
});

describe("arrows", () => {
  it("are drawn from one card to another, chosen near their line, labelled, and removed", async () => {
    await open();
    tool("Arrow");
    drag(face("aaaaaa"), screenOf(100, 50), screenOf(400, 50));
    await waitFor(() => expect(applied().at(-1)).toMatchObject({ op: "arrow.add", arrows: [{ from: "aaaaaa", to: "bbbbbb" }] }));
    await waitFor(() => expect(document.querySelector(`[data-arrow="${arrows[0]!.id}"]`)).toBeTruthy());
    expect(document.querySelector(".board-arrow-line")!.getAttribute("d")).toMatch(/^M/);
    // A press on the ground just under the line, between the two cards.
    const [x, y] = screenOf(250, 53);
    pointer(ground(), "pointerdown", x, y);
    pointer(ground(), "pointerup", x, y);
    await waitFor(() => expect(document.querySelector<HTMLElement>(`[data-arrow="${arrows[0]!.id}"]`)!.dataset.chosen).toBe(""));
    fireEvent.doubleClick(ground(), { clientX: x, clientY: y });
    const field = await screen.findByRole("textbox", { name: "Arrow label" });
    fireEvent.change(field, { target: { value: "Signed in" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(arrows[0]!.label).toBe("Signed in"));
    await waitFor(() => expect(document.querySelector(".board-arrow-label")!.textContent).toBe("Signed in"));
    key("Backspace", "Backspace");
    await waitFor(() => expect(arrows).toEqual([]));
    expect(cards).toHaveLength(3);
  });

  it("a label wider than its line's straight run stands aside", async () => {
    arrows = [{ id: "a00001", from: "aaaaaa", to: "bbbbbb", label: "Send code" }];
    // The run between the two notes is 80 pixels: a 76 pixel label leaves some of the line showing, an 84 pixel one would cover it.
    const wide = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(76);
    try {
      await open();
      const label = await waitFor(() => document.querySelector<HTMLElement>(".board-arrow-label")!);
      expect(label.hasAttribute("data-cramped")).toBe(false);
      wide.mockReturnValue(84);
      const [x, y] = screenOf(250, 53);
      click(ground(), x, y);
      await waitFor(() => expect(document.querySelector('[data-arrow="a00001"]')!.hasAttribute("data-chosen")).toBe(true));
      expect(document.querySelector(".board-arrow-label")!.hasAttribute("data-cramped")).toBe(true);
    } finally {
      wide.mockRestore();
    }
  });

  it("never joins a card to itself", async () => {
    await open();
    tool("Arrow");
    drag(face("aaaaaa"), screenOf(20, 50), screenOf(80, 50));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(applied().filter((op) => op.op === "arrow.add")).toEqual([]);
  });
});

it("Duplicate as variant copies a screen to its right as its next letter, naming the card it is of", async () => {
  cards = [{ id: "aaaaaa", kind: "screen", file: "cards/aaaaaa.html", title: "Sign in", x: 0, y: 0, w: 200, h: 100 }];
  const store = createAppStore(fakeApi());
  render(<StoreContext.Provider value={store}><BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/v${++boards}.board`} path="boards/b.board" /></StoreContext.Provider>);
  await waitFor(() => expect(document.querySelectorAll(".board-card")).toHaveLength(1));
  click(document.querySelector('[data-card="aaaaaa"]')!.lastElementChild!);
  fireEvent.contextMenu(document.querySelector('[data-card="aaaaaa"]')!.lastElementChild!, { clientX: 20, clientY: 20 });
  fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate as variant" }));
  await waitFor(() => expect(applied().at(-1)).toMatchObject({ op: "card.add", cards: [{ card: { title: "Sign in B", of: "aaaaaa", x: 232, y: 0 }, body: "text of aaaaaa" }] }));
});
