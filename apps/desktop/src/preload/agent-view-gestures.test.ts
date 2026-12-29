import { describe, expect, it, vi } from "vitest";
import { reportGestures } from "./agent-view-gestures";

/** The frame preload's ear for presses, fed the events one physical act makes, in Chromium's order. */

type Fake = Partial<Omit<PointerEvent & KeyboardEvent, "target">> & { type: string; target?: Partial<HTMLElement> };
const input = (type: string) => ({ tagName: "INPUT", type }) as Partial<HTMLInputElement>;
/** A key went to `el`, inside a shadow root where target is only the host. */
const keyIn = (el: Partial<HTMLElement>, key: string, more: Fake | object = {}): Fake => ({ type: "keydown", key, target: { tagName: "X-HOST" }, composedPath: () => [el as EventTarget], ...more });
function frame() {
  const listeners = new Map<string, ((e: Event) => void)[]>();
  const report = vi.fn();
  const arm = vi.fn();
  const win = { addEventListener: (type: string, fn: (e: Event) => void, capture?: boolean) => {
    expect(capture).toBe(true);
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  } } as Pick<Window, "addEventListener">;
  reportGestures(win, report, arm);
  const fire = (...events: Fake[]) => { for (const e of events) for (const fn of listeners.get(e.type) ?? []) fn({ isTrusted: true, isPrimary: true, button: 0, composedPath: () => [], ...e } as unknown as Event); };
  return { fire, report, arm, win };
}
const press = [{ type: "pointerdown" }, { type: "pointerup" }, { type: "click" }];

describe("a press in an agent view", () => {
  it("is one gesture for a click, whatever clicks follow it", () => {
    const { fire, report } = frame();
    // A label: the click on the label, then the one it sends its control.
    fire(...press, { type: "click" });
    // THE MUTANT: count trusted clicks, as before, and a label's two clicks are two gestures.
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("is one gesture for Enter or Space, and none while the key is held", () => {
    const { fire, report } = frame();
    fire({ type: "keydown", key: "Enter" }, { type: "click" }, { type: "keydown", key: "Enter", repeat: true });
    expect(report).toHaveBeenCalledTimes(1);
    fire({ type: "keydown", key: " " }, { type: "keyup", key: " " }, { type: "click" });
    expect(report).toHaveBeenCalledTimes(2);
    fire({ type: "keydown", key: "a" }, { type: "keydown", key: "Tab" });
    expect(report).toHaveBeenCalledTimes(2);
  });

  it("is nothing for a click with no press behind it: el.click(), label.click(), an accessibility or agent press", () => {
    const { fire, report } = frame();
    fire({ type: "click" }, { type: "click", isTrusted: false });
    expect(report).not.toHaveBeenCalled();
  });

  it("is nothing for events the page made, or a press of another button", () => {
    const { fire, report } = frame();
    fire({ type: "pointerdown", isTrusted: false }, { type: "pointerup", isTrusted: false }, { type: "keydown", key: "Enter", isTrusted: false });
    fire({ type: "pointerdown", button: 2 }, { type: "pointerup", button: 2 });
    fire({ type: "pointerdown", isPrimary: false }, { type: "pointerup", isPrimary: false });
    expect(report).not.toHaveBeenCalled();
  });

  it("is nothing for a drag let go here that went down elsewhere, or one the browser took", () => {
    const { fire, report } = frame();
    // THE MUTANT: report every trusted pointerup, and a drag from outside the view counts.
    fire({ type: "pointerup" });
    fire({ type: "pointerdown" }, { type: "pointercancel" }, { type: "pointerup" });
    expect(report).not.toHaveBeenCalled();
    fire(...press);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("is nothing for Space typed in a field, or Enter that makes a new line, or keys an input method is composing", () => {
    const { fire, report } = frame();
    // THE MUTANT: count Space wherever it goes, and a view can send at every word the person types. Or
    // read e.target, the shadow root's host, and a field inside one takes Space as a press.
    fire(keyIn(input("text"), " "), keyIn(input("search"), " "), keyIn({ tagName: "TEXTAREA" }, " "), keyIn({ tagName: "SELECT" }, " "));
    fire(keyIn({ tagName: "DIV", isContentEditable: true }, " "));
    // THE MUTANT: count Enter in any field, and every new line in a textarea or editable text is a gesture.
    fire(keyIn({ tagName: "TEXTAREA" }, "Enter"), keyIn({ tagName: "P", isContentEditable: true }, "Enter"), keyIn({ tagName: "SELECT" }, "Enter"));
    // THE MUTANT: no isComposing check, and the Enter that commits a word in an input method counts.
    fire(keyIn(input("text"), "Enter", { isComposing: true }), keyIn({ tagName: "BUTTON" }, " ", { isComposing: true }));
    expect(report).not.toHaveBeenCalled();
  });

  it("is one gesture for Enter in a one-line field, which submits its form, and for Space on a button, checkbox or radio", () => {
    const { fire, report } = frame();
    fire(keyIn(input("text"), "Enter"));
    expect(report).toHaveBeenCalledTimes(1);
    fire(keyIn({ tagName: "BUTTON" }, " "), keyIn(input("checkbox"), " "), keyIn(input("radio"), " "), keyIn({ tagName: "DIV", isContentEditable: false }, " "));
    expect(report).toHaveBeenCalledTimes(5);
  });
});

describe("what arms a view for Enter and Space", () => {
  it("says a key press is a key and a pointer press a pointer, so main can hold keys to an armed view", () => {
    const { fire, report } = frame();
    fire({ type: "keydown", key: "Enter" }, ...press);
    // THE MUTANT: report both the same way, and a key the view caught by focusing itself counts.
    expect(report.mock.calls).toEqual([["key"], ["pointer"]]);
  });

  it("is armed by the person's press going down in the frame, and by nothing the page does", () => {
    const { fire, arm } = frame();
    fire({ type: "pointerdown", isTrusted: false }, { type: "pointerdown", button: 2 }, { type: "focus" }, { type: "keydown", key: "Tab" });
    expect(arm).not.toHaveBeenCalled();
    fire({ type: "pointerdown" });
    // THE MUTANT: no arm on a press, and a click into the view then Enter on its button does nothing.
    expect(arm.mock.calls).toEqual([[true]]);
  });

  it("is disarmed when the frame's window loses focus, not when something in it does", () => {
    const { fire, arm, win } = frame();
    fire({ type: "blur", target: {} as Partial<HTMLElement> });
    expect(arm).not.toHaveBeenCalled();
    fire({ type: "blur", target: win as unknown as Partial<HTMLElement> });
    // THE MUTANT: no disarm, and after the person clicks back to the prompter a view that steals focus
    // again is still armed.
    expect(arm.mock.calls).toEqual([[false]]);
  });
});
