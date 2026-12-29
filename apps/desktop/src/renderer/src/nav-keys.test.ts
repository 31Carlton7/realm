import { afterEach, expect, it } from "vitest";
import { installNavKeys } from "./nav-keys";

let uninstall: () => void = () => {};
afterEach(() => uninstall());

const marked = () => document.documentElement.hasAttribute("data-nav-keys");
const move = (movementX: number, movementY: number) => {
  const e = new MouseEvent("pointermove", { bubbles: true });
  Object.defineProperties(e, { movementX: { value: movementX }, movementY: { value: movementY } });
  document.body.dispatchEvent(e);
};

/* THE mutants: the mark never set, so arrow keys trail; never cleared, so pointer hover stops easing;
   and cleared by a pointer that did not move. */
it("marks the root while the keys last moved a highlight, until the pointer moves", () => {
  uninstall = installNavKeys(document);
  expect(marked()).toBe(false);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(marked()).toBe(true);
  move(0, 0);
  expect(marked()).toBe(true);
  move(3, 0);
  expect(marked()).toBe(false);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
  expect(marked()).toBe(false);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
  expect(marked()).toBe(true);
  uninstall();
  expect(marked()).toBe(false);
});
