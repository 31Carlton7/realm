import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/**
 * What the docked prompter tells its pane, read by prompter.css: the dock's height, the part of it
 * above the card (so the transcript can run on behind the pills and the tray and dissolve behind the
 * card's top), and the text column's width (so the card is exactly as wide as the prose). jsdom lays
 * nothing out, so the boxes are given sizes and the observer is driven by hand.
 */
let observers: { cb: () => void; watched: Set<Element> }[] = [];
let columnWidth = 0;

function layOut() {
  observers = [];
  vi.stubGlobal("ResizeObserver", class {
    watched = new Set<Element>();
    constructor(cb: () => void) { observers.push({ cb, watched: this.watched }); }
    observe(el: Element) { this.watched.add(el); }
    unobserve(el: Element) { this.watched.delete(el); }
    disconnect() { this.watched.clear(); }
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("composer-dock") ? 190 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("composer") ? 74 : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.classList.contains("transcript-col") ? columnWidth : 0;
    return { width, height: 0, left: 0, top: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function mount() {
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" })] });
  const store = createAppStore(api);
  await store.getState().boot();
  const t = reduceAll([
    sessionEvent("user_message", { text: "hi", attachments: [] }),
    sessionEvent("assistant_text", { messageId: "m", text: "hello" }),
  ]);
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 2, t } } });
  const r = render(<StoreContext.Provider value={store}><SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible /></StoreContext.Provider>);
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return r;
}

const pane = () => document.querySelector<HTMLElement>(".session-pane")!;
const reading = (name: string) => pane().style.getPropertyValue(name);
/** The dock's own observer: the transcript keeps one of its own on the column. */
const dockWatcher = () => observers.find((o) => o.watched.has(document.querySelector(".composer-dock")!));

describe("the docked prompter's measures", () => {
  it("hands the pane the dock's height and the height floating above the card", async () => {
    layOut();
    columnWidth = 640;
    await mount();
    expect(pane()).toHaveAttribute("data-composer", "docked");
    expect(reading("--composer-dock-height")).toBe("190px");
    // Mutant: the stack's height left out (or read off the dock), so the transcript stops at the
    // top of the pills again and the blur starts there.
    expect(reading("--composer-stack-height")).toBe("74px");
    // The card is watched as well as the dock: it can shrink by exactly what the tray grows.
    expect(dockWatcher()?.watched.has(document.querySelector(".composer-dock > .composer")!)).toBe(true);
  });

  it("hands the pane the text column's width, and follows the column when it changes", async () => {
    layOut();
    columnWidth = 640;
    await mount();
    // Mutant: the column not measured, so the card keeps its own `100% - 48px` and stands a few
    // points inside the prose on each side.
    expect(reading("--transcript-col-w")).toBe("640px");
    const watcher = dockWatcher()!;
    expect(watcher.watched.has(document.querySelector(".transcript-col")!)).toBe(true);
    columnWidth = 600;
    act(() => watcher.cb());
    expect(reading("--transcript-col-w")).toBe("600px");
  });

  it("leaves the stylesheet's fallback when the column has no width, and clears all three when it goes", async () => {
    layOut();
    columnWidth = 0;
    const { unmount } = await mount();
    // A hidden column measures 0, and `min(--prompter-w, 0px)` would be a prompter of no width.
    expect(reading("--transcript-col-w")).toBe("");
    const host = pane();
    unmount();
    for (const name of ["--composer-dock-height", "--composer-stack-height", "--transcript-col-w"]) {
      expect(host.style.getPropertyValue(name)).toBe("");
    }
  });
});
