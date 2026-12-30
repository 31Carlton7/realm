import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { overflows, pinsCrowd, usePinsCrowd } from "./tab-strip";

describe("pinned tabs crowding a strip", () => {
  it("crowd once their pinned widths pass the strip's share for them, and never with none", () => {
    // THE MUTANTS: the share ignored (pins keep their names until the strip is full), or the gap left out.
    expect(pinsCrowd(0, 120, 4, 100, 0.5)).toBe(false);
    expect(pinsCrowd(2, 120, 4, 600, 0.5)).toBe(false);
    expect(pinsCrowd(3, 120, 4, 600, 0.5)).toBe(true);
    expect(pinsCrowd(4, 120, 4, 992, 0.5)).toBe(false);
    expect(pinsCrowd(4, 120, 4, 990, 0.5)).toBe(true);
  });
});

describe("a strip running past its room", () => {
  it("runs over only once its content is more than a pixel past its box", () => {
    // A tab's width is fractional and the scroll width rounded, so an even split can read a pixel
    // over. THE MUTANTS: any pixel counted as running over (Show all tabs flickering in at an exact
    // fit), or the comparison turned round.
    expect(overflows(600, 600)).toBe(false);
    expect(overflows(601, 600)).toBe(false);
    expect(overflows(602, 600)).toBe(true);
    expect(overflows(400, 600)).toBe(false);
  });
});

describe("a strip watching its pins", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("reads the pinned tokens once through a run of resizes, and still answers to the width", () => {
    /* The strip resizes on every frame of a divider drag. THE MUTANTS: the styles read on every
       resize (a style pass per frame), or the width read once with them, so a narrowed strip never crowds. */
    let resized = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
    const el = document.createElement("div");
    el.style.setProperty("--tab-w-pinned", "120px");
    el.style.setProperty("--tab-pins-share", "0.5");
    el.style.columnGap = "4px";
    let width = 1000;
    vi.spyOn(el, "clientWidth", "get").mockImplementation(() => width);
    // A computed style is live: each property read off it is a style pass too, so those are counted.
    let reads = 0;
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((e: Element) => new Proxy(real(e), {
      get: (t, k) => { reads++; const v = Reflect.get(t, k); return typeof v === "function" ? v.bind(t) : v; },
    }));
    const { result } = renderHook(() => usePinsCrowd({ current: el }, 3));
    expect(result.current).toBe(false);
    const once = reads;
    for (let i = 0; i < 10; i++) act(() => { width = 1000 - i; resized(); });
    expect(reads).toBe(once);
    act(() => { width = 600; resized(); });
    expect(result.current).toBe(true);
  });

  it("watches nothing while there are no pins", () => {
    // THE MUTANT: the observer kept with no pins, measuring on every frame for an answer that is always no.
    const observe = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe = observe; disconnect() {} });
    const { result } = renderHook(() => usePinsCrowd({ current: document.createElement("div") }, 0));
    expect(result.current).toBe(false);
    expect(observe).not.toHaveBeenCalled();
  });
});
