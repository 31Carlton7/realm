// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { skipRowsWhileWidthMoves, type WidthSkip } from "./width-skip";

/**
 * jsdom lays nothing out, so this stages a chat that does: each row's height follows the width
 * (`words * 1000 / width`), plus its `pad` (padding, as a run of tool calls has), a skipped row keeps
 * the height written on it, the padding on top as in a browser, and the scroller clamps its
 * offset the way a browser does. There is no scroll anchoring here, so every row the reader keeps is
 * kept by width-skip itself.
 */
function stageChat(words: number[], { view = 600, width = 800 } = {}) {
  const scroller = document.createElement("div");
  const col = document.createElement("div");
  const handle = document.createElement("div");
  handle.className = "resize-handle";
  scroller.append(col);
  document.body.append(scroller, handle);
  /** `writes` counts the offsets written to the scroller. */
  const chat = { width, top: 0, writes: 0 };
  const rows = words.map((w) => {
    const row = document.createElement("div");
    row.dataset.words = String(w);
    col.append(row);
    return row;
  });
  const heightOf = (row: HTMLElement) => {
    const pad = Number(row.dataset.pad ?? 0);
    if (row.style.getPropertyValue("content-visibility") === "auto") {
      return pad + Number(/auto (\d+(\.\d+)?)px/.exec(row.style.getPropertyValue("contain-intrinsic-block-size"))![1]);
    }
    return pad + Math.round((Number(row.dataset.words) * 1000) / chat.width);
  };
  const total = () => rows.reduce((sum, row) => sum + heightOf(row), 0);
  const clamp = () => { chat.top = Math.max(0, Math.min(chat.top, total() - view)); };
  Object.defineProperties(scroller, {
    clientWidth: { get: () => chat.width },
    clientHeight: { get: () => view },
    scrollHeight: { get: () => total() },
    scrollTop: { get: () => { clamp(); return chat.top; }, set: (v: number) => { chat.writes++; chat.top = v; clamp(); } },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, chat.width, view);
  for (const row of rows) {
    row.getBoundingClientRect = () => {
      clamp();
      let y = -chat.top;
      for (const other of rows) {
        if (other === row) break;
        y += heightOf(other);
      }
      return new DOMRect(0, y, chat.width, heightOf(row));
    };
  }
  /** Where a row's top is in the view. */
  const at = (i: number) => rows[i]!.getBoundingClientRect().top;
  const skipped = () => rows.filter((r) => r.style.getPropertyValue("content-visibility")).length;
  return { scroller, col, handle, rows, chat, at, skipped };
}

let observers: Array<() => void> = [];
let frames: Array<FrameRequestCallback> = [];

beforeEach(() => {
  observers = [];
  frames = [];
  vi.useFakeTimers();
  // Each observer is told the boxes of everything it watches, as the stage lays it out now.
  vi.stubGlobal("ResizeObserver", class {
    private targets = new Set<Element>();
    constructor(private cb: (entries: unknown[]) => void) {
      observers.push(() => this.cb([...this.targets].map((target) => {
        const box = target.getBoundingClientRect();
        const pad = Number((target as HTMLElement).dataset.pad ?? 0);
        return { target, borderBoxSize: [{ inlineSize: box.width, blockSize: box.height }], contentBoxSize: [{ inlineSize: box.width, blockSize: box.height - pad }] };
      })));
    }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

/** A new width, laid out, then the observers. */
function resize(stage: ReturnType<typeof stageChat>, width: number) {
  stage.chat.width = width;
  for (const fire of observers) fire();
}
/**
 * A new width laid out the way Chromium's scroll anchoring does it: the 12 px line inside the row at the
 * view's top stays put rather than the row's top, and the scroll that makes is reported before the
 * observers run. Lines rewrap, so coming back to a width does not undo it.
 */
function resizeAnchored(stage: ReturnType<typeof stageChat>, width: number) {
  const row = stage.rows.find((r) => r.getBoundingClientRect().bottom > 0)!;
  const before = row.getBoundingClientRect();
  const line = Math.floor(-before.top / 12) * 12;
  stage.chat.width = width;
  const after = row.getBoundingClientRect();
  const moved = Math.floor((line / before.height) * after.height / 12) * 12;
  stage.chat.top += after.top + moved - (before.top + line);
  stage.scroller.dispatchEvent(new Event("scroll"));
  for (const fire of observers) fire();
}
/** Waits out the settle, then runs frames until the catch-up has none left to ask for. */
function settle() {
  vi.advanceTimersByTime(250);
  for (let n = 0; frames.length && n < 1000; n++) {
    const run = frames;
    frames = [];
    for (const cb of run) cb(performance.now());
  }
}
/** A window resize: its event comes before the frame's layout, so before the observers. */
function resizeWindow(stage: ReturnType<typeof stageChat>, width: number, layout = resize) {
  window.dispatchEvent(new Event("resize"));
  layout(stage, width);
}
const scrollTo = (stage: ReturnType<typeof stageChat>, top: number) => {
  stage.scroller.scrollTop = top;
  stage.scroller.dispatchEvent(new Event("scroll"));
};
const press = (stage: ReturnType<typeof stageChat>) => stage.handle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
const release = () => window.dispatchEvent(new MouseEvent("pointerup"));

/** 200 rows of mixed length: tall enough that most of them are skipped. */
const LONG = Array.from({ length: 200 }, (_, i) => 200 + ((i * 37) % 300));

describe("skipping far rows while the chat's width moves", () => {
  it("skips a padded row at its laid-out height in a drag, not that height plus its padding", () => {
    const stage = stageChat(LONG);
    stage.rows.forEach((row, i) => { if (i % 3 === 0) row.dataset.pad = "8"; });
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    resize(stage, 800);
    scrollTo(stage, 20000);
    const far = stage.rows[0]!;
    const height = far.getBoundingClientRect().height;
    press(stage);
    resize(stage, 700);
    expect(far.style.getPropertyValue("content-visibility")).toBe("auto");
    expect(far.getBoundingClientRect().height).toBe(height);
    release();
    stop();
  });

  it("skips the far rows during a drag and none once it has settled", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resize(stage, 700);
    expect(stage.skipped()).toBeGreaterThan(150);
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    stop();
  });

  it("skips the far rows while the window is resized, and none once it has settled", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    resizeWindow(stage, 700);
    expect(stage.skipped()).toBeGreaterThan(150);
    settle();
    expect(stage.skipped()).toBe(0);
    stop();
  });

  it("skips the far rows from a press of the sidebar's edge, before its first width", () => {
    const stage = stageChat(LONG);
    const edge = document.createElement("div");
    edge.className = "sb-resize";
    document.body.append(edge);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    edge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(stage.skipped()).toBeGreaterThan(150);
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    stop();
  });

  it("skips nothing in a sidebar fold and open, and keeps a scrolled-up reader's row through both", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    // The view's top well inside a row, where the browser's anchoring keeps a line, not the row.
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    scrollTo(stage, 20000 + stage.at(reader) + 150);
    const before = stage.at(reader);
    stage.chat.writes = 0;
    // A slide of a few frames, with no press and no window resize.
    for (const w of [860, 950, 1030, 1070, 1080]) {
      resizeAnchored(stage, w);
      stage.scroller.dispatchEvent(new Event("scroll"));
      expect(stage.skipped()).toBe(0);
      expect(stage.at(reader)).toBe(before);
    }
    settle();
    for (const w of [1020, 930, 850, 810, 800]) {
      resizeAnchored(stage, w);
      stage.scroller.dispatchEvent(new Event("scroll"));
      expect(stage.skipped()).toBe(0);
      expect(stage.at(reader)).toBe(before);
    }
    settle();
    expect(stage.at(reader)).toBe(before);
    expect(stage.chat.writes).toBeGreaterThan(0);
    stop();
  });

  it("keeps the row the reader moved to when Find opened during the fold before", async () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => false);
    scrollTo(stage, 20000);
    resizeAnchored(stage, 860);
    wrap.setAttribute("data-finding", "");
    await Promise.resolve();
    scrollTo(stage, 30000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    scrollTo(stage, 30000 + stage.at(reader) + 150);
    const before = stage.at(reader);
    resizeAnchored(stage, 600);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("writes no offset for a reader at the end in a sidebar fold", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    stage.chat.writes = 0;
    for (const w of [860, 950, 1030, 1080]) resize(stage, w);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.chat.writes).toBe(0);
    stop();
  });

  it("keeps a scrolled-up reader's row exactly where it was over many drag widths, and after release at another width", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    for (const w of [780, 740, 690, 640, 600, 650, 720, 790, 840, 760, 610]) {
      resize(stage, w);
      expect(stage.at(reader)).toBe(before);
    }
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("keeps the row a scrolled-up reader had before a window resize began, not the one after its first width", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    for (let w = 792; w >= 528; w -= 24) resizeWindow(stage, w);
    for (let w = 528; w <= 800; w += 24) resizeWindow(stage, w);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    // And narrower, released there.
    for (let w = 792; w >= 600; w -= 24) resizeWindow(stage, w);
    settle();
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("takes the browser's scroll anchoring at a new width as the layout's, not the reader's, in a drag and in a window resize", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    // The view's top well inside a row, where lines rewrap.
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    scrollTo(stage, 20000 + stage.at(reader) + 150);
    const before = stage.at(reader);
    press(stage);
    for (const w of [770, 720, 650, 600, 680, 760, 800]) resizeAnchored(stage, w);
    expect(stage.at(reader)).toBe(before);
    release();
    settle();
    expect(stage.at(reader)).toBe(before);
    // A window resize whose first frame is already a long way from the width at rest.
    for (let w = 640; w >= 520; w -= 8) resizeWindow(stage, w, resizeAnchored);
    for (let w = 528; w <= 800; w += 8) resizeWindow(stage, w, resizeAnchored);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("follows the reader's own scroll between two width changes of a drag, at a width already seen", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resizeAnchored(stage, 700);
    scrollTo(stage, stage.scroller.scrollTop - 900);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const there = stage.at(reader);
    for (const w of [660, 620, 700]) resizeAnchored(stage, w);
    expect(stage.at(reader)).toBe(there);
    release();
    settle();
    expect(stage.at(reader)).toBe(there);
    stop();
  });

  it("leaves a reader at the end to the transcript's own stick: it writes no offset for them", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    stage.chat.writes = 0;
    press(stage);
    for (const w of [780, 700, 620, 700, 780, 840, 650]) resize(stage, w);
    expect(stage.skipped()).toBeGreaterThan(0);
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.chat.writes).toBe(0);
    stop();
  });

  it("holds the reader's row on every frame of the catch-up, not only at its end", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    resize(stage, 600);
    release();
    vi.advanceTimersByTime(250);
    // A frame's budget runs out on the clock, so let each frame lay out only one batch.
    const now = vi.spyOn(performance, "now");
    let t = 0;
    now.mockImplementation(() => (t += 4));
    let seen = 0;
    while (frames.length) {
      const run = frames;
      frames = [];
      for (const cb of run) cb(t);
      seen++;
      expect(stage.at(reader)).toBe(before);
    }
    expect(seen).toBeGreaterThan(5);
    expect(stage.skipped()).toBe(0);
    stop();
  });

  it("follows the reader who scrolls during the catch-up, and holds their new place at the next resize", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resize(stage, 600);
    release();
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    expect(stage.skipped()).toBeGreaterThan(0);
    stage.scroller.dispatchEvent(new WheelEvent("wheel"));
    scrollTo(stage, stage.scroller.scrollTop - 3000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const there = stage.at(reader);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(there);
    // A window resize next, with no scroll in between: the place it holds is the one the catch-up ended on.
    for (let w = 592; w >= 500; w -= 8) resizeWindow(stage, w);
    settle();
    expect(stage.at(reader)).toBe(there);
    stop();
  });

  it("follows a jump made during the catch-up by anything but the reader's wheel (the scroll track, a message link)", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resize(stage, 600);
    release();
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    expect(stage.skipped()).toBeGreaterThan(0);
    // No wheel, no key: the offset is simply written, and the scroll event reports it.
    scrollTo(stage, stage.scroller.scrollTop - 5000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const there = stage.at(reader);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(there);
    stop();
  });

  it("takes its own holds during the catch-up as no jump", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    for (const w of [760, 700, 640, 600]) {
      resize(stage, w);
      stage.scroller.dispatchEvent(new Event("scroll"));
    }
    release();
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    while (frames.length) {
      const run = frames;
      frames = [];
      for (const cb of run) cb(t);
      // The scroll event each hold causes, a frame later.
      stage.scroller.dispatchEvent(new Event("scroll"));
    }
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("lays every row out at once when chat text is selected during the catch-up", () => {
    const stage = stageChat(LONG);
    stage.rows[150]!.textContent = "some words";
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resize(stage, 600);
    release();
    expect(stage.skipped()).toBeGreaterThan(0);
    getSelection()!.selectAllChildren(stage.rows[150]!);
    document.dispatchEvent(new Event("selectionchange"));
    expect(stage.skipped()).toBe(0);
    getSelection()!.removeAllRanges();
    stop();
  });

  it("takes a tab coming back at the width it left with as no width change", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    stage.chat.writes = 0;
    resize(stage, 0);
    resize(stage, 800);
    expect(stage.skipped()).toBe(0);
    settle();
    expect(stage.chat.writes).toBe(0);
    stop();
  });

  it("puts a reader near the end back on their row once the width is back, after a wider chat clamped the offset", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, stage.scroller.scrollHeight - stage.scroller.clientHeight - 300);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    for (const w of [900, 1000, 1100, 1000, 900, 800]) {
      const top = stage.scroller.scrollTop;
      resize(stage, w);
      // The browser's clamp reports its own scroll, at whatever offset the hold left.
      if (stage.scroller.scrollTop !== top || w > 800) stage.scroller.dispatchEvent(new Event("scroll"));
    }
    expect(stage.at(reader)).toBe(before);
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("leaves a short chat's offset to the browser: nothing skipped, nothing written", () => {
    const stage = stageChat([200, 300, 250]);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 100);
    stage.chat.writes = 0;
    press(stage);
    resize(stage, 700);
    resize(stage, 600);
    release();
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.chat.writes).toBe(0);
    stop();
  });

  it("skips nothing while Find is open", () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    wrap.setAttribute("data-finding", "");
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => false);
    press(stage);
    resize(stage, 600);
    expect(stage.skipped()).toBe(0);
    release();
    stop();
  });

  it("lays every row out at once, the reader's row held, when Find opens during the catch-up", async () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    resize(stage, 600);
    release();
    expect(stage.skipped()).toBeGreaterThan(0);
    wrap.setAttribute("data-finding", "");
    await vi.waitFor(() => expect(stage.skipped()).toBe(0));
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("skips nothing while text in the chat is selected", () => {
    const stage = stageChat(LONG);
    stage.rows[3]!.textContent = "some words";
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    getSelection()!.selectAllChildren(stage.rows[3]!);
    press(stage);
    resize(stage, 600);
    expect(stage.skipped()).toBe(0);
    release();
    getSelection()!.removeAllRanges();
    stop();
  });

  it("waits while the pane is hidden, and catches up with the place held once it is shown again", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    const reader = stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
    const before = stage.at(reader);
    press(stage);
    resize(stage, 600);
    release();
    const left = stage.skipped();
    expect(left).toBeGreaterThan(0);
    // Another tab in front: no width, and nothing laid out or scrolled meanwhile.
    stage.chat.writes = 0;
    resize(stage, 0);
    settle();
    expect(stage.skipped()).toBe(left);
    expect(stage.chat.writes).toBe(0);
    resize(stage, 600);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    stop();
  });

  it("clears every skipped row when it is torn down mid-drag", () => {
    const stage = stageChat(LONG);
    const stop = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    press(stage);
    resize(stage, 600);
    expect(stage.skipped()).toBeGreaterThan(0);
    stop();
    expect(stage.skipped()).toBe(0);
  });
});

/** A frame with the chat on screen: the observers see every box as it is. */
const onScreen = () => { for (const fire of observers) fire(); };
/** Another tab in front: the slot is `display: none`, so nothing has a box. */
const hide = (stage: ReturnType<typeof stageChat>) => resize(stage, 0);
/** Back in front: the transcript's effect marks the rows before anything is laid out, then the observers. */
function showAgain(stage: ReturnType<typeof stageChat>, skip: WidthSkip, width = 800) {
  stage.chat.width = width;
  skip.shown();
  for (const fire of observers) fire();
}
const readerRow = (stage: ReturnType<typeof stageChat>) => stage.rows.findIndex((r) => r.getBoundingClientRect().bottom > 0);
/** Rows in the view, or within a view of it, as the stage lays them out now. */
const nearRows = (stage: ReturnType<typeof stageChat>) => stage.rows.filter((r) => {
  const box = r.getBoundingClientRect();
  return box.bottom > -600 && box.top < 1200;
});

describe("skipping far rows when a hidden chat is shown again", () => {
  it("brings a chat at its end back with its far rows skipped at the heights they had, then lays them out", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    const height = stage.scroller.scrollHeight;
    hide(stage);
    showAgain(stage, skip);
    expect(stage.skipped()).toBeGreaterThan(150);
    expect(stage.scroller.scrollHeight).toBe(height);
    expect(nearRows(stage).filter((r) => r.style.getPropertyValue("content-visibility"))).toEqual([]);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.scroller.scrollHeight).toBe(height);
    skip();
  });

  it("keeps a scrolled-up reader's row where it was on return and on every frame of the catch-up, a row above it grown meanwhile", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    const reader = readerRow(stage);
    const before = stage.at(reader);
    hide(stage);
    // A reply grown while the chat was hidden, far above the reader: drawn on return, at its old height.
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    expect(stage.at(reader)).toBe(before);
    expect(stage.skipped()).toBeGreaterThan(100);
    expect(nearRows(stage).filter((r) => r.style.getPropertyValue("content-visibility"))).toEqual([]);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    let seen = 0;
    while (frames.length) {
      const run = frames;
      frames = [];
      for (const cb of run) cb(t);
      seen++;
      expect(stage.at(reader)).toBe(before);
    }
    expect(seen).toBeGreaterThan(5);
    expect(stage.skipped()).toBe(0);
    skip();
  });

  it("keeps the reader's row from before it was hidden when the pane's width changed meanwhile", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    const reader = readerRow(stage);
    const before = stage.at(reader);
    hide(stage);
    showAgain(stage, skip, 700);
    expect(stage.at(reader)).toBe(before);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    skip();
  });

  it("marks nothing in a short chat", () => {
    const stage = stageChat([200, 300, 250]);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    hide(stage);
    stage.chat.writes = 0;
    showAgain(stage, skip);
    settle();
    expect(stage.rows.filter((r) => r.getAttribute("style"))).toEqual([]);
    expect(stage.chat.writes).toBe(0);
    skip();
  });

  it("marks nothing in a chat only one row of which is far: one tall reply under the prompt", () => {
    const stage = stageChat([80, 850, 30, 40, 30, 15]);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    hide(stage);
    showAgain(stage, skip);
    expect(stage.rows.filter((r) => r.getAttribute("style"))).toEqual([]);
    skip();
  });

  it("lays out the rows near where a jump lands during the catch-up, before it is drawn", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    hide(stage);
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    expect(stage.skipped()).toBeGreaterThan(100);
    // The scroll track: the offset written, and its scroll reported before the next frame is drawn.
    scrollTo(stage, 50000);
    expect(nearRows(stage).filter((r) => r.style.getPropertyValue("content-visibility"))).toEqual([]);
    const reader = readerRow(stage);
    const there = stage.at(reader);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(there);
    skip();
  });

  it("writes no offset while a smooth jump glides during the catch-up, as any write stops the glide", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    hide(stage);
    showAgain(stage, skip);
    stage.chat.writes = 0;
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    // The scroll track's smooth jump: the browser moves the offset a step a frame, and reports each step.
    for (let top = 20000; top > 5000; top -= 500) {
      stage.chat.top = top;
      stage.scroller.dispatchEvent(new Event("scroll"));
      const run = frames;
      frames = [];
      for (const cb of run) cb(t);
    }
    expect(stage.chat.writes).toBe(0);
    expect(stage.scroller.scrollTop).toBe(5500);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.chat.writes).toBe(0);
    skip();
  });

  it("marks nothing with Find open, or with chat text selected", () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    hide(stage);
    wrap.setAttribute("data-finding", "");
    showAgain(stage, skip);
    expect(stage.skipped()).toBe(0);
    wrap.removeAttribute("data-finding");
    stage.rows[3]!.textContent = "some words";
    getSelection()!.selectAllChildren(stage.rows[3]!);
    hide(stage);
    showAgain(stage, skip);
    expect(stage.skipped()).toBe(0);
    getSelection()!.removeAllRanges();
    skip();
  });

  it("lays every row out at once, the reader's row held, when Find opens during the catch-up", async () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => false);
    scrollTo(stage, 20000);
    onScreen();
    const reader = readerRow(stage);
    const before = stage.at(reader);
    hide(stage);
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    expect(stage.skipped()).toBeGreaterThan(0);
    wrap.setAttribute("data-finding", "");
    await vi.waitFor(() => expect(stage.skipped()).toBe(0));
    expect(stage.at(reader)).toBe(before);
    skip();
  });

  it("keeps the match Find scrolled to when it opens during the catch-up, before that scroll is reported", async () => {
    const stage = stageChat(LONG);
    const wrap = document.createElement("div");
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, wrap, () => false);
    scrollTo(stage, 20000);
    onScreen();
    hide(stage);
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    expect(stage.skipped()).toBeGreaterThan(0);
    // The bar scrolls to its match and marks the chat in one go; the scroll event comes a frame later.
    stage.scroller.scrollTop = 30000;
    const match = readerRow(stage);
    const there = stage.at(match);
    wrap.setAttribute("data-finding", "");
    await vi.waitFor(() => expect(stage.skipped()).toBe(0));
    expect(stage.at(match)).toBe(there);
    skip();
  });

  it("waits when hidden again part way through the catch-up, and finishes it with the place held once back", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    const reader = readerRow(stage);
    const before = stage.at(reader);
    hide(stage);
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    const left = stage.skipped();
    expect(left).toBeGreaterThan(0);
    hide(stage);
    settle();
    expect(stage.skipped()).toBe(left);
    showAgain(stage, skip);
    expect(stage.at(reader)).toBe(before);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    skip();
  });

  it("skips again the far rows the catch-up had laid out when the chat is left part way through it, over several quick switches", () => {
    for (const end of [false, true]) {
      const stage = stageChat(LONG);
      const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => end);
      scrollTo(stage, end ? 1e9 : 20000);
      onScreen();
      const reader = readerRow(stage);
      const before = stage.at(reader);
      const height = stage.scroller.scrollHeight;
      hide(stage);
      showAgain(stage, skip);
      const marked = stage.skipped();
      let t = 0;
      vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
      for (let n = 0; n < 3; n++) {
        vi.advanceTimersByTime(250);
        frames.shift()!(t);
        onScreen();
        expect(stage.skipped()).toBeLessThan(marked);
        // Left and back: the slot was display: none, so the rows laid out since are not any more.
        hide(stage);
        showAgain(stage, skip);
        expect(stage.skipped()).toBe(marked);
        expect(nearRows(stage).filter((r) => r.style.getPropertyValue("content-visibility"))).toEqual([]);
        expect(stage.scroller.scrollHeight).toBe(height);
        expect(stage.at(reader)).toBe(before);
      }
      settle();
      expect(stage.skipped()).toBe(0);
      expect(stage.at(reader)).toBe(before);
      skip();
      vi.restoreAllMocks();
      document.body.innerHTML = "";
      observers = [];
      frames = [];
    }
  });

  it("asks about a selection only once the far rows are skipped, as reading it lays out the chat", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    hide(stage);
    const read = getSelection.bind(window);
    const skippedWhenAsked: number[] = [];
    vi.stubGlobal("getSelection", () => { skippedWhenAsked.push(stage.skipped()); return read(); });
    showAgain(stage, skip);
    expect(skippedWhenAsked.length).toBeGreaterThan(0);
    expect(skippedWhenAsked[0]).toBeGreaterThan(150);
    skip();
  });

  it("stops the catch-up in a frame that comes after the chat is hidden but before its observer runs", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    const reader = readerRow(stage);
    const before = stage.at(reader);
    hide(stage);
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    const left = stage.skipped();
    // Another tab in front: the frames run before the observers are told.
    stage.chat.width = 0;
    stage.chat.writes = 0;
    for (let n = 0; n < 5 && frames.length; n++) frames.shift()!(performance.now());
    expect(stage.skipped()).toBe(left);
    expect(stage.chat.writes).toBe(0);
    onScreen();
    showAgain(stage, skip);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(before);
    skip();
  });

  it("follows the reader who scrolls during the catch-up after a return", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    hide(stage);
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    expect(stage.skipped()).toBeGreaterThan(0);
    scrollTo(stage, stage.scroller.scrollTop + 4000);
    const reader = readerRow(stage);
    const there = stage.at(reader);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(there);
    skip();
  });

  it("keeps where the reader scrolled during a catch-up through leaving and coming back again", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => false);
    scrollTo(stage, 20000);
    onScreen();
    hide(stage);
    stage.rows[5]!.dataset.words = "2000";
    showAgain(stage, skip);
    vi.advanceTimersByTime(250);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 4));
    frames.shift()!(t);
    scrollTo(stage, stage.scroller.scrollTop - 6000);
    const reader = readerRow(stage);
    const there = stage.at(reader);
    hide(stage);
    showAgain(stage, skip);
    expect(stage.at(reader)).toBe(there);
    settle();
    expect(stage.skipped()).toBe(0);
    expect(stage.at(reader)).toBe(there);
    skip();
  });

  it("keeps a chat with padded rows at its height on every frame of the catch-up", () => {
    const stage = stageChat(LONG);
    stage.rows.forEach((row, i) => { if (i % 3 === 0) row.dataset.pad = "8"; });
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    const height = stage.scroller.scrollHeight;
    hide(stage);
    showAgain(stage, skip);
    expect(stage.skipped()).toBeGreaterThan(150);
    expect(stage.scroller.scrollHeight).toBe(height);
    vi.advanceTimersByTime(250);
    const run = frames;
    frames = [];
    for (const cb of run) cb(performance.now());
    expect(stage.scroller.scrollHeight).toBe(height);
    skip();
  });

  it("skips a row at the height it last had on screen, and never one it has not seen", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    stage.rows[2]!.dataset.words = "900";
    onScreen();
    hide(stage);
    // Added while hidden: the transcript draws it on return, before anything has seen its box.
    const added = document.createElement("div");
    added.dataset.words = "300";
    stage.col.prepend(added);
    stage.rows.unshift(added);
    showAgain(stage, skip);
    expect(stage.rows[3]!.style.getPropertyValue("contain-intrinsic-block-size")).toBe("auto 1125px");
    expect(added.getAttribute("style")).toBeNull();
    skip();
  });

  it("catches up a chat shown again without having lost its box", () => {
    const stage = stageChat(LONG);
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    scrollTo(stage, 1e9);
    onScreen();
    skip.shown();
    expect(stage.skipped()).toBeGreaterThan(0);
    settle();
    expect(stage.skipped()).toBe(0);
    skip();
  });

  it("marks nothing in a chat that was never on screen", () => {
    const stage = stageChat(LONG, { width: 0 });
    const skip = skipRowsWhileWidthMoves(stage.scroller, stage.col, null, () => true);
    onScreen();
    showAgain(stage, skip);
    expect(stage.skipped()).toBe(0);
    skip();
  });
});
