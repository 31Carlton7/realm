import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { AGENT_VIEW_ALLOW, BoardSchema, type BoardState } from "@realm/contracts";

/* The server in miniature: board.json's cards, each screen file's hash, and the addresses it has served and not yet had back. */
let cards: Record<string, unknown>[] = [];
let hashes: Record<string, string> = {};
let served = 0;
const out = new Set<string>();
const released: string[] = [];
let hold: Promise<void> | null = null;
/** Whether the server has pictures to give, and the libraries board.json names. */
let pictures = false;
let libraries: Record<string, unknown>[] = [];
const calls: { method: string; params: any }[] = [];
const listeners = new Map<string, (p: any) => void>();

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, fn: (p: any) => void) => { listeners.set(event, fn); return () => listeners.delete(event); },
    call: async (method: string, params: any) => {
      calls.push({ method, params });
      if (method === "canvas.read") return state(params.bodies);
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.cardPage") {
        if (hold) await hold;
        const url = `http://k${++served}.agent-view.localhost:1/v/${params.card.replace(/\W/g, "")}`;
        out.add(url);
        return { url, origin: new URL(url).origin };
      }
      if (method === "canvas.cardPicture") {
        if (!pictures) throw new Error("no window");
        return { png: PNG };
      }
      if (method === "apps.release") { released.push(params.url); out.delete(params.url); return { ok: true }; }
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
    doc: BoardSchema.parse({ format: "realm-board/1", cards, libraries }),
    bodies: bodies.map((id) => ({ id, text: "<p>hi</p>", hash: hashes[id] ?? "h1" })),
  };
}
const id = (i: number) => `a${String(i).padStart(5, "0")}`;
/** Screens 100 wide in rows of seven; the ground is 1000 × 800, so a board of them fits at 100%. */
const screen = (i: number, w = 100) => ({ id: id(i), kind: "screen", file: `cards/${id(i)}.html`, title: `Screen ${i}`, x: (i % 7) * 130, y: Math.floor(i / 7) * 130, w, h: 100 });

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  cards = [screen(0)]; hashes = {}; pictures = false; libraries = []; served = 0; out.clear(); released.length = 0; hold = null; calls.length = 0; listeners.clear();
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

function open() {
  const store = createAppStore(fakeApi());
  return render(
    <StoreContext.Provider value={store}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/b${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
}

/** The eight bytes a PNG starts with, as the server sends a picture. */
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0));
const pictureOf = (i: number) => document.querySelector<HTMLImageElement>(`[data-card="${id(i)}"] img.board-screen-picture`);
const faceOf = (i: number) => document.querySelector<HTMLElement>(`[data-card="${id(i)}"] .board-screen`);
const frames = () => [...document.querySelectorAll<HTMLIFrameElement>("iframe.board-screen-frame")];
const frameOf = (i: number) => document.querySelector<HTMLIFrameElement>(`[data-card="${id(i)}"] iframe`);
const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const selected = () => [...document.querySelectorAll<HTMLElement>(".board-sel")].map((el) => el.dataset.sel);
const pick = { type: "realm-card:pick", clicks: 1, selector: "button", rect: { x: 0, y: 0, w: 10, h: 10 }, text: "Buy" };
const post = (data: unknown, source: Window | null) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source })); });

describe("a screen card", () => {
  it("is its page in a frame sandboxed to scripts alone, with no permissions, on the address the board was given", async () => {
    open();
    await waitFor(() => expect(frames()).toHaveLength(1));
    const f = frames()[0]!;
    expect(f.getAttribute("sandbox")).toBe("allow-scripts");
    expect(f.getAttribute("allow")).toBe(AGENT_VIEW_ALLOW);
    expect(f.getAttribute("src")).toBe([...out][0]);
    expect(calls.find((c) => c.method === "canvas.cardPage")!.params).toEqual({ spaceId: "s1", board: "boards/b.board", card: `cards/${id(0)}.html` });
  });

  it("takes a message from its own frame that parses", async () => {
    open();
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    post(pick, frameOf(0)!.contentWindow);
    expect(selected()).toEqual([id(0)]);
  });

  it("takes no message from any other window, though it parses", async () => {
    open();
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    const stray = document.createElement("iframe");
    document.body.append(stray);
    post(pick, stray.contentWindow);
    post(pick, window);
    expect(selected()).toEqual([]);
    stray.remove();
  });

  it("takes no message from its own frame that does not parse", async () => {
    open();
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    for (const data of [{ type: "realm-card:pick", clicks: 1 }, { ...pick, selector: "" }, { ...pick, clicks: -1 }, "realm-card:pick"]) post(data, frameOf(0)!.contentWindow);
    expect(selected()).toEqual([]);
  });

  it("gives its address back when the board closes", async () => {
    cards = [screen(0), screen(1)];
    const view = open();
    await waitFor(() => expect(frames()).toHaveLength(2));
    view.unmount();
    await waitFor(() => expect(out.size).toBe(0));
    expect(released).toHaveLength(2);
  });

  it("gives back an address that arrives after the board has closed", async () => {
    let let_go!: () => void;
    hold = new Promise((r) => { let_go = r; });
    const view = open();
    await waitFor(() => expect(calls.some((c) => c.method === "canvas.cardPage")).toBe(true));
    view.unmount();
    let_go();
    await waitFor(() => expect(released).toHaveLength(1));
    expect(out.size).toBe(0);
  });

  it("keeps the painted page until the replacement has painted, then promotes it in place", async () => {
    open();
    await waitFor(() => expect(frameOf(0)).toBeTruthy());
    const first = frameOf(0)!;
    fireEvent.load(first);
    await waitFor(() => expect(first.hasAttribute("data-pending")).toBe(false));
    hashes[id(0)] = "h2";
    act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", cards: [id(0)] }));
    await waitFor(() => expect(frames()).toHaveLength(2));
    const second = frames()[1]!;
    expect(frameOf(0)).toBe(first);
    expect(second.hasAttribute("data-pending")).toBe(true);
    expect(faceOf(0)!.hasAttribute("data-waking")).toBe(false);
    post(pick, first.contentWindow);
    expect(selected()).toEqual([]);
    fireEvent.load(second);
    await waitFor(() => expect(frameOf(0)).toBe(second));
    expect(second.hasAttribute("data-pending")).toBe(false);
    expect(first.isConnected).toBe(false);
  });

  it("loads again when its file changes, that card only, and gives the old address back", async () => {
    cards = [screen(0), screen(1)];
    open();
    await waitFor(() => expect(frames()).toHaveLength(2));
    const [first, second] = [frameOf(0)!.src, frameOf(1)!.src];
    // A move names the card too, and its file is the same: nothing loads again.
    act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", rev: 2, cards: [id(0)], broken: null }));
    await new Promise((r) => setTimeout(r, 20));
    expect(frameOf(0)!.src).toBe(first);
    hashes[id(0)] = "h2";
    act(() => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", rev: 3, cards: [id(0)], broken: null }));
    await waitFor(() => expect(frameOf(0)?.src).not.toBe(first));
    expect(frameOf(0)).not.toBeNull();
    expect(frameOf(1)!.src).toBe(second);
    expect(released).toEqual([first]);
  });
});

describe("how many screens run", () => {
  it("runs fewer than twelve of fourteen, and a hovered one wakes while the least shown sleeps", async () => {
    cards = Array.from({ length: 14 }, (_, i) => screen(i, 100 + i));
    open();
    await waitFor(() => expect(frames()).toHaveLength(11));
    expect(out.size).toBe(11);
    expect(frameOf(0)).toBeNull();
    // Asleep, it shows its title and size.
    expect(document.querySelector(`[data-card="${id(0)}"] .board-placeholder`)?.textContent).toBe("Screen 0100 × 100");
    fireEvent.pointerOver(document.querySelector(`[data-card="${id(0)}"] .board-face`)!);
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    expect(frames()).toHaveLength(11);
    expect(frameOf(1)).toBeNull();
    await waitFor(() => expect(out.size).toBe(11));
  });
});

describe("using a screen's page", () => {
  it("a double-click gives the page the pointer and Escape takes it back; a drag gives frames none", async () => {
    open();
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    const card = document.querySelector<HTMLElement>(`[data-card="${id(0)}"]`)!;
    // The pointer is held by the ground, so the double-click lands there, after a press on the card.
    for (const type of ["pointerdown", "pointerup"]) fireEvent(type === "pointerdown" ? card.querySelector(".board-face")! : ground(), new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }));
    fireEvent.doubleClick(ground());
    expect(card.dataset.using).toBe("true");
    expect(selected()).toEqual([id(0)]);
    fireEvent.keyDown(ground(), { key: "Escape", code: "Escape" });
    expect(card.dataset.using).toBeUndefined();
    expect(selected()).toEqual([id(0)]);
    const at = (type: string, x: number) => fireEvent(type === "pointerdown" ? card : ground(), new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 10 }));
    at("pointerdown", 10);
    at("pointermove", 60);
    expect(ground().dataset.moving).toBe("true");
    at("pointerup", 60);
  });
});

describe("a screen's picture", () => {
  it("keeps a sleeping screen visible through a failed refresh", async () => {
    pictures = true;
    cards = Array.from({ length: 14 }, (_, i) => screen(i, 120 + i));
    open();
    await waitFor(() => expect(pictureOf(0)).toBeTruthy());
    const picture = pictureOf(0);
    pictures = false;
    await act(async () => listeners.get("canvas.changed")!({ spaceId: "s1", board: "boards/b.board", cards: [id(0)] }));
    expect(pictureOf(0)).toBe(picture);
  });

  it("shows a sleeping screen's picture, drawn off screen at the card's size", async () => {
    pictures = true;
    cards = Array.from({ length: 14 }, (_, i) => screen(i, 100 + i));
    open();
    await waitFor(() => expect(pictureOf(0)).not.toBeNull());
    expect(frameOf(0)).toBeNull();
    expect(pictureOf(0)!.getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    expect(document.querySelector(`[data-card="${id(0)}"] .board-placeholder`)).toBeNull();
    expect(calls.find((c) => c.method === "canvas.cardPicture" && c.params.card === `cards/${id(0)}.html`)!.params)
      .toEqual({ spaceId: "s1", board: "boards/b.board", card: `cards/${id(0)}.html`, w: 100, h: 100 });
  });

  it("stays over a waking page until the page has loaded and drawn, and then goes", async () => {
    pictures = true;
    cards = Array.from({ length: 14 }, (_, i) => screen(i, 100 + i));
    open();
    await waitFor(() => expect(pictureOf(0)).not.toBeNull());
    fireEvent.pointerOver(faceOf(0)!);
    await waitFor(() => expect(frameOf(0)).not.toBeNull());
    // Served but not yet loaded: the picture is what shows, and the page is kept from view.
    expect(pictureOf(0)).not.toBeNull();
    expect(faceOf(0)!.hasAttribute("data-waking")).toBe(true);
    fireEvent.load(frameOf(0)!);
    expect(pictureOf(0)).not.toBeNull();
    expect(faceOf(0)!.hasAttribute("data-waking")).toBe(true);
    await waitFor(() => expect(pictureOf(0)).toBeNull());
    expect(faceOf(0)!.hasAttribute("data-waking")).toBe(false);
  });

  it("shows the title and size until a picture comes", async () => {
    // A size no other test draws, so no picture of it is kept from before.
    cards = Array.from({ length: 14 }, (_, i) => screen(i, 120 + i));
    open();
    await waitFor(() => expect(frames()).toHaveLength(11));
    expect(pictureOf(0)).toBeNull();
    expect(document.querySelector(`[data-card="${id(0)}"] .board-placeholder`)?.textContent).toBe("Screen 0120 × 100");
  });
});

describe("Save picture", () => {
  const saveFrom = async () => {
    const saved: unknown[][] = [];
    (window as { realm?: unknown }).realm = { files: { saveImage: async (...a: unknown[]) => { saved.push(a); return "/Downloads/x.png"; } } };
    open();
    await waitFor(() => expect(faceOf(0)).not.toBeNull());
    fireEvent.contextMenu(faceOf(0)!);
    fireEvent.click(await waitFor(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.includes("Save picture"))!));
    await waitFor(() => expect(saved).toHaveLength(1));
    delete (window as { realm?: unknown }).realm;
    return saved[0]!;
  };

  it("saves the screen's picture through the Mac's panel, named after the card, ahead of the board's own", async () => {
    pictures = true;
    const [bytes, name, note] = await saveFrom();
    expect([...(bytes as Uint8Array).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(name).toBe("Screen 0.png");
    expect(note).toBeUndefined();
    expect(calls.filter((c) => c.method === "canvas.cardPicture").some((c) => c.params.urgent === true)).toBe(true);
  });

  it("says the picture holds parts licensed for this Mac only when the screen uses such a library", async () => {
    pictures = true;
    libraries = [{ id: "ios27", name: "iOS 27", source: { kind: "file" }, license: { id: "apple", scope: "user-import" } }];
    cards = [{ ...screen(0), uses: [{ component: "ios27/Button" }] }];
    const [, , note] = await saveFrom();
    expect(note).toBe("This picture holds parts licensed for use on this Mac only.");
  });
});
