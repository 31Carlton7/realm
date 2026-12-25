import { afterEach, expect, it, vi } from "vitest";
import { installPressTracking } from "./press-tracking";

let uninstall: () => void = () => {};
afterEach(() => { uninstall(); document.body.innerHTML = ""; });

const setup = (html = '<button id="b">Go</button>') => {
  document.body.innerHTML = html;
  const b = document.body.firstElementChild as HTMLElement;
  b.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30, x: 0, y: 0, toJSON: () => ({}) });
  uninstall = installPressTracking(document);
  return b;
};
/** jsdom has no PointerEvent; a MouseEvent under a pointer event's name carries everything read. */
const fire = (el: EventTarget, type: string, init: MouseEventInit) => {
  const e = new MouseEvent(type, { bubbles: true, button: 0, ...init });
  Object.defineProperty(e, "pointerType", { value: "mouse" });
  el.dispatchEvent(e);
};

/* THE mutants: the highlight not leaving when the pointer does, not coming back when it returns,
   and a press that outlives its release. */
it("follows the pointer for as long as the button is held", () => {
  const b = setup();
  fire(b, "pointerdown", { clientX: 10, clientY: 10 });
  expect(b.hasAttribute("data-pressed")).toBe(true);
  expect(b.hasAttribute("data-press-tracking")).toBe(true);
  fire(document, "pointermove", { clientX: 10, clientY: 200 });
  expect(b.hasAttribute("data-pressed")).toBe(false);
  expect(b.hasAttribute("data-press-tracking")).toBe(true);
  fire(document, "pointermove", { clientX: 50, clientY: 20 });
  expect(b.hasAttribute("data-pressed")).toBe(true);
  fire(document, "pointerup", { clientX: 50, clientY: 20 });
  expect(b.hasAttribute("data-pressed")).toBe(false);
  expect(b.hasAttribute("data-press-tracking")).toBe(false);
});

it("leaves disabled controls, other buttons than the primary, and plain content alone", () => {
  const b = setup('<button id="b" disabled>Go</button>');
  fire(b, "pointerdown", { clientX: 10, clientY: 10 });
  expect(b.hasAttribute("data-pressed")).toBe(false);
  const c = setup();
  fire(c, "pointerdown", { clientX: 10, clientY: 10, button: 2 });
  expect(c.hasAttribute("data-pressed")).toBe(false);
  const p = setup("<p>text</p>");
  fire(p, "pointerdown", { clientX: 10, clientY: 10 });
  expect(p.hasAttribute("data-pressed")).toBe(false);
});

it("lets go when the window does — a release that lands in another app never reaches the page", () => {
  const b = setup();
  fire(b, "pointerdown", { clientX: 10, clientY: 10 });
  window.dispatchEvent(new Event("blur"));
  expect(b.hasAttribute("data-pressed")).toBe(false);
  expect(b.hasAttribute("data-press-tracking")).toBe(false);
});

/* A Library row's fill is styled on the row, not found through `:has()` on the button's press. THE
   mutants: the row left unmarked by the pointer, a row that keeps its fill when the pointer is dragged
   off or let go, and the keyboard's press not reaching the row, or reaching it when Quick Look took
   the Space. */
const row = () => {
  const b = setup('<div class="li"><button class="library-open" data-press-row=""></button><button class="more"></button></div>').firstElementChild as HTMLElement;
  b.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30, x: 0, y: 0, toJSON: () => ({}) });
  return { li: b.parentElement!, open: b, more: b.nextElementSibling as HTMLElement };
};

it("marks the row a row-wide control is pressed on, for as long as the pointer holds it there", () => {
  const { li, open } = row();
  fire(open, "pointerdown", { clientX: 10, clientY: 10 });
  expect(li.hasAttribute("data-pressed")).toBe(true);
  expect(li.hasAttribute("data-press-tracking")).toBe(false);
  fire(document, "pointermove", { clientX: 10, clientY: 200 });
  expect(li.hasAttribute("data-pressed")).toBe(false);
  fire(document, "pointermove", { clientX: 50, clientY: 20 });
  expect(li.hasAttribute("data-pressed")).toBe(true);
  fire(document, "pointerup", { clientX: 50, clientY: 20 });
  expect(li.hasAttribute("data-pressed")).toBe(false);
});

it("leaves the row alone when another button in it is pressed", () => {
  const { li, more } = row();
  fire(more, "pointerdown", { clientX: 10, clientY: 10 });
  expect(more.hasAttribute("data-pressed")).toBe(true);
  expect(li.hasAttribute("data-pressed")).toBe(false);
});

const key = (el: EventTarget, type: string, key: string, taken = false) => {
  const e = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
  if (taken) e.preventDefault();
  el.dispatchEvent(e);
};

it("marks the row while Space holds its focused control down, and not when the key was taken", () => {
  const { li, open } = row();
  vi.spyOn(open, "matches").mockImplementation((sel: string) => sel === ":focus-visible");
  key(open, "keydown", " ");
  expect(li.hasAttribute("data-pressed")).toBe(true);
  key(open, "keyup", "Shift");
  expect(li.hasAttribute("data-pressed")).toBe(true);
  key(open, "keyup", " ");
  expect(li.hasAttribute("data-pressed")).toBe(false);
  key(open, "keydown", " ", true);
  expect(li.hasAttribute("data-pressed")).toBe(false);
  key(open, "keydown", "Enter");
  expect(li.hasAttribute("data-pressed")).toBe(false);
  key(open, "keydown", " ");
  open.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  expect(li.hasAttribute("data-pressed")).toBe(false);
});

it("leaves the row alone when Space lands on a control focused by the pointer", () => {
  const { li, open } = row();
  vi.spyOn(open, "matches").mockReturnValue(false);
  key(open, "keydown", " ");
  expect(li.hasAttribute("data-pressed")).toBe(false);
});

it("lets go of the row and the button when the browser cancels the press", () => {
  const { li, open } = row();
  fire(open, "pointerdown", { clientX: 10, clientY: 10 });
  expect(li.hasAttribute("data-pressed")).toBe(true);
  fire(document, "pointercancel", { clientX: 10, clientY: 10 });
  expect(li.hasAttribute("data-pressed")).toBe(false);
  expect(open.hasAttribute("data-pressed")).toBe(false);
  expect(open.hasAttribute("data-press-tracking")).toBe(false);
});
