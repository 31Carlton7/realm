import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StoreContext, createAppStore, type PickedAttachment } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { resetThumbnailCache } from "../../components/use-thumbnail";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/**
 * The prompter's one row of squares. jsdom lays nothing out, so the row is given a width and every
 * square the size the stylesheet gives it: a 300px row holds three 64px squares and "+N".
 */
const ROW = 300;
const SQUARE = 64;

function layOut() {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("composer-files") ? ROW : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const width = this.parentElement?.classList.contains("composer-files") ? SQUARE : 0;
    return { width, height: width, left: 0, top: 0, right: width, bottom: width, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}

async function mount(files: PickedAttachment[]) {
  resetThumbnailCache();
  const thumbnail = vi.fn(async () => null);
  vi.stubGlobal("realm", { attachmentThumbnail: thumbnail });
  const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" })], items: { s1: [it0] } });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, pendingAttachments: { se1: files } });
  render(<StoreContext.Provider value={store}><SessionPane item={it0} visible /></StoreContext.Provider>);
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { thumbnail, store, api };
}

const shot = (n: number): PickedAttachment => ({ path: `/x/shot-${n}.png`, mime: "image/png", name: `shot-${n}.png`, size: 1 });
const asked = (thumbnail: ReturnType<typeof vi.fn>) => thumbnail.mock.calls.map((c) => c[0] as string).sort();
const shownSquares = () => Array.from(document.querySelectorAll(".composer-files > .composer-attach-item:not([data-overflow]) .attach-tile"));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the prompter's row of squares", () => {
  it("keeps to one row that ends in +N, and asks for no picture of a file behind it", async () => {
    layOut();
    const { thumbnail } = await mount(Array.from({ length: 9 }, (_, i) => shot(i + 1)));
    const more = await screen.findByRole("button", { name: "Show 6 more attachments" });
    expect(more.textContent).toBe("+6");
    expect(shownSquares()).toHaveLength(3);
    await waitFor(() => expect(asked(thumbnail)).toEqual(["/x/shot-1.png", "/x/shot-2.png", "/x/shot-3.png"]));
  });

  it("+N opens the rest in place, where Show less folds them again", async () => {
    layOut();
    const { thumbnail } = await mount(Array.from({ length: 9 }, (_, i) => shot(i + 1)));
    fireEvent.click(await screen.findByRole("button", { name: "Show 6 more attachments" }));
    expect(document.querySelector(".composer-files")!.hasAttribute("data-expanded")).toBe(true);
    expect(shownSquares()).toHaveLength(9);
    await waitFor(() => expect(asked(thumbnail)).toHaveLength(9));
    const less = screen.getByRole("button", { name: "Show fewer attachments" });
    expect(less.textContent).toBe("Show less");
    fireEvent.click(less);
    expect(shownSquares()).toHaveLength(3);
  });

  it("draws no +N when every square fits", async () => {
    layOut();
    await mount([shot(1), shot(2)]);
    await waitFor(() => expect(shownSquares()).toHaveLength(2));
    expect(document.querySelector(".attachment-disclosure")!.hasAttribute("data-overflow")).toBe(true);
  });

  it("removes a square from the keyboard: Tab reaches its remove button", async () => {
    const { store } = await mount([shot(1)]);
    const remove = screen.getByRole("button", { name: "Remove shot-1.png" });
    remove.focus();
    expect(document.activeElement).toBe(remove);
    fireEvent.click(remove);
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
  });

  it("forgets a removed square that had no exit to play, so the same file attached again shows", async () => {
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 0; });
    Element.prototype.getAnimations = () => [];
    try {
      const { store } = await mount([shot(1), shot(2)]);
      fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
      await waitFor(() => expect(store.getState().pendingAttachments.se1).toEqual([shot(2)]));
      act(() => store.setState({ pendingAttachments: { se1: [shot(2), shot(1)] } }));
      const again = await screen.findByRole("button", { name: "Remove shot-1.png" });
      expect(again.closest(".composer-attach-item")!.hasAttribute("data-leaving")).toBe(false);
    } finally {
      delete (Element.prototype as Partial<Element>).getAnimations;
    }
  });

  it("draws a square it has drawn before where it is when the row comes back, with no arrival", async () => {
    const back = { path: "/x/back.png", mime: "image/png", name: "back.png", size: 1 };
    const { store } = await mount([back]);
    const item = () => document.querySelector(".attach-tile[data-path='/x/back.png']")!.closest(".composer-attach-item")!;
    expect(item().hasAttribute("data-enter")).toBe(true);
    act(() => store.setState({ pendingAttachments: { se1: [] } }));
    expect(document.querySelector(".composer-files")).toBeNull();
    act(() => store.setState({ pendingAttachments: { se1: [back] } }));
    expect(item().hasAttribute("data-enter")).toBe(false);
  });
});

describe("removing a square", () => {
  /* jsdom plays no animations, so the exit is one held by hand: every tile reports a running
     animation whose `finished` waits for `finish()`. */
  let finish = () => {};
  function holdExits() {
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 0; });
    const finished = new Promise<void>((res) => { finish = res; });
    Element.prototype.getAnimations = () => [{ finished } as unknown as Animation];
  }
  afterEach(() => { delete (Element.prototype as Partial<Element>).getAnimations; });

  it("takes the file out of the draft at once, so a Send during the exit does not carry it", async () => {
    holdExits();
    const { api } = await mount([shot(1)]);
    fireEvent.change(screen.getByRole("textbox", { name: /message/i }), { target: { value: "look" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: /message/i }), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments ?? []).toHaveLength(0);
    finish();
  });

  it("keeps the square in its place, leaving and out of reach, until its exit has played", async () => {
    layOut();
    holdExits();
    const { store } = await mount(Array.from({ length: 9 }, (_, i) => shot(i + 1)));
    await screen.findByRole("button", { name: "Show 6 more attachments" });
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    expect(store.getState().pendingAttachments.se1).not.toContainEqual(shot(1));
    const leaving = document.querySelector(".attach-tile[data-path='/x/shot-1.png']")!.closest(".composer-attach-item")!;
    expect(leaving.hasAttribute("data-leaving")).toBe(true);
    expect(leaving.hasAttribute("inert")).toBe(true);
    expect(leaving).toBe(document.querySelector(".composer-files")!.firstElementChild);
    // It is not one of the files any more, so "+N" counts without it.
    await screen.findByRole("button", { name: "Show 5 more attachments" });
    await act(async () => { finish(); });
    await waitFor(() => expect(document.querySelector(".attach-tile[data-path='/x/shot-1.png']")).toBeNull());
  });

  it("draws a file attached again during its exit once, and sends it once", async () => {
    // THE MUTANT: the leaving copy drawn even when the file is back, two squares for one file.
    holdExits();
    const { store, api } = await mount([shot(1), shot(2)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1).toEqual([shot(2)]));
    act(() => store.setState({ pendingAttachments: { se1: [shot(2), shot(1)] } }));
    const squares = document.querySelectorAll(".attach-tile[data-path='/x/shot-1.png']");
    expect(squares).toHaveLength(1);
    expect(squares[0]!.closest(".composer-attach-item")!.hasAttribute("data-leaving")).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: /message/i }), { target: { value: "look" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: /message/i }), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect((api.sent[0]!.attachments ?? []).map((a) => a.path).sort()).toEqual(["/x/shot-1.png", "/x/shot-2.png"]);
    await act(async () => { finish(); });
  });

  /* The row reads `--travel` and its motion tokens from the stylesheet, which jsdom does not apply:
     the row's computed style is given them. */
  function travel(value: number, tokens: Record<string, string> = {}) {
    const real = window.getComputedStyle.bind(window);
    const props: Record<string, string> = { "--travel": String(value), ...tokens };
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      const cs = real(el);
      if (!el.classList.contains("composer-files")) return cs;
      return new Proxy(cs, { get: (t, k) => k === "getPropertyValue" ? (n: string) => props[n] ?? t.getPropertyValue(n) : Reflect.get(t, k) });
    });
  }

  it("takes the row away with its last square, folding it from the height it stood at", async () => {
    // THE MUTANT: the row dropped the moment its last file leaves the draft, with no exit.
    holdExits();
    travel(1);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const h = this.classList.contains("composer-files") ? 78 : 0;
      return { width: 0, height: h, left: 0, top: 0, right: 0, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const { store } = await mount([shot(1)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
    const row = document.querySelector<HTMLElement>(".composer-files")!;
    expect(row.querySelector(".composer-attach-item[data-leaving]")).not.toBeNull();
    expect(row.hasAttribute("data-folding")).toBe(true);
    expect(row.style.getPropertyValue("--fold-from")).toBe("78px");
    // A file attached again stops the fold.
    act(() => store.setState({ pendingAttachments: { se1: [shot(2)] } }));
    expect(document.querySelector(".composer-files")!.hasAttribute("data-folding")).toBe(false);
    await act(async () => { finish(); });
  });

  /* The square's exit and the row's fold held apart, each settled by hand: `done` plays it out,
     `cancel` stops it the way a browser does, with `finished` rejecting. */
  function holdApart() {
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 0; });
    const held = () => {
      let done = () => {};
      let cancel = () => {};
      const finished = new Promise<void>((res, rej) => { done = res; cancel = () => rej(new DOMException("cancelled", "AbortError")); });
      return { finished, done: () => done(), cancel: () => cancel() };
    };
    const square = held();
    const fold = held();
    Element.prototype.getAnimations = function (this: Element) {
      return [{ finished: (this.classList.contains("composer-files") ? fold : square).finished } as unknown as Animation];
    };
    return { square, fold };
  }
  const settle = () => act(async () => { await new Promise((res) => setTimeout(res, 1)); });

  it("keeps the last square until the row's fold has ended too, when the fold outlasts it", async () => {
    // THE MUTANT: the row's own animation left out of what the exit waits for.
    const { square, fold } = holdApart();
    travel(1);
    const { store } = await mount([shot(1)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
    square.done();
    await settle();
    expect(document.querySelector(".composer-files .composer-attach-item[data-leaving]")).not.toBeNull();
    fold.done();
    await waitFor(() => expect(document.querySelector(".composer-files")).toBeNull());
  });

  it("opens a folding row again from where it had folded to when a file arrives, while the last square finishes leaving", async () => {
    // THE MUTANTS: the stopped fold ending the square's exit with it, and the row snapping open in one frame.
    // The built stylesheet minifies 220ms to .22s, which a bare parseFloat reads as a 0.22ms reopen.
    const { square, fold } = holdApart();
    travel(1, { "--dur-enter": ".22s" });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const h = this.classList.contains("composer-files") ? (this.hasAttribute("data-folding") ? 30 : 78) : 0;
      return { width: 0, height: h, left: 0, top: 0, right: 0, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const animate = vi.fn();
    Element.prototype.animate = animate;
    try {
      const { store } = await mount([shot(1)]);
      fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
      await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
      act(() => store.setState({ pendingAttachments: { se1: [shot(2)] } }));
      fold.cancel();
      await settle();
      const row = document.querySelector(".composer-files")!;
      expect(row.querySelector(".attach-tile[data-path='/x/shot-1.png']")!.closest("[data-leaving]")).not.toBeNull();
      const opened = animate.mock.calls.filter((_, i) => animate.mock.contexts[i] === row);
      expect(opened).toHaveLength(1);
      expect((opened[0]![0] as Keyframe[]).map((k) => k.height)).toEqual(["30px", "78px"]);
      expect((opened[0]![1] as KeyframeAnimationOptions).duration).toBe(220);
      square.done();
      await waitFor(() => expect(document.querySelector(".attach-tile[data-path='/x/shot-1.png']")).toBeNull());
      expect(document.querySelector(".attach-tile[data-path='/x/shot-2.png']")).not.toBeNull();
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
    }
  });

  it("slides a neighbour into the room a square leaves on the move rung, read from the minified token", async () => {
    // THE MUTANT: the slide's duration read with a bare parseFloat, so the built stylesheet's .22s plays as 0.22ms.
    holdExits();
    layOut();
    travel(1, { "--dur-move": ".22s", "--spring-smooth": "ease" });
    // A tile stands after the squares before it that are not leaving, so removing the middle one moves the third.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const li = this.closest(".composer-files > li");
      const before = li ? Array.from(li.parentElement!.children).slice(0, Array.from(li.parentElement!.children).indexOf(li)).filter((c) => !c.hasAttribute("data-leaving")).length : 0;
      const left = this.classList.contains("attach-tile") ? before * SQUARE : 0;
      const width = this.parentElement?.classList.contains("composer-files") ? SQUARE : 0;
      return { width, height: width, left, top: 0, right: left + width, bottom: width, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const animate = vi.fn();
    Element.prototype.animate = animate;
    try {
      const { store } = await mount([shot(1), shot(2), shot(3)]);
      await waitFor(() => expect(shownSquares()).toHaveLength(3));
      fireEvent.click(screen.getByRole("button", { name: "Remove shot-2.png" }));
      await waitFor(() => expect(store.getState().pendingAttachments.se1).toEqual([shot(1), shot(3)]));
      const next = document.querySelector(".attach-tile[data-path='/x/shot-3.png']")!;
      const slid = animate.mock.calls.filter((_, i) => animate.mock.contexts[i] === next);
      expect(slid).toHaveLength(1);
      expect((slid[0]![0] as Keyframe[])[0]!.transform).toBe(`translateX(${SQUARE}px)`);
      expect((slid[0]![1] as KeyframeAnimationOptions).duration).toBe(220);
      await act(async () => { finish(); });
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
    }
  });

  it("stops a row's reopening before it folds a second time, so the fold is not held open above it", async () => {
    // THE MUTANT: the reopening left running, sitting above the second fold and snapping the row shut when it ended.
    holdExits();
    travel(1, { "--dur-enter": ".22s" });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const h = this.classList.contains("composer-files") ? 78 : 0;
      return { width: 0, height: h, left: 0, top: 0, right: 0, bottom: h, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const row = () => document.querySelector(".composer-files")!;
    const foldingWhenCancelled: boolean[] = [];
    const cancel = vi.fn(() => { foldingWhenCancelled.push(row().hasAttribute("data-folding")); });
    Element.prototype.animate = vi.fn(() => ({ cancel }) as unknown as Animation);
    try {
      const { store } = await mount([shot(1)]);
      fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
      await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
      act(() => store.setState({ pendingAttachments: { se1: [shot(2)] } }));
      expect(Element.prototype.animate).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Remove shot-2.png" }));
      await waitFor(() => expect(row().hasAttribute("data-folding")).toBe(true));
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(foldingWhenCancelled).toEqual([false]);
      await act(async () => { finish(); });
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
    }
  });

  it("shrinks a last square with its row as it folds, and no other leaving square", async () => {
    // THE MUTANT: the leaving square in a folding row kept on the plain exit, cut flat by the row's foot.
    holdExits();
    travel(1);
    const { store } = await mount([shot(1), shot(2)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1).toEqual([shot(2)]));
    const first = document.querySelector(".attach-tile[data-path='/x/shot-1.png']")!.closest(".composer-attach-item")!;
    expect(first.hasAttribute("data-leaving")).toBe(true);
    expect(first.hasAttribute("data-fold")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-2.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
    const last = document.querySelector(".attach-tile[data-path='/x/shot-2.png']")!.closest(".composer-attach-item")!;
    expect(last.hasAttribute("data-fold")).toBe(true);
    await act(async () => { finish(); });
  });

  it("under Reduce motion the last square only fades, and the row goes when it has", async () => {
    holdExits();
    travel(0);
    const { store } = await mount([shot(1)]);
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
    expect(document.querySelector(".composer-files .composer-attach-item[data-leaving]")).not.toBeNull();
    expect(document.querySelector(".composer-files")!.hasAttribute("data-folding")).toBe(false);
    expect(document.querySelector(".composer-files [data-fold]")).toBeNull();
    await act(async () => { finish(); });
    await waitFor(() => expect(document.querySelector(".composer-files")).toBeNull());
  });

  /* A prompter can turn to another session in place (Quick chat starts a new one; a pane's item is
     replaced): a square still leaving from the first must not be drawn in the second. */
  it("does not carry a leaving square into the next session the prompter shows", async () => {
    // THE MUTANT: the row kept across sessions, the first session's square drawn in the second's row.
    holdExits();
    const one = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
    const two = item("i8", "s1", { kind: "session", refId: "se2", title: "t" });
    const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind: "claude" }), session("se2", "s1", { status: "idle", agentKind: "claude" })], items: { s1: [one, two] } });
    const store = createAppStore(api);
    await store.getState().boot();
    vi.stubGlobal("realm", { attachmentThumbnail: vi.fn(async () => null) });
    store.setState({ sessionStatus: { se1: "idle", se2: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) }, se2: { lastSeq: 0, t: reduceAll([]) } },
      pendingAttachments: { se1: [shot(1)], se2: [shot(2)] } });
    const { rerender } = render(<StoreContext.Provider value={store}><SessionPane item={one} visible /></StoreContext.Provider>);
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    await waitFor(() => expect(store.getState().pendingAttachments.se1 ?? []).toHaveLength(0));
    expect(document.querySelector(".attach-tile[data-path='/x/shot-1.png']")).not.toBeNull();
    rerender(<StoreContext.Provider value={store}><SessionPane item={two} visible /></StoreContext.Provider>);
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    expect(document.querySelector(".attach-tile[data-path='/x/shot-2.png']")).not.toBeNull();
    expect(document.querySelector(".attach-tile[data-path='/x/shot-1.png']")).toBeNull();
    await act(async () => { finish(); });
  });

  it("does not let a leaving square push the last file behind +N", async () => {
    layOut();
    holdExits();
    await mount(Array.from({ length: 5 }, (_, i) => shot(i + 1)));
    await screen.findByRole("button", { name: "Show 2 more attachments" });
    fireEvent.click(screen.getByRole("button", { name: "Remove shot-1.png" }));
    // Four 64px squares fit the 300px row, so there is no +N while shot-1 plays its exit.
    await waitFor(() => expect(document.querySelector(".attachment-disclosure")!.hasAttribute("data-overflow")).toBe(true));
    expect(shownSquares().filter((t) => !t.closest("[data-leaving]"))).toHaveLength(4);
    await act(async () => { finish(); });
  });
});
