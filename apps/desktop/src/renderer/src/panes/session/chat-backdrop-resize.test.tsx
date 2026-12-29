import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { BACKGROUND_SETTING } from "@realm/contracts";
import { SessionBackdrop, RESIZE_QUIET_MS } from "./HeroBackdrop";
import { printed } from "./chat-backdrop";
import { paintColorBackdrop, type ColorRender } from "./hero-backdrop-color";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/* The chat's softened, hushed picture is what a picture shown as it is wears behind a transcript when
   it moves; every other look is the wall (WallBackdrop). */
vi.mock("./backdrop-gallery", async (actual) => ({
  ...(await actual<typeof import("./backdrop-gallery")>()),
  resolveBackdrop: () => ({
    key: "moving-as-is", effect: "as-is", moves: false, image: { light: "light.jpg", dark: "dark.jpg" },
    loop: { light: { kind: "video", url: "light.mp4" }, dark: { kind: "video", url: "dark.mp4" } },
  }),
}));

vi.mock("./chat-backdrop", async (actual) => {
  const canvas = () => Object.assign(document.createElement("canvas"), { width: 4, height: 4 });
  return { ...(await actual<typeof import("./chat-backdrop")>()), printed: vi.fn(async () => canvas()), soften: vi.fn(canvas), hush: vi.fn() };
});

vi.mock("./hero-backdrop-color", async (actual) => ({
  ...(await actual<typeof import("./hero-backdrop-color")>()),
  paintColorBackdrop: vi.fn(async (canvas: HTMLCanvasElement, w: number, h: number): Promise<ColorRender> => {
    canvas.width = w;
    canvas.height = h;
    return { screenMs: 0, composeMs: 0, cached: false, opacity: 1, hushes: [], veils: [], flipped: [], full: [], reads: {} };
  }),
}));

/* jsdom has no layout, no 2D context and no ResizeObserver: the pane's width is the test's, every
   context is one that takes the calls a draw makes, and the observer is fired by hand. */
let width = 1200;
let observers: ResizeObserverCallback[] = [];
class FakeResizeObserver {
  constructor(private cb: ResizeObserverCallback) {}
  observe() { observers.push(this.cb); }
  disconnect() {}
  unobserve() {}
}
const resizeTo = (w: number) => {
  width = w;
  for (const cb of observers) cb([], {} as ResizeObserver);
};

beforeEach(() => {
  width = 1200;
  observers = [];
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  const ctx = { fillRect() {}, drawImage() {}, putImageData() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, width, height: 800, right: width, bottom: 800, toJSON() {} }) as DOMRect);
  vi.mocked(printed).mockClear();
  vi.mocked(paintColorBackdrop).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

describe("the chat's picture while the window is dragged", () => {
  it("holds its last frame through the drag and draws once when the size holds still", async () => {
    const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
    await store.getState().boot();
    vi.useFakeTimers();
    const { container } = render(<StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero={false} /></StoreContext.Provider>);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(container.querySelector("canvas[data-phase=chat]")?.hasAttribute("data-drawn")).toBe(true);
    expect(printed).toHaveBeenCalledTimes(1);

    // An edge drag: a new size every frame for a second.
    for (let i = 1; i <= 60; i++) {
      resizeTo(1200 - i * 5);
      await act(() => vi.advanceTimersByTimeAsync(16));
    }
    expect(printed).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 50));
    expect(printed).toHaveBeenCalledTimes(2);
    expect(vi.mocked(printed).mock.calls[1]?.[3]).toBe(Math.round(900 * Math.min(window.devicePixelRatio || 1, 2)));
  });
});

describe("the empty session's picture while the window is dragged", () => {
  it("holds its last frame through the drag and paints once when the size holds still", async () => {
    const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
    await store.getState().boot();
    vi.useFakeTimers();
    render(<StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero /></StoreContext.Provider>);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(paintColorBackdrop).toHaveBeenCalledTimes(1);

    for (let i = 1; i <= 60; i++) {
      resizeTo(1200 - i * 5);
      await act(() => vi.advanceTimersByTimeAsync(16));
    }
    expect(paintColorBackdrop).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 50));
    expect(paintColorBackdrop).toHaveBeenCalledTimes(2);
    expect(vi.mocked(paintColorBackdrop).mock.calls[1]?.[1]).toBe(Math.round(900 * Math.min(window.devicePixelRatio || 1, 2)));
  });
});

/* The home's groups slide in as the rows arrive; a draw taken mid-slide placed each name's veil where
   the name was not yet, and nothing drew again when the slide ended (3 live runs in 9 shot names with
   no veil under them). THE mutant: the entrance's end not watched. */
describe("the empty session's picture as the home's groups slide in", () => {
  it("draws again where a name has come to rest once its entrance ends", async () => {
    const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
    await store.getState().boot();
    vi.useFakeTimers();
    const { container } = render(<StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero /></StoreContext.Provider>);
    await act(() => vi.advanceTimersByTimeAsync(50));
    const pane = container.querySelector("canvas.hero-backdrop")!.parentElement!;
    const groups = Object.assign(document.createElement("div"), { className: "home-groups" });
    const name = Object.assign(document.createElement("h3"), { textContent: "Needs your OK" });
    name.setAttribute("data-on-picture", "");
    groups.append(name);
    let top = 412;
    const at = Element.prototype.getBoundingClientRect;
    vi.spyOn(name, "getBoundingClientRect").mockImplementation(() => ({ ...at.call(name), top, y: top, bottom: top + 16, height: 16 }) as DOMRect);
    await act(async () => { pane.append(groups); await vi.advanceTimersByTimeAsync(50); });
    const drawn = vi.mocked(paintColorBackdrop).mock.calls.length;

    // The slide ends 8px higher, with no resize and no change to the tree.
    top = 404;
    await act(async () => { groups.dispatchEvent(new Event("animationend", { bubbles: true })); await vi.advanceTimersByTimeAsync(50); });
    expect(paintColorBackdrop).toHaveBeenCalledTimes(drawn + 1);
  });
});

/* The greeting stood on the names' darkened blur too, a wide band where the wall's dots were cleared
   and the picture blurred, which the owner turned down in #1555. Only the group names take a veil.
   THE mutant: the greeting's words given a veil again. */
describe("what the empty session's picture is asked to stand behind", () => {
  it("lays a veil under the group names and none under the greeting", async () => {
    const at = { x: 0, y: 0, left: 10, top: 10, width: 120, height: 16, right: 130, bottom: 26, toJSON() {} } as DOMRect;
    const rects = vi.fn(() => [at] as unknown as DOMRectList);
    const had = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
    Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: rects });
    try {
      const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
      await store.getState().boot();
      vi.useFakeTimers();
      const { container } = render(<StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero /></StoreContext.Provider>);
      const pane = container.querySelector("canvas.hero-backdrop")!.parentElement!;
      const greeting = Object.assign(document.createElement("p"), { className: "hero-greeting", textContent: "Good morning, Ada" });
      const name = Object.assign(document.createElement("h3"), { textContent: "Needs your OK" });
      name.setAttribute("data-on-picture", "");
      await act(async () => { pane.append(greeting, name); await vi.advanceTimersByTimeAsync(50); });
      const texts = vi.mocked(paintColorBackdrop).mock.calls.at(-1)![8];
      const runs = texts();
      expect(runs.filter((r) => r.group === "greeting").length).toBeGreaterThan(0);
      expect(runs.filter((r) => r.group === "picture:0").length).toBeGreaterThan(0);
      for (const r of runs) expect(!!r.veil).toBe(r.group === "picture:0");
    } finally {
      if (had) Object.defineProperty(Range.prototype, "getClientRects", had);
      else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    }
  });
});
