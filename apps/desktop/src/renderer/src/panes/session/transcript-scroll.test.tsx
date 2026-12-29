import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll, reduceTranscript } from "./transcript-model";
import { forgetAllScroll, SETTLE_MS } from "../scroll-memory";

/**
 * jsdom lays nothing out, so `scrollHeight` and `clientHeight` are 0 on every element and the
 * near-bottom test (`scrollHeight - scrollTop - clientHeight < 80`) is true everywhere: without
 * this, every scroller looks pinned to the bottom already and "the reader had scrolled up" is a
 * state no test could be in. Stage a geometry on `.transcript`, including a `scrollTop` that
 * actually stores what is written to it — jsdom's own is a permanent 0.
 */
function stageTranscript({ height, view, clamp = false }: { height: number; view: number;
  /** Refuse an offset the content cannot reach, the way a browser does. Off by default: the
   *  stick-to-bottom tests below read "the bottom" as `scrollHeight`, and clamping would move that
   *  goalpost for every one of them without telling anyone anything new. On for the one test that
   *  is ABOUT the clamp — a restore into a column whose media has not landed yet. */
  clamp?: boolean }) {
  let top = height;
  let width = 800;
  /** Every write of the scroller's offset: in a real browser each one is a forced layout, which is
   *  what a hidden pane must not pay for. */
  let writes = 0;
  const mine = (el: unknown) => el instanceof HTMLElement && el.classList.contains("transcript");
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return mine(this) ? height : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return mine(this) ? view : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return mine(this) ? width : 0; } });
  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get() { return mine(this) ? top : 0; },
    set(v: number) { if (!mine(this)) return; writes++; top = clamp ? Math.max(0, Math.min(v, height - view)) : v; },
  });
  return {
    get top() { return top; },
    get writes() { return writes; },
    /** The reader dragging the bar, thumb and all: move it, then tell the component. */
    readerScrollsTo(v: number) { top = v; fireEvent.scroll(document.querySelector(".transcript")!); },
    /** A scroller that has just been built, parked wherever the caller says — the staged geometry
     *  outlives the element it describes, so a remount has to be told the box is a new one. No
     *  event: nothing is mounted yet to hear it. */
    reborn(at = 0) { top = at; },
    /** The log's media strips landing, several frames after its text (use-media resolves them
     *  through main). Until they do, the column is short and cannot hold a deep offset. */
    contentGrowsTo(h: number) { height = h; },
    /** A file opening beside the chat: the pane narrows, the column reflows taller, and the browser
     *  reports a scroll for it before the column's ResizeObserver has run. */
    paneNarrowsTo(w: number, h: number) {
      width = w; height = h;
      top = Math.min(top, Math.max(0, h - view));
      fireEvent.scroll(document.querySelector(".transcript")!);
    },
  };
}

/** The real ResizeObserver never fires in jsdom, and "the column grew" is the signal these tests
 *  are about. Callbacks fire only for observers that watch what changed. */
function stageObserver() {
  const observers: { cb: ResizeObserverCallback; els: Set<Element> }[] = [];
  vi.stubGlobal("ResizeObserver", class {
    mine: { cb: ResizeObserverCallback; els: Set<Element> };
    constructor(cb: ResizeObserverCallback) { this.mine = { cb, els: new Set() }; observers.push(this.mine); }
    observe(el: Element) { this.mine.els.add(el); }
    unobserve() {}
    disconnect() { const i = observers.indexOf(this.mine); if (i >= 0) observers.splice(i, 1); }
  } as unknown as typeof ResizeObserver);
  return {
    /** Something changed size: fire the observers that watch it (every one that watches anything, if
     *  the caller does not say what). */
    contentGrew(target?: Element) {
      act(() => {
        for (const o of [...observers]) if (target ? o.els.has(target) : o.els.size) o.cb([], null as never);
      });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  forgetAllScroll();
  for (const k of ["scrollHeight", "clientHeight", "clientWidth", "scrollTop"]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
  }
});

const seeded = () => reduceAll([
  sessionEvent("user_message", { text: "what does this repo do", attachments: [] }),
  sessionEvent("assistant_text", { messageId: "m1", text: "a long answer" }),
]);

const pane = (store: ReturnType<typeof createAppStore>, visible = true) => (
  <StoreContext.Provider value={store}>
    <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "Session" })} visible={visible} />
  </StoreContext.Provider>
);

async function mountPane() {
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle" })] });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 2, t: seeded() } } });
  const r = render(pane(store));
  return { api, store, ...r };
}

/** Another turn lands from the server — the same shape a peer's question or a late tool result has. */
function arrives(store: Awaited<ReturnType<typeof mountPane>>["store"], text: string) {
  store.setState({ transcripts: { se1: { lastSeq: 3, t: reduceAll([
    sessionEvent("user_message", { text: "what does this repo do", attachments: [] }),
    sessionEvent("assistant_text", { messageId: "m1", text: "a long answer" }),
    sessionEvent("assistant_text", { messageId: "m2", text }),
  ]) } } });
}

const box = () => screen.getByRole("textbox", { name: /message/i });

describe("stick-to-bottom", () => {
  it("a block arriving while the reader is halfway up raises the pill instead of yanking them down", async () => {
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store } = await mountPane();
    scroller.readerScrollsTo(1200);
    arrives(store, "and here is more of it");
    await waitFor(() => expect(screen.getByRole("button", { name: /New messages/ })).toBeInTheDocument());
    expect(scroller.top).toBe(1200);
  });

  it("a reader at the newest message stays there when a file opens beside the chat", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    expect(scroller.top).toBe(4000);
    scroller.paneNarrowsTo(500, 5000);
    ro.contentGrew();
    expect(scroller.top).toBe(5000);
  });

  it("a long session opens at its newest message when its last turn grows before the stick's scroll is reported", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    expect(scroller.top).toBe(4000);
    // The stick's own scroll event is dispatched a frame later, after the newest turn has grown below
    // the reader and before the column's ResizeObserver runs. The reader has not moved.
    scroller.contentGrowsTo(6926);
    fireEvent.scroll(document.querySelector(".transcript")!);
    ro.contentGrew();
    expect(scroller.top).toBe(6926);
  });

  it("a reader the layout carries to the newest message is pinned there, so the next block raises no pill", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store } = await mountPane();
    scroller.readerScrollsTo(3100);
    scroller.paneNarrowsTo(1000, 3600);
    ro.contentGrew(document.querySelector(".transcript")!);
    expect(scroller.top).toBe(3000);
    arrives(store, "and here is more of it");
    await waitFor(() => expect(screen.getByText("and here is more of it")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /New messages/ })).not.toBeInTheDocument();
  });

  it("a reader who had scrolled up is left where they were when a file opens beside the chat", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    scroller.readerScrollsTo(1200);
    scroller.paneNarrowsTo(500, 5000);
    ro.contentGrew();
    expect(scroller.top).toBe(1200);
  });

  it("the reader's own scroll after the pane settles still leaves the bottom", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store } = await mountPane();
    scroller.paneNarrowsTo(500, 5000);
    ro.contentGrew();
    scroller.readerScrollsTo(1200);
    arrives(store, "and here is more of it");
    await waitFor(() => expect(screen.getByRole("button", { name: /New messages/ })).toBeInTheDocument());
    expect(scroller.top).toBe(1200);
  });
});

describe("a view's head under the pointer", () => {
  /** A view's head at the end of the reply, as AgentView draws it. */
  const head = () => {
    const section = document.createElement("section");
    section.className = "app-view agent-view";
    section.innerHTML = '<div class="app-view-head"><button type="button">Save to Library</button></div><iframe class="app-view-frame"></iframe>';
    document.querySelector(".transcript")!.appendChild(section);
    return { button: section.querySelector("button")!, frame: section.querySelector("iframe")! };
  };

  it("holds the transcript while the pointer is over the head, and follows to the end when it leaves", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    const { button, frame } = head();
    const transcript = document.querySelector<HTMLElement>(".transcript")!;
    fireEvent.pointerOver(button);
    scroller.contentGrowsTo(4300);
    ro.contentGrew();
    // THE MUTANT: follow the end whatever the pointer is over, and the head moves 300 px up under the press.
    expect(scroller.top).toBe(4000);
    // THE MUTANT: leave the browser's scroll anchoring on, and it keeps the row under the view in place as the
    // view grows, which carries the head up all the same.
    expect(transcript.style.overflowAnchor).toBe("none");
    fireEvent.pointerOut(button, { relatedTarget: frame });
    expect(scroller.top).toBe(4300);
    expect(transcript.style.overflowAnchor).toBe("");
    // Elsewhere, the end is followed as it was.
    scroller.contentGrowsTo(4500);
    ro.contentGrew();
    expect(scroller.top).toBe(4500);
  });

  it("holds while a press is held anywhere in it, and follows when it is let go", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    fireEvent.pointerDown(screen.getByText("a long answer"), { button: 0 });
    scroller.contentGrowsTo(4300);
    ro.contentGrew();
    expect(scroller.top).toBe(4000);
    // THE MUTANT: never let go of the hold, and a press stops the transcript following for good.
    fireEvent.pointerUp(window);
    expect(scroller.top).toBe(4300);
  });

  it("lets go of a press whose release was never heard, once the pointer moves with no button down", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    await mountPane();
    const text = screen.getByText("a long answer");
    fireEvent.pointerDown(text, { button: 0 });
    scroller.contentGrowsTo(4300);
    ro.contentGrew();
    expect(scroller.top).toBe(4000);
    // THE MUTANT: wait for the pointerup alone, and a Control-click's menu stops the transcript following.
    fireEvent.pointerMove(text, { buttons: 0 });
    expect(scroller.top).toBe(4300);
  });

  it("is still pinned at the end after a hold, so the next block follows with no pill", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store } = await mountPane();
    const { button } = head();
    fireEvent.pointerOver(button);
    scroller.contentGrowsTo(4300);
    ro.contentGrew();
    fireEvent.pointerOut(button);
    scroller.contentGrowsTo(4600);
    arrives(store, "and here is more of it");
    await waitFor(() => expect(screen.getByText("and here is more of it")).toBeInTheDocument());
    expect(scroller.top).toBe(4600);
    expect(screen.queryByRole("button", { name: /New messages/ })).not.toBeInTheDocument();
  });
});

describe("sending from the session pane", () => {
  const prompt = "and what about the server";
  const echo = (store: Awaited<ReturnType<typeof mountPane>>["store"]) => {
    const t = store.getState().transcripts.se1!.t;
    store.setState({ transcripts: { se1: { lastSeq: 3,
      t: reduceTranscript(t, sessionEvent("user_message", { text: prompt, attachments: [] }), false, 3),
    } } });
  };

  function stageLanding(reduced = false) {
    const scroller = stageTranscript({ height: 4000, view: 600, clamp: true });
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    let progress = 0;
    let rowTop = 3850;
    const timed = vi.fn();
    const lifted = vi.fn();
    const style = document.createElement("style");
    style.textContent = ".transcript { padding-bottom: 72px; --dur-land: 360ms; --ease-land: cubic-bezier(0.22, 1, 0.36, 1); } .transcript[data-landing] { --fade-top-h: 20px; }";
    document.head.append(style);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.matches(".transcript > [aria-hidden]")) return DOMRect.fromRect({ y: 3928 - scroller.top });
      if (this.matches(".msg-user-row")) return DOMRect.fromRect({ y: rowTop - scroller.top, height: 50 });
      return DOMRect.fromRect();
    });
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("prefers-reduced-motion"), addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++frameId, cb); return frameId; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.stubGlobal("KeyframeEffect", class {
      constructor(target: Element | null, frames: Keyframe[], options: KeyframeEffectOptions) { timed(options); lifted(target, frames); }
      getComputedTiming() { return { progress }; }
    });
    vi.stubGlobal("Animation", class { play() {} cancel() {} });
    return { scroller, timed, lifted, style, moveRowBy(delta: number) { rowTop += delta; }, frame(at: number) {
      progress = at;
      const callbacks = [...frames.values()];
      frames.clear();
      act(() => { for (const cb of callbacks) cb(at * 360); });
    } };
  }

  it("shows the prompt before the echo, then holds it while the response grows", async () => {
    const { scroller, timed, lifted, style, frame } = stageLanding();
    try {
      const { api, store } = await mountPane();
      let finish!: () => void;
      api.sendMessage = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
      scroller.readerScrollsTo(1200);
      fireEvent.change(box(), { target: { value: prompt } });
      fireEvent.keyDown(box(), { key: "Enter" });

      expect(api.sendMessage).toHaveBeenCalledOnce();
      const row = screen.getByText(prompt).closest(".msg-user-row");
      expect(row).toHaveAttribute("data-land");
      expect(scroller.top).toBe(3372);
      expect(timed).toHaveBeenCalledWith(expect.objectContaining({ duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }));
      // The scroll already starts the row just above the prompter, so nothing is lifted.
      expect(lifted).toHaveBeenCalledWith(null, []);
      scroller.contentGrowsTo(4430);
      frame(0.5);
      expect(scroller.top).toBe(3593);
      await act(async () => {
        echo(store);
        finish();
      });
      expect(screen.getByText(prompt).closest(".msg-user-row")).toBe(row);
      expect(timed).toHaveBeenCalledOnce();
      frame(1);
      expect(scroller.top).toBe(3814);

      act(() => {
        const t = store.getState().transcripts.se1!.t;
        store.setState({ transcripts: { se1: { lastSeq: 4,
          t: reduceTranscript(t, sessionEvent("assistant_text", { messageId: "m2", text: "the server is a Fastify app" }), false, 4),
        } } });
      });
      expect(screen.getByText("the server is a Fastify app")).toBeInTheDocument();
      expect(scroller.top).toBe(3814);
      expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
    } finally { style.remove(); }
  });

  it("jumps with reduced motion and restores that exact offset with room after remount", async () => {
    const { scroller, timed, style, moveRowBy } = stageLanding(true);
    try {
      const { api, store, unmount } = await mountPane();
      api.sendMessage = async () => {
        echo(store);
      };
      scroller.contentGrowsTo(4430);
      fireEvent.change(box(), { target: { value: prompt } });
      await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });

      expect(scroller.top).toBe(3814);
      expect(timed).not.toHaveBeenCalled();
      moveRowBy(-24);
      act(() => store.setState({ sessionStatus: { se1: "running" } }));
      expect(scroller.top).toBe(3790);
      unmount();
      scroller.reborn();
      render(pane(store));

      expect(scroller.top).toBe(3790);
      expect(screen.getByText(prompt).closest(".msg-user-row")).not.toHaveAttribute("data-land");
      expect(screen.getByRole("log").lastElementChild).toHaveStyle({ height: "390px" });
      expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
    } finally { style.remove(); }
  });

  it("lands clear of a deeper band, and stays put when the band changes under the reply", async () => {
    const { scroller, style } = stageLanding(true);
    const review = document.createElement("style");
    review.textContent = ".transcript[data-landing] { --fade-top-h: 40px; }";
    document.head.append(review);
    try {
      const { api, store } = await mountPane();
      api.sendMessage = async () => {
        echo(store);
      };
      scroller.contentGrowsTo(4430);
      fireEvent.change(box(), { target: { value: prompt } });
      await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
      expect(scroller.top).toBe(3794);

      review.remove();
      act(() => store.setState({ sessionStatus: { se1: "running" } }));
      expect(scroller.top).toBe(3794);
    } finally { review.remove(); style.remove(); }
  });

  it("carries a prompt the scroll cannot move up from the prompter, on the landing clock", async () => {
    const { scroller, timed, lifted, style, moveRowBy } = stageLanding();
    try {
      const { api, store } = await mountPane();
      api.sendMessage = vi.fn(() => new Promise<void>(() => {}));
      scroller.readerScrollsTo(3400);
      moveRowBy(-300);
      fireEvent.change(box(), { target: { value: prompt } });
      fireEvent.keyDown(box(), { key: "Enter" });

      const row = screen.getByText(prompt).closest(".msg-user-row");
      // Its bottom sits 200 below the top and the prompter's line is 600 - 72: it starts 328 lower.
      expect(lifted).toHaveBeenCalledWith(row, [{ translate: "0 328px" }, { translate: "0 0" }]);
      expect(timed).toHaveBeenCalledWith(expect.objectContaining({ duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }));

      // Mid-lift, the room is still measured from where the row is laid out.
      const tail = screen.getByRole("log").lastElementChild as HTMLElement;
      const room = tail.style.height;
      (row as HTMLElement).style.translate = "0 164px";
      moveRowBy(164);
      act(() => store.setState({ sessionStatus: { se1: "running" } }));
      expect(tail.style.height).toBe(room);
    } finally { style.remove(); }
  });

  it("puts a prompt straight where it lands with reduced motion, with nothing lifted", async () => {
    const { scroller, timed, style, moveRowBy } = stageLanding(true);
    try {
      const { api } = await mountPane();
      api.sendMessage = vi.fn(() => new Promise<void>(() => {}));
      scroller.readerScrollsTo(3400);
      moveRowBy(-300);
      fireEvent.change(box(), { target: { value: prompt } });
      fireEvent.keyDown(box(), { key: "Enter" });

      expect(timed).not.toHaveBeenCalled();
      expect(scroller.top).toBe(3400);
    } finally { style.remove(); }
  });
});

/**
 * What a space switch does to a session pane: `selectSpace` clears `items` and `sessions`, so every
 * pane in the space being left is unmounted, and coming back mounts a fresh one over a transcript
 * the store never threw away. Unmount/remount against one store is exactly that round trip — the
 * pane cannot tell the difference, because there is none.
 */
describe("coming back after a space switch", () => {
  it("puts the reader back where they were reading, and raises no pill for it", async () => {
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, unmount } = await mountPane();
    scroller.readerScrollsTo(1200);

    unmount();
    scroller.reborn(4000);
    render(pane(store));

    await waitFor(() => expect(scroller.top).toBe(1200));
    // Nothing arrived — the pane was rebuilt around the same log — so a notice about new messages
    // would be a lie about what just happened.
    expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
  });

  it("restores the PIN too, not just the offset: the next block raises the pill instead of yanking", async () => {
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, unmount } = await mountPane();
    scroller.readerScrollsTo(1200);

    unmount();
    scroller.reborn(4000);
    render(pane(store));
    await waitFor(() => expect(scroller.top).toBe(1200));

    arrives(store, "and here is more of it");
    await waitFor(() => expect(screen.getByRole("button", { name: /New messages/ })).toBeInTheDocument());
    expect(scroller.top).toBe(1200);
  });

  it("a reader who was AT the bottom comes back at the bottom, still following", async () => {
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, unmount } = await mountPane();
    scroller.readerScrollsTo(1200);
    scroller.readerScrollsTo(4000); // and back down again before leaving

    unmount();
    scroller.reborn(4000);
    render(pane(store));

    arrives(store, "and here is more of it");
    await waitFor(() => expect(scroller.top).toBe(4000));
    expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
  });

  /**
   * A transcript's media strips resolve through main, several frames after its text, so a pane that
   * has just come back has a SHORT column — and an offset it cannot hold is silently refused. The
   * restore therefore stays owed until it lands. These three cover the one way it lands and the two
   * ways it is abandoned.
   */
  async function readerReturnsToAShortColumn() {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600, clamp: true });
    const { store, unmount } = await mountPane();
    scroller.readerScrollsTo(1200);

    unmount();
    scroller.reborn(0);
    scroller.contentGrowsTo(700);
    render(pane(store));
    await waitFor(() => expect(screen.getByRole("log")).toBeInTheDocument());
    expect(scroller.top).toBe(100); // clamped: everything the short column had to give
    return { scroller, mediaLands: () => { scroller.contentGrowsTo(4000); ro.contentGrew(); } };
  }

  it("waits for the media to land: a short column at mount does not strand the reader at the top", async () => {
    const { scroller, mediaLands } = await readerReturnsToAShortColumn();
    mediaLands();
    expect(scroller.top).toBe(1200);
    expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
  });

  it("expires: a log that never grows back must not yank a reader who has moved on", async () => {
    const { scroller, mediaLands } = await readerReturnsToAShortColumn();
    // Past the deadline with the column still short — the media is not coming (a compaction, a
    // session whose files are gone). Whatever the column does AFTER that is no longer the restore's
    // business, even if it happens to grow.
    await new Promise((r) => setTimeout(r, SETTLE_MS + 50));
    mediaLands();
    expect(scroller.top).toBe(100);
  });

  it("expires the moment the reader reaches for the scroller themselves", async () => {
    const { scroller, mediaLands } = await readerReturnsToAShortColumn();
    fireEvent.wheel(document.querySelector(".transcript")!);
    mediaLands();
    expect(scroller.top).toBe(100);
  });

  it("a session nobody has scrolled opens at the newest message, as it always has", async () => {
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, unmount } = await mountPane();

    unmount();
    // At the TOP, so "it opened at the end" is a real assertion rather than a box that was already
    // there. Nothing was remembered for this session, so nothing may be restored.
    scroller.reborn(0);
    render(pane(store));

    await waitFor(() => expect(scroller.top).toBe(4000));
  });
});

/**
 * A warm pane behind the one on screen is mounted in a `display: none` slot (warm-panes.ts), and its
 * session can still be streaming. Following the content down there is a forced layout per delta for a
 * scroller nobody can see, so it waits for the pane to be shown and catches up once then.
 */
describe("a hidden warm pane", () => {
  it("does not touch its scroller while hidden, and lands at the bottom when shown", async () => {
    const ro = stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, rerender } = await mountPane();
    rerender(pane(store, false));
    const before = scroller.writes;

    scroller.contentGrowsTo(5000);
    arrives(store, "streamed while nobody was looking");
    ro.contentGrew();
    await new Promise((r) => setTimeout(r, 200));
    expect(scroller.writes).toBe(before);
    expect(scroller.top).toBe(4000);

    rerender(pane(store, true));
    await waitFor(() => expect(screen.getByText("streamed while nobody was looking")).toBeInTheDocument());
    await waitFor(() => expect(scroller.top).toBe(5000));
    expect(screen.queryByRole("button", { name: /New messages/ })).toBeNull();
  });

  it("a reader who had scrolled up is put back at their place when it is shown, not followed down", async () => {
    stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600 });
    const { store, rerender } = await mountPane();
    scroller.readerScrollsTo(1200);
    rerender(pane(store, false));
    arrives(store, "and here is more of it");
    rerender(pane(store, true));
    await waitFor(() => expect(screen.getByRole("button", { name: /New messages/ })).toBeInTheDocument());
    expect(scroller.top).toBe(1200);
  });

  it("a pane rebuilt hidden keeps its restore owed until it is shown, past the deadline", async () => {
    stageObserver();
    const scroller = stageTranscript({ height: 4000, view: 600, clamp: true });
    const { store, unmount } = await mountPane();
    scroller.readerScrollsTo(1200);

    unmount();
    // A `display: none` box has no height, so nothing written to it can land.
    scroller.reborn(0);
    scroller.contentGrowsTo(0);
    const { rerender } = render(pane(store, false));
    await new Promise((r) => setTimeout(r, SETTLE_MS + 50));

    scroller.contentGrowsTo(4000);
    rerender(pane(store, true));
    await waitFor(() => expect(scroller.top).toBe(1200));
  });
});
