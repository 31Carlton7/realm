import { afterEach, describe, expect, it, vi } from "vitest";
import { flipPlaces, flipPlay } from "./flip";

/** A scroller of items laid out at the tops given, 40px tall, in a 200px viewport. */
function list(tops: Record<string, number>) {
  const scroller = document.createElement("div");
  Object.defineProperty(scroller, "scrollTop", { value: 0, configurable: true });
  scroller.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 }) as DOMRect;
  for (const [id, top] of Object.entries(tops)) {
    const el = document.createElement("div");
    el.dataset.entry = id;
    Object.defineProperty(el, "offsetHeight", { value: 40 });
    el.getBoundingClientRect = () => ({ left: 0, top: tops[id], width: 300, height: 40 }) as DOMRect;
    el.animate = vi.fn() as unknown as HTMLElement["animate"];
    scroller.append(el);
  }
  return scroller;
}
/** The motion tokens as the root computes them. */
function tokens(values: Record<string, string>) {
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ getPropertyValue: (name: string) => values[name] ?? "" } as CSSStyleDeclaration);
}
const item = (scroller: HTMLElement, id: string) => scroller.querySelector<HTMLElement>(`[data-entry="${id}"]`)!;

describe("a reordered list travels to its new order (FLIP)", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("starts each moved item from where it stood, fades in a new one, and leaves the unmoved still", () => {
    tokens({ "--dur-move": "320ms", "--spring-smooth": "linear(0, 1)" });
    const tops = { a: 0, b: 40, c: 80 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    tops.a = 40; tops.b = 0; // a and b swap; c stays
    const fresh = list({ n: 120 }).firstElementChild as HTMLElement;
    scroller.append(fresh);
    flipPlay(scroller, before);
    expect(item(scroller, "a").animate).toHaveBeenCalledWith([expect.objectContaining({ transform: "translate(0px, -40px)" }), expect.objectContaining({ transform: "none" })], { duration: 320, easing: "linear(0, 1)" });
    expect(item(scroller, "b").animate).toHaveBeenCalledWith([expect.objectContaining({ transform: "translate(0px, 40px)" }), expect.objectContaining({ transform: "none" })], expect.anything());
    expect(item(scroller, "c").animate).not.toHaveBeenCalled();
    expect(fresh.animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.anything());
  });

  it("reads the duration the built stylesheet writes in seconds", () => {
    for (const written of [".22s", "220ms"]) {
      tokens({ "--dur-move": written });
      const tops = { a: 0, b: 40 };
      const scroller = list(tops);
      const before = flipPlaces(scroller);
      tops.a = 40; tops.b = 0;
      flipPlay(scroller, before);
      expect(item(scroller, "a").animate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 220 }));
      vi.restoreAllMocks();
    }
  });

  it("fades in a tile that arrives from below the fold, and lets an on-screen tile travel", () => {
    tokens({ "--dur-move": ".22s" });
    const tops = { a: 0, b: 40, far: 4000 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    tops.far = 0; tops.a = 40; tops.b = 4000; // far comes up to the top, a moves down one, b leaves the screen
    flipPlay(scroller, before);
    expect(item(scroller, "far").animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.anything());
    expect(item(scroller, "far").animate).toHaveBeenCalledTimes(1);
    expect(item(scroller, "a").animate).toHaveBeenCalledWith([expect.objectContaining({ transform: "translate(0px, -40px)" }), expect.objectContaining({ transform: "none" })], expect.anything());
    expect(item(scroller, "b").animate).not.toHaveBeenCalled();
  });

  /** Every item's animate calls, by id. */
  const calls = (scroller: HTMLElement) => Object.fromEntries([...scroller.querySelectorAll<HTMLElement>("[data-entry]")]
    .map((el) => [el.dataset.entry!, (el.animate as unknown as ReturnType<typeof vi.fn>).mock.calls.length]));

  it("cuts to a page that is mostly new: nothing travels and nothing fades", () => {
    tokens({ "--dur-move": ".22s" });
    // a to e fill the 200px screen; v to z wait below the fold.
    const tops: Record<string, number> = { a: 0, b: 40, c: 80, d: 120, e: 160, v: 4000, w: 4040, x: 4080, y: 4120, z: 4160 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    // a moves down a row; v to y come up and take the rest; b to e leave the screen.
    Object.assign(tops, { v: 0, a: 40, w: 80, x: 120, y: 160, b: 4000, c: 4040, d: 4080, e: 4120 });
    flipPlay(scroller, before);
    expect(calls(scroller)).toEqual({ a: 0, b: 0, c: 0, d: 0, e: 0, v: 0, w: 0, x: 0, y: 0, z: 0 });
  });

  it("lets a page that is mostly the same glide, and fades in its few arrivals", () => {
    tokens({ "--dur-move": ".22s" });
    const tops: Record<string, number> = { a: 0, b: 40, c: 80, d: 120, e: 160, z: 4000 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    // z comes up to the top, a to d move down a row, e leaves the screen.
    Object.assign(tops, { z: 0, a: 40, b: 80, c: 120, d: 160, e: 4000 });
    flipPlay(scroller, before);
    for (const id of ["a", "b", "c", "d"]) {
      expect(item(scroller, id).animate).toHaveBeenCalledWith([expect.objectContaining({ transform: "translate(0px, -40px)" }), expect.objectContaining({ transform: "none" })], expect.anything());
    }
    expect(item(scroller, "z").animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.anything());
    expect(item(scroller, "e").animate).not.toHaveBeenCalled();
  });

  it("counts exactly half still on screen as a reshuffle, and one fewer as a new page", () => {
    tokens({ "--dur-move": ".22s" });
    // Half: a and b stay on screen, y and z arrive.
    const half: Record<string, number> = { a: 0, b: 40, c: 80, d: 120, y: 4000, z: 4040 };
    const even = list(half);
    const evenBefore = flipPlaces(even);
    Object.assign(half, { y: 0, z: 40, a: 80, b: 120, c: 4000, d: 4040 });
    flipPlay(even, evenBefore);
    expect(calls(even)).toEqual({ a: 1, b: 1, c: 0, d: 0, y: 1, z: 1 });

    // Two of five: a and b stay on screen, x, y and z arrive.
    const under: Record<string, number> = { a: 0, b: 40, c: 80, d: 120, e: 160, x: 4000, y: 4040, z: 4080 };
    const odd = list(under);
    const oddBefore = flipPlaces(odd);
    Object.assign(under, { x: 0, y: 40, z: 80, a: 120, b: 160, c: 4000, d: 4040, e: 4080 });
    flipPlay(odd, oddBefore);
    expect(calls(odd)).toEqual({ a: 0, b: 0, c: 0, d: 0, e: 0, x: 0, y: 0, z: 0 });
  });

  it("lifts the item that travels farthest over the ones stepping aside for it", () => {
    tokens({ "--dur-move": ".22s" });
    const tops = { a: 0, b: 40, c: 80 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    tops.c = 0; tops.a = 40; tops.b = 80; // c comes up two rows, a and b step down one
    flipPlay(scroller, before);
    expect(item(scroller, "c").animate).toHaveBeenCalledWith([{ transform: "translate(0px, 80px)", zIndex: 3 }, { transform: "none", zIndex: 3 }], expect.anything());
    expect(item(scroller, "a").animate).toHaveBeenCalledWith([{ transform: "translate(0px, -40px)", zIndex: 1 }, { transform: "none", zIndex: 1 }], expect.anything());
  });

  it("cuts to the new order under Reduce motion", () => {
    tokens({ "--dur-move": ".22s" });
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const tops = { a: 0, b: 40 };
    const scroller = list(tops);
    const before = flipPlaces(scroller);
    tops.a = 40; tops.b = 0;
    flipPlay(scroller, before);
    expect(item(scroller, "a").animate).not.toHaveBeenCalled();
  });
});
