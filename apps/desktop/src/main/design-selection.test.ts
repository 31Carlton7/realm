import { srgbLuminance } from "@realm/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_DESIGN_SELECTION_JS, DESIGN_ASK_BINDING, DESIGN_SELECTION_HOST, designDotsScript, designEditScript, designPendingScript, designSelectionScript, pickerScript } from "./browser-agent";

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

describe("the selection's line against the page", () => {
  const ROSE = "#c4a7e7";
  const lum = (hex: string) => srgbLuminance([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  const hex = (rgb: string) => "#" + rgb.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const lines = () => [...host()!.shadowRoot!.querySelectorAll<HTMLElement>(".sel, .h")].map((n) => hex(n.style.borderColor));
  const draw = (page: string) => {
    document.body.style.backgroundColor = page;
    document.elementsFromPoint = () => [document.body, document.documentElement];
    button();
    new Function(designSelectionScript({ selector: "#cta", name: "button", parents: [], accent: ROSE, theme: { ...theme, accent: "#8c6bb8", onAccent: "#191724" } }))();
  };
  afterEach(() => { delete (document as { elementsFromPoint?: unknown }).elementsFromPoint; document.body.style.backgroundColor = ""; });

  it("floors the outline and all four handles on white, pending too, and keeps the accent on #121212", () => {
    draw("#ffffff");
    const [line, ...handles] = lines();
    expect(line).not.toBe(ROSE);
    expect((lum("#ffffff") + 0.05) / (lum(line!) + 0.05)).toBeGreaterThanOrEqual(3);
    expect(handles).toEqual([line, line, line, line]);
    new Function(designPendingScript({ file: "Hero.tsx", model: "Opus 5.5", elapsed: "6s", said: "Make it a pill" }))();
    expect(lines()).toEqual([line, line, line, line, line]);
    draw("#121212");
    expect(lines()).toEqual([ROSE, ROSE, ROSE, ROSE, ROSE]);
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

  it("keeps what is typed as a comment while Comment is on, left of Send to the main prompter", () => {
    const root = draw();
    const labels = [...root.querySelectorAll(".ctl button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Keep it as a comment", "Send to the main prompter", "Apply design edit"]);
    const comment = root.querySelector('[aria-label="Keep it as a comment"]') as HTMLButtonElement;
    comment.click();
    expect(comment.getAttribute("aria-pressed")).toBe("true");
    type(root, "Feels heavy").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    comment.click();
    type(root, "Make it a pill").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(asks).toEqual([{ action: "comment", prompt: "Feels heavy" }, { action: "apply", prompt: "Make it a pill" }]);
  });

  it("outlines every shift-clicked element, and its chip counts them", () => {
    button();
    const heading = document.createElement("h1");
    heading.getBoundingClientRect = () => ({ x: 20, y: 120, left: 20, top: 120, width: 300, height: 40, right: 320, bottom: 160, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(heading);
    new Function(designSelectionScript({ selector: "#cta", name: "Button", parents: ["body"], accent: "#0a84ff", theme, others: ["body > h1", "#cta"] }))();
    const root = host()!.shadowRoot!;
    expect(root.querySelector(".target")?.textContent).toBe("2 elements");
    const also = root.querySelectorAll(".also");
    expect(also).toHaveLength(1);
    expect((also[0] as HTMLElement).style.transform).toBe("translate(16px,116px)");
    expect(root.querySelectorAll(".sel")).toHaveLength(1);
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
  it("puts back the inline value the element had before its first edit when an edit is dropped", () => {
    button();
    const el = document.querySelector("#cta") as HTMLElement;
    el.style.setProperty("color", "red");
    new Function(designEditScript("#cta", [{ prop: "color", value: "#ffffff" }, { prop: "border-radius", value: "9999px" }]))();
    new Function(designEditScript("#cta", [{ prop: "color", value: "#000000" }]))();
    new Function(designEditScript("#cta", [{ prop: "color", value: "" }, { prop: "border-radius", value: "" }]))();
    expect(el.style.getPropertyValue("color")).toBe("red");
    expect(el.style.getPropertyPriority("color")).toBe("");
    expect(el.style.getPropertyValue("border-radius")).toBe("");
  });
});

describe("the pending dots", () => {
  it("dots each other element with pending edits at its top right, and none on the selection", () => {
    button();
    const card = document.createElement("div");
    card.id = "card";
    document.body.append(card);
    card.getBoundingClientRect = () => ({ x: 20, y: 200, left: 20, top: 200, width: 200, height: 100, right: 220, bottom: 300, toJSON: () => ({}) }) as DOMRect;
    new Function(designSelectionScript({ selector: "#cta", name: "button", parents: [], accent: "#0a84ff", theme }))();
    new Function(designDotsScript(["#card", "#cta"]))();
    const dots = [...host()!.shadowRoot!.querySelectorAll<HTMLElement>(".dot")];
    expect(dots).toHaveLength(1);
    expect(dots[0]!.style.transform).toBe("translate(218px,194px)");
    new Function(designDotsScript([]))();
    expect(host()!.shadowRoot!.querySelectorAll(".dot")).toHaveLength(0);
  });
});
