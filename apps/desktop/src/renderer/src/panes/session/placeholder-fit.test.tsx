import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";
import { fitPlaceholder } from "./placeholder-fit";

const FULL = "Ask anything, @ for files, / for skills";
const LINES = [FULL, "Ask anything", ""];
/** Eight pixels a character: the full line is 312, "Ask anything" 96. */
const widthOf = (line: string) => line.length * 8;

describe("fitPlaceholder", () => {
  it("keeps the full line wherever it fits, to the pixel", () => {
    expect(fitPlaceholder(LINES, 312, widthOf)).toBe(FULL);
    expect(fitPlaceholder(LINES, 311, widthOf)).toBe("Ask anything");
  });
  it("steps down to the empty line rather than show a cut-off one", () => {
    expect(fitPlaceholder(LINES, 96, widthOf)).toBe("Ask anything");
    expect(fitPlaceholder(LINES, 95, widthOf)).toBe("");
  });
  it("shows the full line before the box has a size", () => {
    expect(fitPlaceholder(LINES, 0, widthOf)).toBe(FULL);
  });
});

/** jsdom has no layout: the textarea gets the width a test sets, and text is eight pixels a character. */
let width = 0;
const resizeCallbacks: ResizeObserverCallback[] = [];
const restore: Array<() => void> = [];
function stubLayout() {
  const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({ font: "", measureText: (s: string) => ({ width: widthOf(s) }) })) as never);
  const real = window.getComputedStyle.bind(window);
  const style = vi.spyOn(window, "getComputedStyle").mockImplementation(((el: Element, pseudo?: string | null) => (pseudo ? { font: "16px sans-serif" } : real(el))) as never);
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: ResizeObserverCallback) {} observe() { resizeCallbacks.push(this.cb); } unobserve() {} disconnect() {} });
  restore.push(() => { clientWidth.mockRestore(); context.mockRestore(); style.mockRestore(); vi.unstubAllGlobals(); });
}
afterEach(() => { restore.splice(0).forEach((fn) => fn()); resizeCallbacks.length = 0; });

async function mountHero() {
  const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
  const store = createAppStore(fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "fake" })], items: { s1: [it0] } }));
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
  render(<StoreContext.Provider value={store}><SessionPane item={it0} visible /></StoreContext.Provider>);
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
}
const box = () => screen.getByRole("textbox", { name: /message/i }) as HTMLTextAreaElement;
const resize = (to: number) => act(() => { width = to; resizeCallbacks.forEach((cb) => cb([], {} as ResizeObserver)); });

describe("the hero prompter's placeholder on a narrow pane", () => {
  it("never shows a line the box cannot hold, and takes the full one back when it can", async () => {
    stubLayout();
    width = 400;
    await mountHero();
    await waitFor(() => expect(box().placeholder).toBe(FULL));
    resize(250);
    expect(box().placeholder).toBe("Ask anything");
    resize(60);
    expect(box().placeholder).toBe("");
    resize(400);
    expect(box().placeholder).toBe(FULL);
  });
});
