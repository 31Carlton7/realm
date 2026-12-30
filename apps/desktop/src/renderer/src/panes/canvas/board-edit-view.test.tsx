import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState, type BrowserInspection } from "@realm/contracts";

/* The server in miniature: two screens, and what each `canvas.apply` answers. */
const cards = [0, 1].map((i) => ({ id: `e0000${i}`, kind: "screen", file: `cards/e0000${i}.html`, title: `Screen ${i}`, x: i * 200, y: 40, w: 160, h: 300 }));
const applied: BoardOp[] = [];
let answer: (op: BoardOp) => Partial<BoardApplyResult> = () => ({});

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string, params: any) => {
      if (method === "canvas.read") return state(params.bodies);
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.cardPage") return { url: `http://k${params.card.replace(/\W/g, "")}.agent-view.localhost:1/`, origin: "" };
      if (method === "canvas.cardPicture") throw new Error("no window");
      if (method === "apps.release") return { ok: true };
      if (method === "canvas.apply") {
        applied.push(params.op);
        return { rev: 2, cards: [params.op.id], inverse: null, conflict: null, ...answer(params.op) };
      }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(bodies: string[]): BoardState {
  return {
    board: "boards/b.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }),
    bodies: bodies.map((id) => ({ id, text: "<button>Save</button>", hash: "h1" })),
  };
}

const inspection: BrowserInspection = {
  parents: ["body"], source: null, leaf: true,
  styles: {
    type: { family: "system-ui", size: "15px", weight: "600", leading: "20px", tracking: "0px", align: "center" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(10, 132, 255)" },
    spacing: { padding: "0px", margin: "0px" },
    shape: { radius: "12px", border: Array(4).fill("0px none rgb(0, 0, 0)") as BrowserInspection["styles"]["shape"]["border"], opacity: "1", shadow: "none" },
  },
};
const RECT = { x: 16, y: 120, w: 128, h: 60 };
const pickMessage = (clicks = 1) => ({ type: "realm-card:pick", clicks, selector: "#go", tag: "button", rect: RECT, text: "Save", inspection });

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  applied.length = 0;
  answer = () => ({});
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

const frameOf = (i: number) => document.querySelector<HTMLIFrameElement>(`[data-card="e0000${i}"] iframe`);
const cardOf = (i: number) => document.querySelector<HTMLElement>(`[data-card="e0000${i}"]`)!;
const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const column = () => document.querySelector<HTMLElement>(".board-inspector");
const outline = () => document.querySelector<HTMLElement>(".board-el[data-picked]");
const post = (data: unknown, source: Window | null) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source })); });
const fromPage = (i: number, data: unknown) => post(data, frameOf(i)!.contentWindow);
/** The layer's transform, which places every card: the view's left, top and scale. */
const view = () => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>(".board-layer")!.style.transform)!;
  return { left: +m[1]!, top: +m[2]!, scale: +m[3]! };
};
const box = (el: HTMLElement) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) });

/** The board open with both screens live, inside the first, its button picked. */
async function picked() {
  render(
    <StoreContext.Provider value={createAppStore(fakeApi())}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/e${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(frameOf(0) && frameOf(1)).toBeTruthy());
  fromPage(0, pickMessage(1));
  expect(cardOf(0).dataset.using).toBeUndefined();
  fromPage(0, pickMessage(2));
  expect(cardOf(0).dataset.using).toBe("true");
  expect(column()).toBeNull();
  fromPage(0, pickMessage(1));
  await waitFor(() => expect(column()).not.toBeNull());
}

describe("picking an element inside a screen", () => {
  it("a click inside the screen picks the element and opens the column with its fields", async () => {
    await picked();
    expect(column()!.querySelector(".dm-name")!.firstChild!.textContent).toBe("Button");
    expect(column()!.querySelector(".dm-tagchip")!.textContent).toBe("button#go");
    expect((screen.getByLabelText("Fill") as HTMLInputElement).value).toBe("0A84FF");
    expect(outline()!.textContent).toBe("Button");
  });

  it("draws the outline on the element at screen size, and keeps it there through a zoom and a scroll of the page", async () => {
    await picked();
    const at = (rect: typeof RECT) => {
      const v = view(), c = cards[0]!;
      return { left: v.left + (c.x + rect.x) * v.scale, top: v.top + (c.y + rect.y) * v.scale, width: rect.w * v.scale, height: rect.h * v.scale };
    };
    expect(box(outline()!)).toEqual(at(RECT));
    const before = view().scale;
    fireEvent.keyDown(ground(), { key: "=", code: "Equal" });
    await waitFor(() => expect(view().scale).not.toBe(before));
    expect(box(outline()!)).toEqual(at(RECT));
    const scrolled = { ...RECT, y: RECT.y - 80 };
    fromPage(0, { type: "realm-card:rect", rect: scrolled });
    expect(box(outline()!)).toEqual(at(scrolled));
  });

  it("outlines what the pointer is over inside the screen, and lets go of it when the pointer is back on the board", async () => {
    await picked();
    const hover = () => document.querySelector<HTMLElement>(".board-el:not([data-picked])");
    fromPage(0, { type: "realm-card:hover", selector: "header", tag: "header", rect: { x: 0, y: 0, w: 160, h: 48 }, text: "Home" });
    expect(box(hover()!).width).toBe(160 * view().scale);
    fireEvent.pointerOver(ground());
    expect(hover()).toBeNull();
    fromPage(1, { type: "realm-card:hover", selector: "header", tag: "header", rect: { x: 0, y: 0, w: 160, h: 48 }, text: "Home" });
    expect(hover()).toBeNull();
  });

  it("Escape typed in the page lets go of the element, then leaves the screen", async () => {
    await picked();
    fromPage(0, { type: "realm-card:escape" });
    expect(column()).toBeNull();
    expect(outline()).toBeNull();
    expect(cardOf(0).dataset.using).toBe("true");
    fromPage(0, { type: "realm-card:escape" });
    expect(cardOf(0).dataset.using).toBeUndefined();
  });

  it("Escape on the board steps out the same way, then lets go of the card", async () => {
    await picked();
    fireEvent.keyDown(ground(), { key: "Escape", code: "Escape" });
    expect(column()).toBeNull();
    fireEvent.keyDown(ground(), { key: "Escape", code: "Escape" });
    expect(cardOf(0).dataset.using).toBeUndefined();
    expect(document.querySelector(".board-sel")).not.toBeNull();
    fireEvent.keyDown(ground(), { key: "Escape", code: "Escape" });
    expect(document.querySelector(".board-sel")).toBeNull();
  });

  it("a press on the page while it loads again stays in the screen, and one beside it leaves", async () => {
    await picked();
    // jsdom implements no PointerEvent; a MouseEvent under its name carries the button React reads.
    const press = (el: Element) => { for (const type of ["pointerdown", "pointerup"]) fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })); };
    press(cardOf(0).querySelector(".board-screen")!);
    expect(cardOf(0).dataset.using).toBe("true");
    expect(column()).not.toBeNull();
    press(ground());
    expect(cardOf(0).dataset.using).toBeUndefined();
  });

  it("hears nothing from a window that is not the screen's own frame", async () => {
    await picked();
    const stray = document.createElement("iframe");
    document.body.append(stray);
    for (const source of [stray.contentWindow, window, frameOf(1)!.contentWindow]) {
      post({ type: "realm-card:escape" }, source);
      post({ type: "realm-card:rect", rect: { x: 0, y: 0, w: 1, h: 1 } }, source);
    }
    stray.remove();
    expect(column()).not.toBeNull();
    expect(box(outline()!).width).toBe(RECT.w * view().scale);
  });

  it("a click in another screen's page leaves this one", async () => {
    await picked();
    fromPage(1, pickMessage(1));
    expect(cardOf(0).dataset.using).toBeUndefined();
    expect(column()).toBeNull();
  });
});

describe("the column's edits", () => {
  it("shows an edit in the page at once and saves it as card.edit on the picked element", async () => {
    await picked();
    const told = vi.spyOn(frameOf(0)!.contentWindow!, "postMessage");
    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "FF0000" } });
    expect(told).toHaveBeenCalledWith({ type: "realm-card:style", selector: "#go", edits: [{ prop: "background-color", value: "#FF0000" }] }, "*");
    await waitFor(() => expect(applied).toHaveLength(1));
    expect(applied[0]).toEqual({ op: "card.edit", id: "e00000", selector: "#go", styles: [{ prop: "background-color", value: "#FF0000" }] });
    expect(document.querySelector(".board-refused")).toBeNull();
  });

  it("retypes the text with what the file held before each keystroke", async () => {
    await picked();
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Saved" } });
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Saved!" } });
    await waitFor(() => expect(applied).toHaveLength(2));
    expect(applied.map((op) => op.op === "card.edit" && op.text)).toEqual([{ was: "Save", to: "Saved" }, { was: "Saved", to: "Saved!" }]);
  });

  const restyled = (fill: string) => ({ ...inspection, styles: { ...inspection.styles, colour: { ...inspection.styles.colour, fill } } });
  const again = (element: unknown) => { fromPage(0, { type: "realm-card:height", height: 300 }); fromPage(0, { type: "realm-card:found", element }); };

  it("asks a page that loaded again for the picked element, and the outline and the column take what it has now", async () => {
    await picked();
    const told = vi.spyOn(frameOf(0)!.contentWindow!, "postMessage");
    again({ selector: "#go", tag: "button", rect: { ...RECT, w: 200 }, text: "Save", inspection: restyled("rgb(255, 0, 0)") });
    expect(told).toHaveBeenCalledWith({ type: "realm-card:find", selector: "#go" }, "*");
    expect((screen.getByLabelText("Fill") as HTMLInputElement).value).toBe("FF0000");
    expect(box(outline()!).width).toBe(200 * view().scale);
  });

  it("keeps what is being typed when the page loads again under it", async () => {
    await picked();
    const text = screen.getByLabelText("Text") as HTMLInputElement;
    text.focus();
    fireEvent.change(text, { target: { value: "Saved" } });
    again({ selector: "#go", tag: "button", rect: RECT, text: "Save", inspection });
    expect(document.activeElement).toBe(text);
    fireEvent.change(text, { target: { value: "Saved!" } });
    await waitFor(() => expect(applied).toHaveLength(2));
    expect(applied[1]).toMatchObject({ text: { was: "Saved", to: "Saved!" } });
  });

  it("lets go of an element the page no longer has", async () => {
    await picked();
    again(null);
    expect(column()).toBeNull();
    expect(cardOf(0).dataset.using).toBeDefined();
  });

  it("takes the keyboard back from the page on a pick, where the card's own keys leave the screen alone", async () => {
    await picked();
    frameOf(0)!.focus();
    expect(document.activeElement).toBe(frameOf(0));
    fromPage(0, pickMessage(1));
    expect(document.activeElement).toBe(ground());
    for (const key of ["Backspace", "Delete", "ArrowLeft"]) fireEvent.keyDown(ground(), { key, code: key });
    fireEvent.keyDown(ground(), { key: "d", code: "KeyD", metaKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(applied).toHaveLength(0);
  });

  it("a page cannot take the keyboard from elsewhere by saying it was clicked", async () => {
    await picked();
    const fill = screen.getByLabelText("Fill");
    fill.focus();
    fromPage(0, pickMessage(1));
    expect(document.activeElement).not.toBe(ground());
  });

  it("a refusal is one line in the column, and the page and the field go back to what the file has", async () => {
    answer = () => ({ refused: "This element is part of a library component; ask the agent to change it.", inverse: null, cards: [] });
    await picked();
    const told = vi.spyOn(frameOf(0)!.contentWindow!, "postMessage");
    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "FF0000" } });
    await waitFor(() => expect(document.querySelector(".board-refused")?.textContent).toBe("This element is part of a library component; ask the agent to change it."));
    expect(told).toHaveBeenLastCalledWith({ type: "realm-card:style", selector: "#go", edits: [{ prop: "background-color", value: "" }] }, "*");
    expect((screen.getByLabelText("Fill") as HTMLInputElement).value).toBe("0A84FF");
  });
});
