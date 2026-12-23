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
    expect(item(scroller, "a").animate).toHaveBeenCalledWith([{ transform: "translate(0px, -40px)" }, { transform: "none" }], { duration: 320, easing: "linear(0, 1)" });
    expect(item(scroller, "b").animate).toHaveBeenCalledWith([{ transform: "translate(0px, 40px)" }, { transform: "none" }], expect.anything());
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
    expect(item(scroller, "a").animate).toHaveBeenCalledWith([{ transform: "translate(0px, -40px)" }, { transform: "none" }], expect.anything());
    expect(item(scroller, "b").animate).not.toHaveBeenCalled();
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
