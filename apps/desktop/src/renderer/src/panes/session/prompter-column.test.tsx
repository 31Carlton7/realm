import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";
import { readStyles } from "../../test-utils/read-styles";

/**
 * What the docked prompter measures, read by prompter.css: the dock's height and the part of it above
 * the card (so the transcript can run on behind the pills and the tray and dissolve behind the card's
 * top), written on the transcript's wrap, and the text column's width (so the card is exactly as wide
 * as the prose), written on the dock. Never on the pane: a value there is inherited by every row, and
 * each change of the dock's height restyled the whole transcript. jsdom lays nothing out, so the boxes
 * are given sizes and the observer is driven by hand.
 */
let observers: { cb: () => void; watched: Set<Element> }[] = [];
let columnWidth = 0;
let stackHeight = 74;

function layOut() {
  observers = [];
  stackHeight = 74;
  vi.stubGlobal("ResizeObserver", class {
    watched = new Set<Element>();
    constructor(cb: () => void) { observers.push({ cb, watched: this.watched }); }
    observe(el: Element) { this.watched.add(el); }
    unobserve(el: Element) { this.watched.delete(el); }
    disconnect() { this.watched.clear(); }
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("composer-dock") ? 116 + stackHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("composer") ? stackHeight : 0;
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
const wrap = () => document.querySelector<HTMLElement>(".session-pane > .transcript-wrap")!;
const dock = () => document.querySelector<HTMLElement>(".composer-dock")!;
const reading = (name: string) => (name === "--transcript-col-w" ? dock() : wrap()).style.getPropertyValue(name);
const MEASURES = ["--composer-dock-height", "--composer-stack-height", "--transcript-col-w"];
/** The dock's own observer: the transcript keeps one of its own on the column. */
const dockWatcher = () => observers.find((o) => o.watched.has(document.querySelector(".composer-dock")!));

describe("the docked prompter's measures", () => {
  it("hands the wrap the dock's height and the height floating above the card", async () => {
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

  it("writes nothing where the whole transcript would inherit it", async () => {
    layOut();
    columnWidth = 640;
    await mount();
    // Mutant: the measures back on the pane (or on the scroller or the column), every row under them.
    for (const el of [pane(), document.querySelector<HTMLElement>(".transcript")!, document.querySelector<HTMLElement>(".transcript-col")!]) {
      for (const name of MEASURES) expect(el.style.getPropertyValue(name), `${name} on .${el.className.split(" ")[0]}`).toBe("");
    }
    expect(reading("--composer-dock-height")).toBe("190px");
    expect(reading("--transcript-col-w")).toBe("640px");
  });

  it("hands the dock the text column's width, and follows the column when it changes", async () => {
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

  it.each([["pinned at the bottom", 674, 794], ["reading scrollback", 250, 250]])(
    "moves with a growing tray only when %s, without waiting for a second resize observer",
    async (_, initial, expected) => {
      layOut();
      await mount();
      const scroller = wrap().querySelector<HTMLElement>(".transcript")!;
      Object.defineProperties(scroller, {
        clientHeight: { value: 400 },
        scrollHeight: { get: () => 1000 + parseInt(reading("--composer-stack-height"), 10) },
      });
      let top = initial;
      Object.defineProperty(scroller, "scrollTop", {
        get: () => top,
        set: (value: number) => { top = Math.min(value, scroller.scrollHeight - scroller.clientHeight); },
      });
      fireEvent.scroll(scroller);
      stackHeight += 120;
      act(() => dockWatcher()!.cb());
      expect(scroller.scrollTop).toBe(expected);
    },
  );

  it("leaves the stylesheet's fallback when the column has no width, and clears all three when it goes", async () => {
    layOut();
    columnWidth = 0;
    const { unmount } = await mount();
    // A hidden column measures 0, and `min(--prompter-w, 0px)` would be a prompter of no width.
    expect(reading("--transcript-col-w")).toBe("");
    const [w, d] = [wrap(), dock()];
    unmount();
    for (const name of MEASURES) {
      expect(w.style.getPropertyValue(name)).toBe("");
      expect(d.style.getPropertyValue(name)).toBe("");
    }
  });

  it("are registered so the wrap's children do not inherit them, and only the three that need the tuck take it", () => {
    const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
    // Mutant: a registration dropped or made inheriting, so the tuck reaches every row again.
    for (const name of ["--composer-dock-height", "--composer-stack-height", "--transcript-tuck"]) {
      expect(css).toContain(`@property ${name} { syntax: "<length>"; inherits: false; initial-value: 0px; }`);
    }
    expect(css).toContain(".transcript-wrap > :is(.transcript, .scroll-track, .new-msgs-pill) { --transcript-tuck: inherit; }");
  });
});
