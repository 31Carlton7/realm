import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { srgbLuminance } from "@realm/contracts";
import { ANNOTATE_ATTR, ANNOTATE_BINDING, annotatorScript } from "./browser-agent";
import { input, press } from "./overlay-dom.test-util";

/**
 * The annotator's page-side half, run as the page runs it — injected into a document and driven with
 * real events. jsdom has no layout, so `elementFromPoint` is answered by the test: "the pointer is over
 * this element". What is under test is everything the page decides on its own: what a click pins, what
 * it reports, what it swallows, and what each toolbar button does.
 */
type Report = { type: string; n?: number };

let reports: Report[];
let under: Element | null;
let pageClicks: number;

function arm(max = 8) {
  // The script is injected over CDP as one expression; this is the same string, run in this page.
  new Function(annotatorScript("rgb(76, 141, 255)", max))();
}
const toolbar = () => document.querySelector('[role="toolbar"][aria-label="Annotate"]') as HTMLElement | null;
const button = (name: string) => [...(toolbar()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const count = () => toolbar()?.querySelector("span")?.textContent ?? null;
/** Point at an element and click it, the way a hand does: the move first, then the click. */
function clickOn(el: Element) {
  under = el;
  input(window, new MouseEvent("mousemove", { clientX: 5, clientY: 5, bubbles: true }));
  return input(el, new MouseEvent("click", { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
}

let page: HTMLElement;

beforeEach(() => {
  reports = [];
  pageClicks = 0;
  under = null;
  // A fresh page per test, with its own click listener — one left on `body` would count every test's.
  page = document.createElement("main");
  page.innerHTML = '<ul><li id="a">One</li><li id="b">Two</li><li id="c">Three</li></ul><a id="link" href="#next">Next</a>';
  page.addEventListener("click", () => { pageClicks++; });
  document.body.appendChild(page);
  (window as unknown as Record<string, unknown>)[ANNOTATE_BINDING] = (payload: string) => reports.push(JSON.parse(payload) as Report);
  document.elementFromPoint = () => under;
});
afterEach(() => {
  (window as unknown as { __realmAnnotator?: { stop(): void } | null }).__realmAnnotator?.stop();
  page.remove();
});

const item = (id: string) => document.getElementById(id)!;

describe("the annotator, in the page", () => {
  it("arms with its toolbar in the page and nothing yet to send", () => {
    arm();
    expect(toolbar()).not.toBeNull();
    expect(count()).toBe("Annotating · click to pin");
    expect(button("Send").disabled).toBe(true);
    expect(button("Clear").disabled).toBe(true);
  });

  it("a click pins the element under the pointer, numbers it, and keeps it from the page", () => {
    arm();
    const click = clickOn(item("a"));
    expect(reports).toEqual([expect.objectContaining({ type: "pin", n: 1 })]);
    expect(item("a").getAttribute(ANNOTATE_ATTR)).toBe("1");
    expect(count()).toBe("Annotating · 1");
    expect(button("Send").disabled).toBe(false);
    // Pinning a link or a button changes nothing about the page under it.
    expect(click.defaultPrevented).toBe(true);
    expect(pageClicks).toBe(0);
    clickOn(item("link"));
    expect(location.hash).toBe("");
  });

  it("the presses before a click are kept from the page too, so pinning focuses and drags nothing", () => {
    arm();
    under = item("b");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    item("b").dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("each new click is the next number, and a second click on a pinned element adds nothing", () => {
    arm();
    clickOn(item("a")); clickOn(item("b")); clickOn(item("a"));
    expect(reports.map((r) => r.n)).toEqual([1, 2]);
    expect(item("b").getAttribute(ANNOTATE_ATTR)).toBe("2");
    expect(count()).toBe("Annotating · 2");
  });

  it("stops at the most one message carries, and says so instead of pinning", () => {
    /* THE mutant: no limit in the page. The ninth pin would be drawn, numbered and then silently
       missing from what Send carries, because main stops at the message's limit. */
    arm(2);
    clickOn(item("a")); clickOn(item("b")); clickOn(item("c"));
    expect(reports.map((r) => r.n)).toEqual([1, 2]);
    expect(item("c").hasAttribute(ANNOTATE_ATTR)).toBe(false);
    expect(count()).toBe("That is as many as one message carries");
  });

  it("reports nothing for a click, a toolbar press or an Escape the page's own script dispatched", () => {
    // THE MUTANT: drop the `isTrusted` gates, and a page pins what it likes and presses Send itself.
    arm();
    clickOn(item("a"));
    reports = [];
    item("b").click();
    item("c").dispatchEvent(new MouseEvent("click", { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
    for (const name of ["Send", "Clear", "Hide pins", "Stop annotating"]) button(name).click();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(reports).toEqual([]);
    expect(count()).toBe("Annotating · 1");
  });

  it("pins what the real pointer is over, not what a move the page dispatched pointed at", () => {
    // THE MUTANT: let an untrusted move aim the annotator, and a page swaps the person's pin for its own.
    arm();
    under = item("a");
    input(window, new MouseEvent("mousemove", { clientX: 5, clientY: 5, bubbles: true }));
    under = item("b");
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 5, clientY: 5, bubbles: true }));
    input(item("a"), new MouseEvent("click", { clientX: 5, clientY: 5, bubbles: true, cancelable: true }));
    expect(item("a").hasAttribute(ANNOTATE_ATTR)).toBe(true);
    expect(item("b").hasAttribute(ANNOTATE_ATTR)).toBe(false);
  });

  it("the toolbar's own buttons work — the page's clicks are taken, never the toolbar's", () => {
    /* THE mutant: swallow every click, toolbar included. Send would then do nothing at all. */
    arm();
    clickOn(item("a"));
    press(button("Send"));
    expect(reports.at(-1)).toEqual({ type: "send" });
    press(button("Stop annotating"));
    expect(reports.at(-1)).toEqual({ type: "close" });
  });

  it("Clear takes every pin off the page, and the next one is number 1 again", () => {
    arm();
    clickOn(item("a")); clickOn(item("b"));
    press(button("Clear"));
    expect(reports.at(-1)).toEqual({ type: "clear" });
    expect(document.querySelectorAll(`[${ANNOTATE_ATTR}]`)).toHaveLength(0);
    expect(count()).toBe("Annotating · click to pin");
    clickOn(item("c"));
    expect(reports.at(-1)).toEqual(expect.objectContaining({ type: "pin", n: 1 }));
  });

  it("Hide pins hides them and says how to bring them back", () => {
    arm();
    clickOn(item("a"));
    press(button("Hide pins"));
    expect(button("Show pins")).toBeDefined();
    press(button("Show pins"));
    expect(button("Hide pins")).toBeDefined();
  });

  it("Escape is a close, not a key for the page", () => {
    arm();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input(document.body, esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(reports).toEqual([{ type: "close" }]);
  });

  it("stopping takes the overlay and every stamp off, and the page gets its clicks back", () => {
    arm();
    clickOn(item("a"));
    (window as unknown as { __realmAnnotator: { stop(): void } }).__realmAnnotator.stop();
    expect(toolbar()).toBeNull();
    expect(item("a").hasAttribute(ANNOTATE_ATTR)).toBe(false);
    clickOn(item("b"));
    expect(pageClicks).toBe(1);
  });

  it("arming again replaces the last annotator rather than stacking a second one", () => {
    arm();
    arm();
    expect(document.querySelectorAll('[role="toolbar"][aria-label="Annotate"]')).toHaveLength(1);
  });
});

/* The hover's and the pins' lines hold 3:1 against both sides of them (mark-contrast.ts): the element
   they are drawn on and the page around it. The badges and Send are text on the accent, and keep it. */
describe("the annotator's lines against the page", () => {
  const ROSE = "#c4a7e7";
  const lum = (hex: string) => srgbLuminance([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  const hex = (rgb: string) => "#" + rgb.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const RECT = { x: 100, y: 100, left: 100, top: 100, width: 80, height: 30, right: 180, bottom: 130, toJSON: () => ({}) } as DOMRect;
  /** The element and the page around it, each its own colour; a point inside the element's rect is over both. */
  function paint(element: string, around: string) {
    const el = item("a");
    el.style.backgroundColor = element;
    page.style.backgroundColor = around;
    el.getBoundingClientRect = () => RECT;
    document.elementsFromPoint = (x: number, y: number) =>
      x >= RECT.left && x < RECT.right && y >= RECT.top && y < RECT.bottom ? [el, page, document.body] : [page, document.body];
    return el;
  }
  const marks = () => {
    const boxes = [...document.querySelectorAll<HTMLElement>("div")].filter((n) => n.style.borderRadius === "8px");
    return { hover: boxes[0]!, pin: boxes[1]! };
  };
  afterEach(() => { delete (document as { elementsFromPoint?: unknown }).elementsFromPoint; });

  for (const [inside, outside] of [["#ffffff", "#121212"], ["#121212", "#ffffff"]]) {
    it(`floors the hover and a pin when either side is light: ${inside} inside, ${outside} outside`, () => {
      new Function(annotatorScript(ROSE, 8))();
      clickOn(paint(inside!, outside!));
      const { hover, pin } = marks();
      for (const line of [hover, pin].map((n) => hex(n.style.borderColor))) {
        expect(line).not.toBe(ROSE);
        expect(ratio(line, "#ffffff")).toBeGreaterThanOrEqual(3);
      }
    });
  }

  it("keeps the accent on a dark page, and the badge and Send on the accent everywhere", () => {
    new Function(annotatorScript(ROSE, 8))();
    clickOn(paint("#121212", "#181818"));
    const { hover, pin } = marks();
    expect([hex(hover.style.borderColor), hex(pin.style.borderColor)]).toEqual([ROSE, ROSE]);
    new Function("window.__realmAnnotator.stop()")();
    new Function(annotatorScript(ROSE, 8))();
    clickOn(paint("#ffffff", "#ffffff"));
    const badge = marks().pin.firstElementChild as HTMLElement;
    expect(hex(badge.style.backgroundColor)).toBe(ROSE);
    expect(hex(button("Send").style.backgroundColor)).toBe(ROSE);
  });
});
