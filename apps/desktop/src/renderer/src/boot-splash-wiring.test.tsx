import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import "./panes";
import { Main, ThemeBridge } from "./App";
import { resetBootSplashForTests } from "./boot-splash";
import { StoreContext, createAppStore } from "./state/store";
import { fakeApi } from "./state/store.test-fakes";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetBootSplashForTests();
  document.getElementById("boot")?.remove();
});

/* The boot mark stands until the booted window has been drawn. THE mutant is Main never taking it
   down, which leaves the ground and the mark over a finished app until the limit runs out. */
it("takes the boot mark down once the booted window is drawn", async () => {
  document.body.insertAdjacentHTML("afterbegin", '<div id="boot"></div>');
  const store = createAppStore(fakeApi());
  render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(false);
  await act(async () => { await store.getState().boot(); });
  await waitFor(() => expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(true));
});

/* jsdom has no canvas, so the one pixel each colour is painted on is a stand-in that reads back
   every fill as the same grey. THE mutant is the bridge never handing them on, which leaves every
   later window opening on Realm's own theme rather than the person's. */
it("keeps the booted theme's colours for the next window's boot mark", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "", fillRect: () => {}, getImageData: () => ({ data: new Uint8ClampedArray([20, 22, 26, 255]) }),
  } as unknown as CanvasRenderingContext2D);
  const setBootColors = vi.fn();
  vi.stubGlobal("realm", { setBootColors });
  const store = createAppStore(fakeApi());
  render(<StoreContext.Provider value={store}><ThemeBridge /></StoreContext.Provider>);
  expect(setBootColors).not.toHaveBeenCalled();
  await act(async () => { await store.getState().boot(); });
  expect(setBootColors).toHaveBeenLastCalledWith({ ground: "#14161a", mark: "#14161a", shine: "#14161a" });
});
