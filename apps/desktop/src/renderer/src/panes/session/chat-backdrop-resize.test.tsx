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
    return { screenMs: 0, composeMs: 0, cached: false, opacity: 1, hushes: [], flipped: [] };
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

describe("a picture behind a chat the pane keeps hidden", () => {
  /* A kept chat stays laid out at full size behind the one showing, so a new size reaches its picture
     while nobody can see it. */
  it("draws the chat's picture at the new size only once it is shown", async () => {
    // Sizes the drag above did not draw at: a hushed picture is kept by its size and put back.
    width = 1000;
    const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
    await store.getState().boot();
    vi.useFakeTimers();
    const at = (shown: boolean) => <StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero={false} shown={shown} /></StoreContext.Provider>;
    const { rerender } = render(at(true));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(printed).toHaveBeenCalledTimes(1);

    rerender(at(false));
    resizeTo(700);
    await act(() => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 50));
    // THE MUTANT: no hold. Every hidden chat draws its picture again, ~100 ms each, for nobody.
    expect(printed).toHaveBeenCalledTimes(1);

    rerender(at(true));
    await act(() => vi.advanceTimersByTimeAsync(50));
    // THE MUTANT: the held draw forgotten. Shown at the same size, no observer fires, and the
    // picture stays at the size it had.
    expect(printed).toHaveBeenCalledTimes(2);
    expect(vi.mocked(printed).mock.calls[1]?.[3]).toBe(Math.round(700 * Math.min(window.devicePixelRatio || 1, 2)));
  });

  it("paints the empty session's picture at the new size only once it is shown", async () => {
    const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: "van-gogh" } }));
    await store.getState().boot();
    vi.useFakeTimers();
    const at = (shown: boolean) => <StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero shown={shown} /></StoreContext.Provider>;
    const { rerender } = render(at(true));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(paintColorBackdrop).toHaveBeenCalledTimes(1);

    rerender(at(false));
    resizeTo(900);
    await act(() => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 50));
    expect(paintColorBackdrop).toHaveBeenCalledTimes(1);

    rerender(at(true));
    await act(() => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 50));
    expect(paintColorBackdrop).toHaveBeenCalledTimes(2);
    expect(vi.mocked(paintColorBackdrop).mock.calls[1]?.[1]).toBe(Math.round(900 * Math.min(window.devicePixelRatio || 1, 2)));
  });
});
