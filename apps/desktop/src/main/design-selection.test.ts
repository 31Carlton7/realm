import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_DESIGN_SELECTION_JS, DESIGN_ASK_BINDING, DESIGN_SELECTION_HOST, designEditScript, designPendingScript, designSelectionScript, pickerScript } from "./browser-agent";

const theme = { canvas: "#fff", bar: "#fff", ink: "#111", ink2: "#555", ink3: "#888", fill2: "#eee", line: "#ddd", accent: "#0a84ff", accentTint: "#e8f3fe", accentInk: "#0060df", onAccent: "#fff", askFill: "#fff", raised: "none", radius: "19.2px" };
const asks: unknown[] = [];
(window as unknown as Record<string, unknown>)[DESIGN_ASK_BINDING] = (payload: string) => asks.push(JSON.parse(payload));
const host = () => document.querySelector(DESIGN_SELECTION_HOST) as HTMLElement | null;
const text = (selector: string) => host()?.shadowRoot?.querySelector(selector)?.textContent;

function button() {
  const el = document.createElement("button");
  el.id = "cta";
  el.style.borderTopLeftRadius = "6px";
  el.getBoundingClientRect = () => ({ x: 20, y: 30, left: 20, top: 30, width: 168, height: 44, right: 188, bottom: 74, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(el);
}

afterEach(() => { asks.length = 0; document.body.innerHTML = ""; document.documentElement.querySelectorAll(DESIGN_SELECTION_HOST).forEach((n) => n.remove()); });

describe("design mode's selection, as the page draws it", () => {
  it("outlines the element with four handles, its size, and the path to it", () => {
    button();
    new Function(designSelectionScript({ selector: "#cta", name: "button", parents: ["body", "main", "main > div"], accent: "#0a84ff", theme }))();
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

  // No see-through surfaces (12-05): the path bar and the Ask box are opaque, in the colours handed over.
  it("draws the path bar and the Ask box opaque, with nothing blurred behind them", () => {
    const script = designSelectionScript({ selector: "#cta", name: "button", parents: [], accent: "#0a84ff", theme: { ...theme, bar: "#101010", askFill: "#202020" } });
    expect(script).not.toContain("backdrop-filter");
    expect(script).toContain('"bar":"#101010"');
    expect(script).toContain('"askFill":"#202020"');
  });

  it("is replaced by the next selection and removed by the clear", () => {
    button();
    const spec = { selector: "#cta", name: "button", parents: [], accent: "#0a84ff", theme };
    new Function(designSelectionScript(spec))();
    new Function(designSelectionScript(spec))();
    expect(document.querySelectorAll(DESIGN_SELECTION_HOST)).toHaveLength(1);
    new Function(CLEAR_DESIGN_SELECTION_JS)();
    expect(host()).toBeNull();
  });

  it("draws nothing for a selector that finds nothing", () => {
    new Function(designSelectionScript({ selector: "#gone", name: "x", parents: [], accent: "#0a84ff", theme }))();
    expect(host()).toBeNull();
  });

  it("draws the outline and handles in the accent it is given, and the tag on the accent's fill", () => {
    button();
    const lavender = { ...theme, accent: "#8c6bb8", onAccent: "#191724" };
    const script = designSelectionScript({ selector: "#cta", name: "button", parents: [], accent: "#c4a7e7", theme: lavender });
    expect(script).not.toContain("3a83f7");
    new Function(script)();
    const css = host()!.shadowRoot!.querySelector("style")!.textContent!;
    expect(css).toContain(".sel{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px solid #c4a7e7}");
    expect(css).toMatch(/\.h\{[^}]*background:#fff;border:1.5px solid #c4a7e7/);
    expect(css).toMatch(/\.tag\{[^}]*color:#191724;background:#8c6bb8\}/);
  });

  it("hovers in the accent only in design mode, with the tag on the theme's fill and ink", () => {
    const design = pickerScript("rgb(1, 2, 3)", { accent: "#8c6bb8", onAccent: "#191724" });
    expect(design).toContain('const DESIGN = {"fill":"#8c6bb8","ink":"#191724"};');
    expect(design).not.toContain("3a83f7");
    expect(design).not.toContain("58 131 247");
    expect(pickerScript("rgb(1, 2, 3)")).toContain("const DESIGN = null;");
  });
});

describe("the Ask box under the selection", () => {
  const draw = () => { button(); new Function(designSelectionScript({ selector: "#cta", name: "button", parents: ["body"], accent: "#0a84ff", theme, model: "Opus 5.5" }))(); return host()!.shadowRoot!; };
  const type = (root: ShadowRoot, text: string) => {
    const input = root.querySelector("textarea")!;
    input.value = text;
    input.dispatchEvent(new Event("input"));
    return input;
  };

  it("sits under the element, scoped to it by its chip, with the session's model", () => {
    const root = draw();
    expect(root.querySelector(".target")?.textContent).toBe("button");
    expect(root.querySelector(".model")?.textContent).toBe("Opus 5.5");
    expect((root.querySelector(".ask") as HTMLElement).style.transform).toBe("translate(16px,96px)");
  });

  it("applies on Return, and hands the prompt to the main prompter from its own button", () => {
    const root = draw();
    const send = root.querySelector('[aria-label="Apply design edit"]') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    type(root, "Make it a pill").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    type(root, "Bluer");
    (root.querySelector('[aria-label="Send to the main prompter"]') as HTMLButtonElement).click();
    expect(asks).toEqual([{ action: "apply", prompt: "Make it a pill" }, { action: "prompter", prompt: "Bluer" }]);
    expect(root.querySelector("textarea")!.value).toBe("");
  });

  it("turns into the running edit while one applies, with a stop", () => {
    const root = draw();
    new Function(designPendingScript({ file: "Hero.tsx", model: "Opus 5.5", elapsed: "6s", said: "Make it a pill" }))();
    expect(root.querySelector(".ask")!.hasAttribute("data-pending")).toBe(true);
    expect(root.querySelector(".sel")!.hasAttribute("data-pending")).toBe(true);
    expect(root.querySelector(".working")?.textContent).toContain("Editing Hero.tsx6s");
    expect(root.querySelector(".said")?.textContent).toBe("Make it a pill");
    (root.querySelector('[aria-label="Stop the design edit"]') as HTMLButtonElement).click();
    expect(asks).toEqual([{ action: "stop" }]);
    new Function(designPendingScript(null))();
    expect(root.querySelector(".ask")!.hasAttribute("data-pending")).toBe(false);
  });
});

describe("an inspector edit on the live page", () => {
  it("sets the property on the element, and its text only when it has no children", () => {
    button();
    const el = document.querySelector("#cta") as HTMLElement;
    el.textContent = "Get started";
    expect(new Function(`return ${designEditScript("#cta", [{ prop: "border-radius", value: "9999px" }, { prop: "text", value: "Start free trial" }])}`)()).toBe(true);
    expect(el.style.getPropertyValue("border-radius")).toBe("9999px");
    expect(el.textContent).toBe("Start free trial");
    el.innerHTML = "<span>icon</span>Go";
    new Function(designEditScript("#cta", [{ prop: "text", value: "Gone" }]))();
    expect(el.textContent).toBe("iconGo");
    expect(new Function(`return ${designEditScript("#missing", [{ prop: "color", value: "#fff" }])}`)()).toBe(false);
  });
});
