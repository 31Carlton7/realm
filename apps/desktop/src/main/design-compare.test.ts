import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_DESIGN_COMPARE_JS, DESIGN_COMPARE_BINDING, DESIGN_COMPARE_HOST, PICK_BINDING, designCompareScript, pickerScript } from "./browser-agent";
import type { DesignCompare } from "@realm/contracts";

const theme = { canvas: "#fff", bar: "#fff", ink: "#111", ink2: "#555", ink3: "#888", fill2: "#eee", line: "#ddd", accent: "#0a84ff", accentTint: "#e8f3fe", accentInk: "#0060df", onAccent: "#fff", askFill: "#fff", raised: "none", radius: "19.2px" };
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const said: string[] = [];
(window as unknown as Record<string, unknown>)[DESIGN_COMPARE_BINDING] = (payload: string) => said.push(payload);
const host = () => document.querySelector(DESIGN_COMPARE_HOST) as HTMLElement | null;
const part = (sel: string) => host()!.shadowRoot!.querySelector(sel) as HTMLElement;
const draw = (spec: Partial<DesignCompare>) => new Function(designCompareScript({ mode: "overlay", image: PNG, selector: null, width: 1440, opacity: 0.5, at: 0.5, label: "Hero / Desktop", theme, ...spec }))();

function hero() {
  const el = document.createElement("section");
  el.id = "hero";
  el.getBoundingClientRect = () => ({ x: 40, y: 120, left: 40, top: 120, width: 800, height: 400, right: 840, bottom: 520, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(el);
}

afterEach(() => { said.length = 0; document.body.innerHTML = ""; new Function(CLEAR_DESIGN_COMPARE_JS)(); });

describe("Compare, as the page draws it", () => {
  it("Overlay lays the frame on the selected element at its width, at the opacity asked, and lets presses through", () => {
    hero();
    draw({ selector: "#hero", opacity: 0.3 });
    expect(host()!.style.cssText).toContain("pointer-events: none");
    expect(host()!.style.left).toBe("40px");
    expect(host()!.style.top).toBe("120px");
    expect(host()!.style.width).toBe("800px");
    expect(part(".frame img").getAttribute("src")).toBe(PNG);
    expect(part(".frame").style.opacity).toBe("0.3");
    expect(part(".frame").style.clipPath).toBe("none");
  });

  it("with nothing selected stands at the page's top left at the frame's width", () => {
    draw({});
    expect([host()!.style.left, host()!.style.top, host()!.style.width]).toEqual(["0px", "0px", "1440px"]);
  });

  it("is drawn once: a redraw without the picture keeps it", () => {
    draw({});
    draw({ image: undefined, opacity: 0.9 });
    expect(document.querySelectorAll(DESIGN_COMPARE_HOST)).toHaveLength(1);
    expect(part(".frame img").getAttribute("src")).toBe(PNG);
    expect(part(".frame").style.opacity).toBe("0.9");
  });

  it("Swipe shows the frame left of the line, and the arrow keys move the line", () => {
    draw({ mode: "swipe", at: 0.5 });
    expect(part(".frame").style.clipPath).toBe("inset(0 50% 0 0)");
    const knob = part(".knob");
    expect(knob.getAttribute("role")).toBe("slider");
    knob.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(knob.getAttribute("aria-valuenow")).toBe("51");
    knob.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(knob.getAttribute("aria-valuenow")).toBe("41");
    knob.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(part(".frame").style.clipPath).toBe("inset(0 0% 0 0)");
    // A redraw with a new opacity keeps where the line was moved to.
    draw({ mode: "swipe", at: 0.5, image: undefined, opacity: 0.2 });
    expect(knob.getAttribute("aria-valuenow")).toBe("100");
  });

  it("Escape takes it off the page and says so, once", () => {
    draw({ mode: "swipe" });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host()).toBeNull();
    expect(said).toEqual(["off"]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(said).toEqual(["off"]);
  });

  it("design mode's picker leaves Escape to Compare while it is up, and takes it back after", () => {
    const picks: string[] = [];
    (window as unknown as Record<string, unknown>)[PICK_BINDING] = (payload: string) => picks.push(payload);
    new Function(pickerScript("#0a84ff", { accent: "#0a84ff", onAccent: "#fff" }))();
    draw({});
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(said).toEqual(["off"]);
    expect(picks).toEqual([]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(picks).toEqual([""]);
  });

  it("is cleared by the pane", () => {
    draw({});
    new Function(CLEAR_DESIGN_COMPARE_JS)();
    expect(host()).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(said).toEqual([]);
  });
});
