// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepFocusFromViews } from "./agent-view-focus";

const VIEW = "http://k1.agent-view.localhost:8788/v/abc";

function page(armed = false) {
  document.body.innerHTML = `<textarea id="prompter"></textarea><iframe id="view" src="${VIEW}"></iframe><iframe id="web" src="https://example.com/"></iframe>`;
  const bridge = { tabbedIn: vi.fn(), armed: vi.fn(() => armed) };
  const add = vi.spyOn(window, "addEventListener");
  const stop = keepFocusFromViews(window, bridge);
  onKey = add.mock.calls.find(([type]) => type === "keydown")![1] as (e: Partial<KeyboardEvent>) => void;
  add.mockRestore();
  const prompter = document.getElementById("prompter") as HTMLTextAreaElement;
  const view = document.getElementById("view") as HTMLIFrameElement;
  prompter.focus();
  return { bridge, stop, prompter, view, web: document.getElementById("web") as HTMLIFrameElement };
}
/** A key the person pressed in Realm's page: jsdom cannot dispatch a trusted one, so the listener hears it directly. */
let onKey: (e: Partial<KeyboardEvent>) => void = () => {};
const realKey = (key: string) => onKey({ type: "keydown", key, isTrusted: true });
let stops: (() => void)[] = [];
afterEach(() => { for (const s of stops) s(); stops = []; document.body.innerHTML = ""; });

describe("focus a view takes by itself", () => {
  it("goes straight back to the prompter, and arms nothing", () => {
    const p = page();
    stops.push(p.stop);
    p.view.focus();
    // THE MUTANT: leave focus where the view put it, and the person's typing goes into the view.
    expect(document.activeElement).toBe(p.prompter);
    expect(p.bridge.tabbedIn).not.toHaveBeenCalled();
  });

  it("stays when the person put it there with a press in the view", () => {
    const p = page(true);
    stops.push(p.stop);
    p.view.focus();
    expect(p.bridge.armed).toHaveBeenCalledWith(VIEW);
    expect(document.activeElement).toBe(p.view);
  });

  it("stays, and arms the view, when the person's Tab moved it there in the same task", () => {
    const p = page();
    stops.push(p.stop);
    realKey("Tab");
    p.view.focus();
    // THE MUTANT: no Tab arming, and Tab into a view then Enter on its button does nothing.
    expect(p.bridge.tabbedIn).toHaveBeenCalledWith(VIEW);
    expect(document.activeElement).toBe(p.view);
  });

  it("is not armed by a Tab that went before, or one the page made up", async () => {
    const p = page();
    stops.push(p.stop);
    realKey("Tab");
    await new Promise((r) => setTimeout(r, 5));
    p.prompter.focus();
    p.view.focus();
    // THE MUTANT: keep the Tab flag past its task, and a view that steals focus soon after any Tab is armed.
    expect(document.activeElement).toBe(p.prompter);
    p.prompter.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    p.view.focus();
    // THE MUTANT: no isTrusted check.
    expect(p.bridge.tabbedIn).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(p.prompter);
  });

  it("leaves other frames alone", () => {
    const p = page();
    stops.push(p.stop);
    p.web.focus();
    expect(document.activeElement).toBe(p.web);
    expect(p.bridge.armed).not.toHaveBeenCalled();
  });
});
