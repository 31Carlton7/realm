import { describe, expect, it, vi } from "vitest";
import { reportGestures } from "./agent-view-gestures";

/** The frame preload's ear for presses, fed the events one physical act makes, in Chromium's order. */

type Fake = Partial<PointerEvent & KeyboardEvent> & { type: string };
function frame() {
  const listeners = new Map<string, ((e: Event) => void)[]>();
  const report = vi.fn();
  reportGestures({ addEventListener: (type: string, fn: (e: Event) => void, capture?: boolean) => {
    expect(capture).toBe(true);
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  } } as Pick<Window, "addEventListener">, report);
  const fire = (...events: Fake[]) => { for (const e of events) for (const fn of listeners.get(e.type) ?? []) fn({ isTrusted: true, isPrimary: true, button: 0, ...e } as Event); };
  return { fire, report };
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
});
