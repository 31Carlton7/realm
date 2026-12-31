import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { WALL_SETTLE_MS, WallBackdrop } from "./WallBackdrop";
import { SETTLE_MS } from "../../window-resize";
import { wallSample } from "./wall-gl";
import type { Backdrop } from "./backdrop-gallery";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/* jsdom has no WebGL, no layout, no 2D context and no frames: the renderer records its draws, the
   theme is a fixed one, the pane's width is the test's, and frames and the ResizeObserver are run by hand. */
const draws: { w: number; h: number }[] = [];
vi.mock("./wall-gl", async (actual) => ({
  ...(await actual<typeof import("./wall-gl")>()),
  WallRenderer: class {
    use() {}
    draw(_l: unknown, _t: unknown, _v: unknown, _d: number, _time: number, size: { w: number; h: number }) { draws.push(size); }
    destroy() {}
  },
  wallSample: vi.fn(() => new Uint8ClampedArray(4)),
}));
vi.mock("./hero-backdrop", async (actual) => ({
  ...(await actual<typeof import("./hero-backdrop")>()),
  readPalette: () => ({ ground: [0.1, 0.1, 0.1], ink: [0.9, 0.9, 0.9], accent: [0.3, 0.5, 0.9], dark: true }),
}));
vi.mock("./backdrop-picture", () => ({ pictureFor: async () => ({ key: "wave.jpg", url: "wave.jpg" }) }));

let width = 1000;
let observers: ResizeObserverCallback[] = [];
let frames: FrameRequestCallback[] = [];
const flush = () => { const due = frames; frames = []; for (const f of due) f(performance.now()); };
const resizeTo = (w: number) => {
  width = w;
  for (const cb of observers) cb([], {} as ResizeObserver);
  flush();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  width = 1000;
  observers = [];
  frames = [];
  draws.length = 0;
  vi.mocked(wallSample).mockClear();
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { observers.push(this.cb); }
    disconnect() {}
  };
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1600);
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(1000);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, width, height: 800, right: width, bottom: 800, toJSON() {} }) as DOMRect);
  (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = async () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

describe("the wallpaper while its pane changes size", () => {
  it("is the pane's size at rest, and the window's while the pane changes size, drawing the pane's part and clipping to it", async () => {
    const store = createAppStore(fakeApi({}));
    const backdrop = { key: "wave", effect: "dither", moves: false, image: { light: "wave.jpg", dark: "wave.jpg" }, loop: null } as Backdrop;
    const { container } = render(<StoreContext.Provider value={store}><WallBackdrop backdrop={backdrop} /></StoreContext.Provider>);
    await act(async () => {});
    flush();
    const canvas = container.querySelector("canvas[data-wall]") as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([1000, 800]);
    expect(draws.at(-1)).toEqual({ w: 1000, h: 800 });
    expect(canvas.style.clipPath).toBe("inset(0px 0px 0px 0px)");

    const sizes: number[][] = [];
    const set = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!.set!;
    vi.spyOn(canvas, "width", "set").mockImplementation(function (this: HTMLCanvasElement, v: number) { sizes.push([v]); set.call(this, v); });
    for (const w of [900, 800, 900, 1000, 900, 800]) { resizeTo(w); vi.advanceTimersByTime(WALL_SETTLE_MS - 50); }
    // One resize, to the window's size, at the first move; none after.
    expect(sizes).toEqual([[1600]]);
    expect(draws.slice(-6)).toEqual([900, 800, 900, 1000, 900, 800].map((w) => ({ w, h: 800 })));
    expect(canvas.style.clipPath).toBe("inset(200px 0px 0px 800px)");
    // 1000, 900 and 800 wide: three sample sizes, each sampled once.
    expect(wallSample).toHaveBeenCalledTimes(3);

    // Still for WALL_SETTLE_MS: back to the pane's size, drawn whole.
    vi.advanceTimersByTime(50);
    flush();
    expect(sizes).toEqual([[1600], [800]]);
    expect([canvas.width, canvas.height]).toEqual([800, 800]);
    expect(draws.at(-1)).toEqual({ w: 800, h: 800 });
    expect(canvas.style.clipPath).toBe("inset(0px 0px 0px 0px)");
  });

  it("draws a pane that grew or shrank in the frame its size changes, clipped to its new size", async () => {
    const store = createAppStore(fakeApi({}));
    const backdrop = { key: "wave", effect: "dither", moves: false, image: { light: "wave.jpg", dark: "wave.jpg" }, loop: null } as Backdrop;
    const { container } = render(<StoreContext.Provider value={store}><WallBackdrop backdrop={backdrop} /></StoreContext.Provider>);
    await act(async () => {});
    flush();
    const canvas = container.querySelector("canvas[data-wall]") as HTMLCanvasElement;
    // The observer runs and no frame does.
    const observe = (w: number) => { width = w; for (const cb of observers) cb([], {} as ResizeObserver); };

    observe(800);
    expect(draws.at(-1)).toEqual({ w: 800, h: 800 });
    expect(canvas.style.clipPath).toBe("inset(200px 0px 0px 800px)");
    observe(1100);
    expect(draws.at(-1)).toEqual({ w: 1100, h: 800 });
    expect(canvas.style.clipPath).toBe("inset(200px 0px 0px 500px)");

    // The observer's first call, or one with the size already drawn, draws nothing.
    const drawn = draws.length;
    observe(1100);
    expect(draws.length).toBe(drawn);
  });
});

describe("the wallpaper while the window is resized", () => {
  it("holds its last frame over the whole pane, and is sized and drawn once when the size settles", async () => {
    const store = createAppStore(fakeApi({}));
    const backdrop = { key: "wave", effect: "dither", moves: false, image: { light: "wave.jpg", dark: "wave.jpg" }, loop: null } as Backdrop;
    const { container } = render(<StoreContext.Provider value={store}><WallBackdrop backdrop={backdrop} /></StoreContext.Provider>);
    await act(async () => {});
    flush();
    const canvas = container.querySelector("canvas[data-wall]") as HTMLCanvasElement;
    const drawn = draws.length;
    const sizes: number[] = [];
    const set = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!.set!;
    vi.spyOn(canvas, "width", "set").mockImplementation(function (this: HTMLCanvasElement, v: number) { sizes.push(v); set.call(this, v); });

    for (const w of [1050, 1100, 1150, 1100, 1200]) {
      window.dispatchEvent(new Event("resize"));
      resizeTo(w);
      vi.advanceTimersByTime(16);
    }
    expect(sizes).toEqual([]);
    expect(draws.length).toBe(drawn);
    expect([canvas.style.width, canvas.style.height, canvas.style.objectFit]).toEqual(["100%", "100%", "cover"]);

    vi.advanceTimersByTime(SETTLE_MS);
    flush();
    expect(sizes).toEqual([1200]);
    expect(draws.slice(drawn)).toEqual([{ w: 1200, h: 800 }]);
    expect([canvas.style.width, canvas.style.height, canvas.style.objectFit]).toEqual(["1200px", "800px", ""]);
  });
});
