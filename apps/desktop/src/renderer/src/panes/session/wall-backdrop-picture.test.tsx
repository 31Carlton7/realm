import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { WallBackdrop } from "./WallBackdrop";
import type { Backdrop } from "./backdrop-gallery";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

/* jsdom has no WebGL and no image decoding: the renderer records what it is given, and a bitmap is a
   numbered stand-in that records being closed. */
const used: unknown[] = [];
vi.mock("./wall-gl", async (actual) => ({
  ...(await actual<typeof import("./wall-gl")>()),
  WallRenderer: class {
    use(img: unknown) { used.push(img); }
    draw() {}
    destroy() {}
  },
  wallSample: vi.fn(() => new Uint8ClampedArray(4)),
}));
vi.mock("./hero-backdrop", async (actual) => ({
  ...(await actual<typeof import("./hero-backdrop")>()),
  readPalette: () => ({ ground: [0.1, 0.1, 0.1], ink: [0.9, 0.9, 0.9], accent: [0.3, 0.5, 0.9], dark: true }),
}));
vi.mock("./backdrop-picture", () => ({ pictureFor: async () => ({ key: "wave.jpg", url: "wave.jpg" }) }));

const bitmaps: { n: number; width: number; height: number; close: ReturnType<typeof vi.fn> }[] = [];
const backdrop = { key: "wave", effect: "dither", moves: false, image: { light: "wave.jpg", dark: "wave.jpg" }, loop: null } as Backdrop;

beforeEach(() => {
  used.length = 0;
  bitmaps.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("createImageBitmap", vi.fn(async () => { const b = { n: bitmaps.length, width: 10, height: 10, close: vi.fn() }; bitmaps.push(b); return b; }));
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} };
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = async () => {};
});
afterEach(() => {
  // Whatever a test left shown goes, and its picture with it.
  cleanup();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

function walls(store = createAppStore(fakeApi({}))) {
  return (shown: boolean[]) => <StoreContext.Provider value={store}>{shown.map((s, i) => <WallBackdrop key={i} backdrop={backdrop} shown={s} />)}</StoreContext.Provider>;
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

describe("the wallpaper's picture across chat switches", () => {
  it("is decoded once and uploaded again from the same pixels when a chat is switched away from and back to", async () => {
    const view = walls();
    const r = render(view([true]));
    await settle();
    r.rerender(view([false]));
    await settle();
    r.rerender(view([true]));
    await settle();
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    expect(used).toEqual([bitmaps[0], bitmaps[0]]);
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();
  });

  it("is kept while any wall shows it, and closed a while after none does", async () => {
    const view = walls();
    const r = render(view([true, true]));
    await settle();
    r.rerender(view([true, false]));
    await settle();
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();

    r.rerender(view([false, false]));
    await settle();
    vi.advanceTimersByTime(9_000);
    await settle();
    expect(bitmaps[0]!.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    await settle();
    expect(bitmaps[0]!.close).toHaveBeenCalledTimes(1);

    r.rerender(view([true, false]));
    await settle();
    expect(createImageBitmap).toHaveBeenCalledTimes(2);
    expect(used.at(-1)).toBe(bitmaps[1]);
  });
});
