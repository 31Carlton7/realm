import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_DESIGN_SELECTION_JS, DESIGN_SELECTION_HOST, designSelectionScript, pickerScript } from "./browser-agent";

const theme = { canvas: "#fff", bar: "#fff", ink: "#111", ink2: "#555", fill2: "#eee", line: "#ddd" };
const host = () => document.querySelector(DESIGN_SELECTION_HOST) as HTMLElement | null;
const text = (selector: string) => host()?.shadowRoot?.querySelector(selector)?.textContent;

function button() {
  const el = document.createElement("button");
  el.id = "cta";
  el.style.borderTopLeftRadius = "6px";
  el.getBoundingClientRect = () => ({ x: 20, y: 30, left: 20, top: 30, width: 168, height: 44, right: 188, bottom: 74, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(el);
}

afterEach(() => { document.body.innerHTML = ""; document.documentElement.querySelectorAll(DESIGN_SELECTION_HOST).forEach((n) => n.remove()); });

describe("design mode's selection, as the page draws it", () => {
  it("outlines the element with four handles, its size, and the path to it", () => {
    button();
    new Function(designSelectionScript({ selector: "#cta", name: "button", parents: ["body", "main", "main > div"], theme }))();
    const root = host()!.shadowRoot!;
    expect(root.querySelectorAll(".h")).toHaveLength(4);
    expect(text(".d")).toBe("168 × 44");
    expect(text(".tag")).toContain("button");
    expect([...root.querySelectorAll(".bar .c")].map((c) => c.textContent)).toEqual(["…", "div", "button"]);
    expect(root.querySelector(".c.on")?.textContent).toBe("button");
    const sel = root.querySelector(".sel") as HTMLElement;
    expect(sel.style.transform).toBe("translate(16px,26px)");
    expect(sel.style.width).toBe("176px");
  });

  it("is replaced by the next selection and removed by the clear", () => {
    button();
    const spec = { selector: "#cta", name: "button", parents: [], theme };
    new Function(designSelectionScript(spec))();
    new Function(designSelectionScript(spec))();
    expect(document.querySelectorAll(DESIGN_SELECTION_HOST)).toHaveLength(1);
    new Function(CLEAR_DESIGN_SELECTION_JS)();
    expect(host()).toBeNull();
  });

  it("draws nothing for a selector that finds nothing", () => {
    new Function(designSelectionScript({ selector: "#gone", name: "x", parents: [], theme }))();
    expect(host()).toBeNull();
  });

  it("wears the mock's blue on hover only in design mode", () => {
    expect(pickerScript("rgb(1, 2, 3)", true)).toContain("const DESIGN = true;");
    expect(pickerScript("rgb(1, 2, 3)")).toContain("const DESIGN = false;");
  });
});
