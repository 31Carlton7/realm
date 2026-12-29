// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepFocusFromViews, nextTabStop } from "./agent-view-focus";

const VIEW = "http://k1.agent-view.localhost:8788/v/abc";

function page(armed = false) {
  document.body.innerHTML = `<textarea id="prompter"></textarea><iframe id="view" src="${VIEW}"></iframe><button id="after">After</button><iframe id="web" src="https://example.com/"></iframe>`;
  const bridge = { tabbedIn: vi.fn(), armed: vi.fn(() => armed), disarm: vi.fn() };
  const add = vi.spyOn(window, "addEventListener");
  stops.push(keepFocusFromViews(window, bridge));
  onKey = add.mock.calls.find(([type]) => type === "keydown")![1] as (e: Partial<KeyboardEvent>) => void;
  add.mockRestore();
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const prompter = $<HTMLTextAreaElement>("prompter");
  prompter.focus();
  bridge.disarm.mockClear();
  return { bridge, prompter, view: $<HTMLIFrameElement>("view"), after: $<HTMLButtonElement>("after"), web: $<HTMLIFrameElement>("web") };
}
/** A key the person pressed in Realm's page: jsdom cannot dispatch a trusted one, so the listener hears it directly. */
let onKey: (e: Partial<KeyboardEvent>) => void = () => {};
const realKey = (key: string, more: Partial<KeyboardEvent> = {}) => onKey({ type: "keydown", key, isTrusted: true, ...more });
const nextTask = () => new Promise((r) => setTimeout(r, 5));
let stops: (() => void)[] = [];
afterEach(() => { for (const s of stops) s(); stops = []; document.body.innerHTML = ""; vi.useRealTimers(); });

describe("focus a view takes by itself", () => {
  it("goes straight back to the prompter, and arms nothing", () => {
    const p = page();
    p.view.focus();
    // THE MUTANT: leave focus where the view put it, and the person's typing goes into the view.
    expect(document.activeElement).toBe(p.prompter);
    expect(p.bridge.tabbedIn).not.toHaveBeenCalled();
  });

  it("stays when the person put it there with a press in the view", () => {
    const p = page(true);
    p.view.focus();
    expect(p.bridge.armed).toHaveBeenCalledWith(VIEW);
    expect(document.activeElement).toBe(p.view);
  });

  it("leaves other frames alone", () => {
    const p = page();
    p.web.focus();
    expect(document.activeElement).toBe(p.web);
    expect(p.bridge.armed).not.toHaveBeenCalled();
  });
});

describe("Tab into a view", () => {
  it("arms the view when its frame is the Tab's next stop, and keeps focus that lands there later", async () => {
    const p = page();
    realKey("Tab");
    // THE MUTANT: no Tab arming, and Tab into a view then Enter on its button does nothing.
    expect(p.bridge.tabbedIn).toHaveBeenCalledWith(VIEW);
    // Into a frame of its own process focus lands in a later task.
    await nextTask();
    p.view.focus();
    expect(document.activeElement).toBe(p.view);
    p.after.focus();
    realKey("Tab", { shiftKey: true });
    expect(p.bridge.tabbedIn).toHaveBeenCalledTimes(2);
  });

  it("arms nothing for a Tab whose next stop is not a view, so a view that grabs focus then is sent back", () => {
    const p = page();
    p.after.focus();
    realKey("Tab");
    realKey("Tab", { shiftKey: true, ctrlKey: true });
    // THE MUTANT: arm on any Tab, and a view grabbing focus while the person tabs elsewhere is armed.
    expect(p.bridge.tabbedIn).not.toHaveBeenCalled();
    p.view.focus();
    expect(document.activeElement).toBe(p.after);
  });

  it("is undone when focus goes somewhere else, or nowhere within a second", () => {
    vi.useFakeTimers();
    const p = page();
    realKey("Tab");
    p.bridge.disarm.mockClear();
    p.after.focus();
    // THE MUTANT: keep the Tab's arming, and a view that grabs focus after it is armed.
    expect(p.bridge.disarm).toHaveBeenCalled();
    p.view.focus();
    expect(document.activeElement).toBe(p.after);
    p.prompter.focus();
    realKey("Tab");
    p.bridge.disarm.mockClear();
    vi.advanceTimersByTime(1000);
    expect(p.bridge.disarm).toHaveBeenCalled();
  });

  it("is not armed by a Tab the page made up", () => {
    const p = page();
    p.prompter.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    p.view.focus();
    // THE MUTANT: no isTrusted check.
    expect(p.bridge.tabbedIn).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(p.prompter);
  });
});

describe("Realm's page disarms every view", () => {
  it("on any key the person presses in it, and on focus moving within it", () => {
    const p = page();
    realKey("a");
    // THE MUTANT: no disarm on a key, and a view armed by a press whose mousedown it cancelled (so
    // focus never went in, and never left) stays armed while the person types in the prompter.
    expect(p.bridge.disarm).toHaveBeenCalledTimes(1);
    p.after.focus();
    // THE MUTANT: no disarm on focus in Realm's page, and a click on the prompter leaves the view armed.
    expect(p.bridge.disarm).toHaveBeenCalledTimes(2);
  });
});

describe("the next tab stop", () => {
  it("follows positive tabindex first, then document order, and skips what Tab skips", () => {
    document.body.innerHTML = `<button id="a">a</button><button id="off" disabled>x</button><input type="hidden"><div hidden><button>h</button></div>
      <button id="neg" tabindex="-1">n</button><button id="b">b</button><button id="first" tabindex="1">f</button>`;
    const $ = (id: string) => document.getElementById(id);
    expect(nextTabStop(document, $("a"), false)).toBe($("b"));
    expect(nextTabStop(document, $("b"), true)).toBe($("a"));
    expect(nextTabStop(document, $("first"), false)).toBe($("a"));
    expect(nextTabStop(document, null, false)).toBe($("first"));
    expect(nextTabStop(document, $("b"), false)).toBeNull();
    document.body.innerHTML = "";
  });
});
