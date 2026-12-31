import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { BACKGROUND_SETTING } from "@realm/contracts";
import { SessionBackdrop } from "./HeroBackdrop";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

async function open(look: string, hero: boolean) {
  const store = createAppStore(fakeApi({ settings: { [BACKGROUND_SETTING]: look } }));
  await store.getState().boot();
  const view = render(<StoreContext.Provider value={store}><SessionBackdrop sessionId="s1" hero={hero} /></StoreContext.Provider>);
  await act(async () => {});
  return view.container;
}

describe("the wallpaper behind a session that has begun", () => {
  it("is the one wall canvas for a look, with no chat picture or loop over it", async () => {
    const c = await open("snow-cabin", false);
    expect(c.querySelectorAll("canvas[data-wall]")).toHaveLength(1);
    expect(c.querySelectorAll("canvas")).toHaveLength(1);
  });

  // jsdom has no WebGL, as a computer with no GPU has none.
  it("is the plain canvas colour, still shown, when it cannot be drawn", async () => {
    const wall = (await open("snow-cabin", false)).querySelector<HTMLCanvasElement>("canvas[data-wall]")!;
    expect(wall.hidden).toBe(false);
    expect(wall.dataset).toMatchObject({ plain: "", drawn: "" });
    expect([wall.width, wall.height, wall.getAttribute("style")]).toEqual([0, 0, null]);
  });

  it("leaves a two-tone empty session on the canvas colour the same way", async () => {
    const hero = (await open("haze", true)).querySelector<HTMLCanvasElement>("canvas.hero-backdrop")!;
    expect(hero.hidden).toBe(false);
    expect(hero.dataset.plain).toBe("");
  });

  it("is not there in the empty session, which keeps its colour", async () => {
    const c = await open("snow-cabin", true);
    expect(c.querySelector("canvas[data-wall]")).toBeNull();
  });
});
