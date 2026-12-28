import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { WALL_SETTLE_MS, WallBackdrop } from "./WallBackdrop";
import { wallSample } from "./wall-gl";
import { TRACK } from "./chat-backdrop";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CSSProperties } from "react";
import type { Backdrop } from "./backdrop-gallery";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/* jsdom has no WebGL, no layout, no 2D context and no frames: the renderer records its draws, the
   theme is a fixed one, the pane's width is the test's, and frames and the ResizeObserver are run by hand. */
const draws: { w: number; h: number }[] = [];
const clears: unknown[] = [];
vi.mock("./wall-gl", async (actual) => ({
  ...(await actual<typeof import("./wall-gl")>()),
  WallRenderer: class {
    use() {}
    draw(_l: unknown, _t: unknown, _v: unknown, _d: number, _time: number, size: { w: number; h: number }, clear?: unknown) { draws.push(size); clears.push(clear); }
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
  clears.length = 0;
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

describe("the dither over the reading column", () => {
  const backdrop = { key: "wave", effect: "dither", moves: false, image: { light: "wave.jpg", dark: "wave.jpg" }, loop: null } as Backdrop;
  /** The pane is 1000 wide at the origin; its column is the box the test gives it. */
  const column = { left: 240, right: 760 };
  beforeEach(() => { column.left = 240; column.right = 760; });
  const draw = async (cls: string, style?: CSSProperties) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const c = this.classList.contains(cls) ? column : { left: 0, right: width };
      return { x: c.left, y: 0, left: c.left, top: 0, width: c.right - c.left, height: 800, right: c.right, bottom: 800, toJSON() {} } as DOMRect;
    });
    const store = createAppStore(fakeApi({}));
    render(<StoreContext.Provider value={store}><div><div className={cls} style={style} /><WallBackdrop backdrop={backdrop} /></div></StoreContext.Provider>);
    await act(async () => {});
    flush();
  };

  it("hands the shader a roomy transcript column's bounds, padded and feathered as the transcript's track is", async () => {
    await draw("transcript-col");
    expect(clears.at(-1)).toEqual({ x0: 240 - TRACK.pad, x1: 760 + TRACK.pad, feather: TRACK.feather });
  });

  it("does the same for a page's content column, and follows it when the pane resizes", async () => {
    await draw("page-content");
    expect(clears.at(-1)).toEqual({ x0: 240 - TRACK.pad, x1: 760 + TRACK.pad, feather: TRACK.feather });
    column.left = 200; column.right = 700;
    resizeTo(900);
    expect(clears.at(-1)).toEqual({ x0: 200 - TRACK.pad, x1: 700 + TRACK.pad, feather: TRACK.feather });
  });

  it("clears a padded column's content box, not its padding", async () => {
    column.left = 0; column.right = 1000;
    await draw("page-content", { paddingLeft: 300, paddingRight: 300 });
    expect(clears.at(-1)).toEqual({ x0: 300 - TRACK.pad, x1: 700 + TRACK.pad, feather: TRACK.feather });
  });

  it("fits the pad and feather into the gutter a wide page leaves, so the wall shows at the pane's edges", async () => {
    column.left = 0; column.right = 1000;
    await draw("page-content", { paddingLeft: 100, paddingRight: 120 });
    // The narrower side's gutter, 100: the whole pad, and the feather only to the pane's edge.
    expect(clears.at(-1)).toEqual({ x0: 100 - TRACK.pad, x1: 880 + TRACK.pad, feather: 100 - TRACK.pad });
  });

  it("leaves a narrow split pane's edges dithered, with the clear stopping short of them", async () => {
    column.left = 16; column.right = 984;
    await draw("transcript-col");
    expect(clears.at(-1)).toEqual({ x0: 8, x1: 992, feather: 8 });
  });

  it("clears the Library between the inset its rows are padded by, which the page names for the wall", async () => {
    const css = readFileSync(join(__dirname, "../../styles/library.css"), "utf8");
    const page = css.match(/^\.libpage\.page-content \{([^}]*)\}/m)?.[1] ?? "";
    const inset = Object.fromEntries([...page.matchAll(/(--reading-inset-\w+):\s*([^;]+)/g)].map((m) => [m[1], m[2]]));
    expect(css).toMatch(/\.libpage \.lp-head \{[^}]*padding: \S+ var\(--reading-inset-right\) \S+ var\(--reading-inset-left\)/);
    column.left = 0; column.right = 1000;
    await draw("page-content", inset as CSSProperties);
    // Rows inset 40 and 32: the narrower gutter, 32, holds half of it as pad and the rest as feather.
    expect(clears.at(-1)).toEqual({ x0: 40 - 16, x1: 1000 - 32 + 16, feather: 16 });
  });

  it("leaves the whole wall dithered while the pane has no column, as the hero is", async () => {
    await draw("somewhere-else");
    expect(clears.at(-1)).toBeUndefined();
  });
});
