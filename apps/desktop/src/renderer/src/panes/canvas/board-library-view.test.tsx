import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState, type BrowserInspection } from "@realm/contracts";

/* The server in miniature: one screen holding an instance, one small library, and what each `canvas.apply` answers. */
const cards = [{ id: "e00000", kind: "screen", file: "cards/e00000.html", title: "Screen", x: 0, y: 40, w: 160, h: 300 }];
const BODY = `<main><div data-rc="kit/Button" id="go" data-variant="Style=Filled" data-prop-label="Save"></div></main>`;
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
      if (method === "canvas.libraryPicture") return { png: "AAAA", names: ["Button", "List"], columns: 4, cell: { w: 200, h: 150 } };
      if (method === "canvas.libraries") {
        return { notices: [], libraries: [
          { id: "kit", name: "Test kit", place: "board", source: { kind: "file" }, license: { id: "t", scope: "board" },
            components: [{ name: "Button", properties: { Style: ["Filled", "Plain"] }, texts: [{ name: "label", words: "Button" }] }, { name: "List", properties: {}, texts: [] }] },
          { id: "apple", name: "Apple kit", place: "imported", source: { kind: "figma" }, license: { id: "apple", scope: "user-import" },
            components: [{ name: "Sheet", properties: {}, texts: [] }] },
        ] };
      }
      if (method === "apps.release") return { ok: true };
      if (method === "canvas.apply") {
        applied.push(params.op);
        return { rev: 2, cards: [params.op.id ?? "f00000"], inverse: null, conflict: null, ...answer(params.op) };
      }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";

/** jsdom implements no PointerEvent; a MouseEvent under its name carries the fields React and the column read. */
const press = (target: Element, type: string, x: number, y: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(bodies: string[]): BoardState {
  return {
    board: "boards/b.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }),
    bodies: bodies.map((id) => ({ id, text: BODY, hash: "h1" })),
  };
}

const inspection: BrowserInspection = {
  parents: ["main"], source: null, leaf: true,
  styles: {
    type: { family: "system-ui", size: "15px", weight: "600", leading: "20px", tracking: "0px", align: "center" },
    colour: { ink: "rgb(255, 255, 255)", fill: "rgb(10, 132, 255)" },
    spacing: { padding: "0px", margin: "0px" },
    shape: { radius: "12px", border: Array(4).fill("0px none rgb(0, 0, 0)") as BrowserInspection["styles"]["shape"]["border"], opacity: "1", shadow: "none" },
  },
};

let restore: { mockRestore: () => void }[] = [];
let under: Element | null = null;
let boards = 0;
beforeEach(() => {
  applied.length = 0;
  answer = () => ({});
  under = null;
  restore = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 1000, bottom: 800, x: 0, y: 0, width: 1000, height: 800, toJSON: () => ({}) }),
  ];
  document.elementFromPoint = () => under;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of restore) s.mockRestore(); });

const frame = () => document.querySelector<HTMLIFrameElement>(`[data-card="e00000"] iframe`);
const card = () => document.querySelector<HTMLElement>(`[data-card="e00000"]`)!;
const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const tile = (name: string) => screen.getAllByRole("button").find((b) => b.classList.contains("board-library-tile") && b.textContent === name)!;
const fromPage = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source: frame()!.contentWindow })); });

async function open() {
  render(
    <StoreContext.Provider value={createAppStore(fakeApi())}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/l${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(frame()).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Library" }));
  await waitFor(() => expect(tile("Button")).toBeTruthy());
}
/** A tile carried from the column to a point, over `over`, and let go. */
async function carry(name: string, to: { x: number; y: number }, over: Element | null, spot?: unknown) {
  press(tile(name), "pointerdown", 900, 100);
  under = over;
  act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: to.x, clientY: to.y })); });
  if (spot !== undefined) fromPage({ type: "realm-card:spot", spot });
  act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: to.x, clientY: to.y })); });
}

describe("the Library column", () => {
  it("groups the board's libraries with where each is from, says which is licensed for this Mac, and searches", async () => {
    await open();
    expect([...document.querySelectorAll(".board-library-name")].map((n) => n.textContent)).toEqual(["Test kitThis board", "Apple kitFigma"]);
    expect(document.querySelectorAll(".board-library-place")[1]!.getAttribute("title")).toBe("From the Figma file Apple kit, licensed for use on this Mac only.");
    expect(screen.getByText("Licensed for use on this Mac only.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search components"), { target: { value: "list" } });
    expect([...document.querySelectorAll(".board-library-tile")].map((t) => t.textContent)).toEqual(["List"]);
    fireEvent.change(screen.getByLabelText("Search components"), { target: { value: "slider" } });
    expect(screen.getByText("No components match “slider”.")).toBeTruthy();
  });

  it("draws each tile from its library's one sheet, once the tile is in view", async () => {
    const was = window.IntersectionObserver;
    let shown: (() => void)[] = [];
    window.IntersectionObserver = class {
      constructor(private seen: IntersectionObserverCallback) {}
      observe() { shown.push(() => this.seen([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)); }
      disconnect() {}
      unobserve() {}
      takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
    await open();
    expect(tile("List").querySelector<HTMLElement>(".board-library-picture")!.dataset.drawn).toBeUndefined();
    act(() => { for (const f of shown) f(); shown = []; });
    await waitFor(() => expect(tile("List").querySelector<HTMLElement>(".board-library-picture")!.style.backgroundImage).toContain("data:image/png;base64,AAAA"));
    expect(tile("List").querySelector<HTMLElement>(".board-library-picture")!.style.backgroundPosition).toBe("33.33333333333333% 0%");
    window.IntersectionObserver = was;
  });

  it("Return on a tile puts the component at the end of the chosen screen, in one op", async () => {
    await open();
    press(card(), "pointerdown", 50, 100);
    press(ground(), "pointerup", 50, 100);
    tile("List").focus();
    fireEvent.click(tile("List"), { detail: 0 });
    await waitFor(() => expect(applied).toEqual([{ op: "card.component", id: "e00000", insert: { component: "kit/List", into: null, at: null } }]));
  });

  it("a press with no screen chosen makes a new screen holding it", async () => {
    await open();
    press(tile("List"), "pointerdown", 900, 100);
    act(() => { window.dispatchEvent(new MouseEvent("pointerup", { clientX: 900, clientY: 100 })); });
    await waitFor(() => expect(applied[0]).toMatchObject({ op: "card.add", cards: [{ card: { kind: "screen", title: "List" }, body: `<div data-rc="kit/List"></div>\n` }] }));
  });

  it("dropped on a screen, it goes where the page's line showed", async () => {
    await open();
    const sent: unknown[] = [];
    frame()!.contentWindow!.postMessage = (m: unknown) => { sent.push(m); };
    await carry("List", { x: 60, y: 120 }, card(), { into: "main", at: 0, line: { x: 0, y: 10, w: 160, h: 2 } });
    expect(sent.at(-1)).toMatchObject({ type: "realm-card:drop" });
    await waitFor(() => expect(applied).toEqual([{ op: "card.component", id: "e00000", insert: { component: "kit/List", into: "main", at: 0 } }]));
  });

  it("the Ask box steps aside while a tile is carried, and is back once it is let go", async () => {
    await open();
    press(card(), "pointerdown", 40, 40);
    await waitFor(() => expect(document.querySelector(".board-ask")).toBeTruthy());
    press(tile("Button"), "pointerdown", 900, 100);
    under = card();
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60, clientY: 90 })); });
    expect(document.querySelector(".board-ask")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(document.querySelector(".board-ask")).toBeTruthy());
  });

  it("dropped on the ground, it makes a new screen there; undo takes it away again", async () => {
    await open();
    answer = (op) => (op.op === "card.add" ? { cards: ["f00000"], inverse: { op: "card.remove", ids: ["f00000"] } } : {});
    await carry("Button", { x: 600, y: 500 }, ground());
    await waitFor(() => expect(applied[0]).toMatchObject({ op: "card.add", cards: [{ card: { kind: "screen", title: "Button", w: 390, h: 300 } }] }));
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(applied[1]).toEqual({ op: "card.remove", ids: ["f00000"] }));
  });

  it("with an instance chosen, a changed axis and a changed text each send only that change, and Detach writes its markup in its place", async () => {
    await open();
    const pick = (clicks: number) => fromPage({ type: "realm-card:pick", clicks, selector: "#go", tag: "div", rect: { x: 0, y: 0, w: 100, h: 40 }, text: "Save", inspection });
    pick(2);
    pick(1);
    await waitFor(() => expect(screen.getByLabelText("Plain")).toBeTruthy());
    expect((screen.getByLabelText("Filled") as HTMLInputElement).checked).toBe(true);
    expect(document.querySelector(".board-ask-target")!.textContent).toBe("Button");
    fireEvent.click(screen.getByLabelText("Plain"));
    await waitFor(() => expect(applied).toEqual([{ op: "card.component", id: "e00000", instance: { selector: "#go", variant: { Style: "Plain" }, props: {} } }]));
    const label = screen.getByLabelText("Label");
    fireEvent.change(label, { target: { value: "Done" } });
    fireEvent.blur(label);
    await waitFor(() => expect(applied[1]).toEqual({ op: "card.component", id: "e00000", instance: { selector: "#go", variant: {}, props: { label: "Done" } } }));
    fireEvent.click(screen.getByRole("button", { name: "Detach" }));
    await waitFor(() => expect(applied[2]).toEqual({ op: "card.component", id: "e00000", detach: { selector: "#go" } }));
  });
});
