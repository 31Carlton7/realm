import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DOMPurify from "dompurify";
import { Transcript, WINDOW_BLOCKS, EARLIER_BLOCKS, FIRST_BLOCKS, FILL_BLOCKS, windowStart } from "./Transcript";
import { Markdown } from "./Markdown";
import { createEnterTracker } from "./transcript-enter";
import { blockKey, type Block, type Transcript as TranscriptModel } from "./transcript-model";

afterEach(cleanup);

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

/** A long session: `turns` prompts, each answered by `perTurn - 1` blocks of prose. */
function session(turns: number, perTurn: number): Block[] {
  const out: Block[] = [];
  for (let t = 0; t < turns; t++) {
    out.push({ kind: "user", text: `prompt ${t}`, ts: t * 1000, seq: t });
    for (let k = 1; k < perTurn; k++) out.push({ kind: "assistant", messageId: `m${t}-${k}`, text: `answer ${t}.${k}`, streaming: false, ts: t * 1000 + k });
  }
  return out;
}

describe("a long transcript draws its newest part", () => {
  it("starts on the prompt just before the cut, and draws everything when the session is short", () => {
    const blocks = session(100, 10);
    // 1000 blocks: the cut lands at 600, which is a prompt — turn 60.
    expect(windowStart(blocks)).toBe(blocks.length - WINDOW_BLOCKS);
    expect(blocks[windowStart(blocks)]!.kind).toBe("user");
    // A cut inside a turn moves back to that turn's prompt.
    expect(windowStart(blocks, 395)).toBe(600);
    expect(windowStart(session(10, 10))).toBe(0);
  });

  it("does not reach further back than a few hundred blocks just to open on a prompt", () => {
    // One turn of 2,000 blocks: no prompt within reach of the cut, so it cuts mid-answer.
    const blocks = session(1, 2000);
    expect(windowStart(blocks)).toBe(2000 - WINDOW_BLOCKS);
  });

  it("renders only the window — THE mutant is rendering `transcript.blocks` whole again", () => {
    const blocks = session(200, 10);
    render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} />);
    expect(screen.queryByText("prompt 0")).toBeNull();
    expect(screen.getByText("prompt 199")).toBeTruthy();
    expect(document.querySelectorAll(".msg-user-row").length).toBe(WINDOW_BLOCKS / 10);
  });

  it("draws further back on Show earlier, keeping every row already drawn mounted", () => {
    const blocks = session(200, 10);
    render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} />);
    const newest = screen.getByText("prompt 199").closest(".msg-user-row");
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(document.querySelectorAll(".msg-user-row").length).toBe((WINDOW_BLOCKS + EARLIER_BLOCKS) / 10);
    // Keys are the whole transcript's, so drawing more above remounts nothing below.
    expect(screen.getByText("prompt 199").closest(".msg-user-row")).toBe(newest);
  });

  it("draws a step at a time as the reader scrolls up, never the button's whole stretch in one frame", () => {
    let reach = () => {};
    vi.stubGlobal("IntersectionObserver", class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { reach = () => cb([{ isIntersecting: true }]); }
      observe() {} unobserve() {} disconnect() {}
    });
    try {
      render(<Transcript transcript={model(session(200, 10))} sessionStatus="idle" onDecide={() => {}} />);
      const el = document.querySelector<HTMLElement>(".transcript")!;
      Object.defineProperties(el, { scrollHeight: { value: 9000 }, clientHeight: { value: 600 } });
      el.scrollTop = 300;
      fireEvent.scroll(el);
      const rows = () => document.querySelectorAll(".msg-user-row").length;
      act(() => reach());
      expect(rows()).toBe((WINDOW_BLOCKS + FILL_BLOCKS) / 10);
      act(() => reach());
      expect(rows()).toBe((WINDOW_BLOCKS + 2 * FILL_BLOCKS) / 10);
    } finally { vi.unstubAllGlobals(); }
  });

  it("marks an answer's row exactly when it holds the hover actions", () => {
    // Two prompts in a row with no run line between: the first turn's closing answer wears the hover row.
    render(<Transcript transcript={model(session(3, 3))} sessionStatus="idle" onDecide={() => {}} onQuote={() => {}} />);
    const rows = [...document.querySelectorAll(".msg-assistant-row")];
    const marked = rows.filter((r) => r.hasAttribute("data-hover-actions"));
    expect(marked).toEqual(rows.filter((r) => r.querySelector(":scope > .msg-actions[data-hover]")));
    expect(marked.length).toBe(2);
  });

  it("offers no Show earlier once the whole session is drawn", () => {
    render(<Transcript transcript={model(session(5, 4))} sessionStatus="idle" onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: "Show earlier messages" })).toBeNull();
  });

  it("draws a prompt the Library asks for, however far back it is", () => {
    const blocks = session(200, 10);
    const { rerender } = render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} track />);
    const rowFor = (text: string) => [...document.querySelectorAll(".msg-user-row")].find((r) => r.textContent?.includes(text)) ?? null;
    expect(rowFor("prompt 3")).toBeNull();
    rerender(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} track reveal={{ seq: 3, n: 1 }} />);
    expect(rowFor("prompt 3")).not.toBeNull();
  });

  it("holds the window still while the reader is reading, as more arrives below", () => {
    const blocks = session(200, 10);
    const { rerender } = render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} />);
    const el = document.querySelector(".transcript") as HTMLElement;
    // jsdom has no layout: say the reader is far from the end, and scroll.
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 10_000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
    el.scrollTop = 1000;
    fireEvent.scroll(el);
    const first = document.querySelector(".msg-user-row")!.textContent;
    act(() => { rerender(<Transcript transcript={model([...blocks, ...session(1, 50).map((b) => ({ ...b, ts: b.ts + 1e9 }))])} sessionStatus="idle" onDecide={() => {}} />); });
    // The first drawn row is the same one: the window did not slide out from under the reader.
    expect(document.querySelector(".msg-user-row")!.textContent).toBe(first);
  });

  it("lets go of what the reader had scrolled back through once they send", () => {
    const blocks = session(200, 10), props = { sessionStatus: "idle" as const, onDecide: () => {} };
    const { rerender } = render(<Transcript transcript={model(blocks)} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    const rows = () => document.querySelectorAll(".msg-user-row").length;
    expect(rows()).toBe((WINDOW_BLOCKS + EARLIER_BLOCKS) / 10);
    const prompt = { kind: "user" as const, text: "sent from up here", ts: 1e9, seq: 5000 };
    const sent = [...blocks, prompt];
    act(() => { rerender(<Transcript transcript={model(sent)} {...props} landing={{ prompt, key: blockKey(prompt, blocks.length) }} />); });
    expect(rows()).toBe(sent.slice(windowStart(sent)).filter((b) => b.kind === "user").length);
    expect(screen.getByText("sent from up here")).toBeTruthy();
  });

  it("goes back to the newest window when the reader is sent to the bottom", () => {
    const blocks = session(200, 10), props = { sessionStatus: "idle" as const, onDecide: () => {} };
    const { rerender } = render(<Transcript transcript={model(blocks)} {...props} sends={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    const rows = () => document.querySelectorAll(".msg-user-row").length;
    expect(rows()).toBe((WINDOW_BLOCKS + EARLIER_BLOCKS) / 10);
    act(() => { rerender(<Transcript transcript={model(blocks)} {...props} sends={1} />); });
    expect(rows()).toBe(WINDOW_BLOCKS / 10);
  });

  /* A long run that arrives while the window is held: the reader scrolled up once, or sent a prompt.
     Nothing let the hold go, so a thousand tool calls later every one of them was still drawn. */
  const longRun = (blocks: Block[]) => [...blocks, ...session(100, 10).map((b) => ({ ...b, ts: b.ts + 1e9 }))];
  const holdThenGrow = () => {
    const blocks = session(200, 10);
    const props = { sessionStatus: "idle" as const, onDecide: () => {} };
    const { rerender } = render(<Transcript transcript={model(blocks)} {...props} />);
    const el = document.querySelector(".transcript") as HTMLElement;
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 10_000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
    el.scrollTop = 1000;
    fireEvent.scroll(el);
    act(() => { rerender(<Transcript transcript={model(longRun(blocks))} {...props} />); });
    // Held: what the reader was reading is still drawn, with everything that arrived below it.
    expect(document.querySelectorAll(".msg-user-row").length).toBe((WINDOW_BLOCKS + 1000) / 10);
    return el;
  };

  it("lets the window go once the reader is back at the end — THE mutant is never releasing the hold", () => {
    const el = holdThenGrow();
    el.scrollTop = 9_500;
    act(() => { fireEvent.scroll(el); });
    expect(document.querySelectorAll(".msg-user-row").length).toBe(WINDOW_BLOCKS / 10);
  });

  it("lets the window go when the reader takes the New messages pill to the end", () => {
    holdThenGrow();
    act(() => { fireEvent.click(screen.getByRole("button", { name: /new messages/i })); });
    expect(document.querySelectorAll(".msg-user-row").length).toBe(WINDOW_BLOCKS / 10);
  });
});

describe("a session read from its end", () => {
  /** The newest ten turns of a 200-turn session, as a first open holds them: blocks 1900.. of the whole. */
  const all = session(200, 10);
  const tail: TranscriptModel = { ...model(all.slice(1900)), earlier: { from: 190, settledAt: null } };
  const whole: TranscriptModel = { ...model(all), base: -1900 };
  const rowFor = (text: string) => [...document.querySelectorAll(".msg-user-row")].find((r) => r.textContent?.trim().startsWith(text)) ?? null;

  it("offers Show earlier while the log's start is still on the server, and reads it when asked", async () => {
    let land!: () => void;
    const onEarlier = vi.fn(() => new Promise<void>((r) => { land = r; }));
    const { rerender } = render(<Transcript transcript={tail} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} />);
    const newest = rowFor("prompt 199");
    expect(rowFor("prompt 189")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(onEarlier).toHaveBeenCalledTimes(1);
    expect(onEarlier).toHaveBeenCalledWith();
    // The read lands: the earlier stretch is in front, numbered so nothing on screen moves.
    await act(async () => { rerender(<Transcript transcript={whole} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} />); land(); });
    expect(rowFor("prompt 199")).toBe(newest);
    // …and is drawn as history, not as news.
    expect(rowFor("prompt 189")).not.toBeNull();
    expect(rowFor("prompt 189")!.hasAttribute("data-enter")).toBe(false);
    // The window was short of its size, so it grows to it and no further: the newest 400 blocks.
    expect(document.querySelectorAll(".msg-user-row").length).toBe(WINDOW_BLOCKS / 10);
  });

  it("draws a full window further back once the read lands, as it would from memory", async () => {
    const long: TranscriptModel = { ...model(all.slice(1500)), earlier: { from: 150, settledAt: null } };
    const onEarlier = vi.fn(async () => {});
    const { rerender } = render(<Transcript transcript={long} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} />);
    // The first press draws what is already held; the second reaches the server.
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(onEarlier).not.toHaveBeenCalled();
    expect(rowFor("prompt 150")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(onEarlier).toHaveBeenCalledTimes(1);
    await act(async () => { rerender(<Transcript transcript={{ ...model(all), base: -1500 }} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} />); });
    expect(rowFor("prompt 110")).not.toBeNull();
    expect(rowFor("prompt 109")).toBeNull();
  });

  it("offers nothing to read without a way to read it", () => {
    render(<Transcript transcript={tail} sessionStatus="idle" onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: "Show earlier messages" })).toBeNull();
  });

  it("reads back to a prompt the Library asks for that it does not hold yet", () => {
    const onEarlier = vi.fn(async () => {});
    render(<Transcript transcript={tail} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} track reveal={{ seq: 3, n: 1 }} />);
    expect(onEarlier).toHaveBeenCalledWith(3);
  });
});

describe("a pane switched to draws its end first", () => {
  const rows = () => document.querySelectorAll(".msg-user-row").length;
  /* Frames and the timeout each step waits behind come off a fake clock, so a loaded machine cannot
     fit fewer of them into a wait than the test counts. */
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] }); });
  afterEach(() => { vi.useRealTimers(); });
  /** Let the frames after the first one paint, each in an act of its own: a step of the fill is a
   *  transition, which act commits as it ends, and only then is the next step asked for. */
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) act(() => { vi.advanceTimersToNextFrame(); vi.advanceTimersByTime(1); });
  };

  it("draws a screenful in the first frame, then the rest of its window above it, a step a frame", () => {
    const blocks = session(200, 10);
    render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} stage />);
    // The last FIRST_BLOCKS blocks: three whole turns.
    expect(rows()).toBe(FIRST_BLOCKS / 10);
    const newest = screen.getByText("prompt 199").closest(".msg-user-row");
    frames(1);
    expect(rows()).toBe((FIRST_BLOCKS + FILL_BLOCKS) / 10);
    frames(8);
    expect(rows()).toBe(WINDOW_BLOCKS / 10);
    // Grown above the rows already drawn, which stay mounted, and as history rather than news.
    expect(screen.getByText("prompt 199").closest(".msg-user-row")).toBe(newest);
    expect(screen.getByText("prompt 165").closest(".msg-user-row")!.hasAttribute("data-enter")).toBe(false);
  });

  it("opens on the prompt before its first screenful when one is that close, not inside its run", () => {
    // Turns of 25 blocks: the cut 30 from the end falls five blocks into a turn.
    render(<Transcript transcript={model(session(200, 25))} sessionStatus="idle" onDecide={() => {}} stage />);
    expect(rows()).toBe(2);
    expect(document.querySelector(".msg-user-row")!.textContent).toContain("prompt 198");
  });

  it("draws an earlier stretch read in front of it by the same steps, not in one frame", () => {
    const all = session(200, 10);
    const tail: TranscriptModel = { ...model(all.slice(1980)), earlier: { from: 198, settledAt: null } };
    const { rerender } = render(<Transcript transcript={tail} sessionStatus="idle" onDecide={() => {}} onEarlier={async () => {}} stage />);
    expect(rows()).toBe(2);
    frames(2);
    rerender(<Transcript transcript={{ ...model(all), base: -1980 }} sessionStatus="idle" onDecide={() => {}} onEarlier={async () => {}} stage />);
    expect(rows()).toBe(2);
    frames(1);
    expect(rows()).toBe(2 + FILL_BLOCKS / 10);
    frames(8);
    expect(rows()).toBe(WINDOW_BLOCKS / 10);
  });

  it("stops filling while the reader reads further up, holding what they are reading still", () => {
    render(<Transcript transcript={model(session(200, 10))} sessionStatus="idle" onDecide={() => {}} stage />);
    const el = document.querySelector(".transcript") as HTMLElement;
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 10_000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
    el.scrollTop = 1000;
    fireEvent.scroll(el);
    frames(6);
    expect(rows()).toBe(FIRST_BLOCKS / 10);
  });

  it("is drawn whole for a pane that does not ask for it", () => {
    render(<Transcript transcript={model(session(200, 10))} sessionStatus="idle" onDecide={() => {}} />);
    expect(rows()).toBe(WINDOW_BLOCKS / 10);
  });
});

describe("history drawn further back is not news", () => {
  it("is seen without entering", () => {
    const t = createEnterTracker();
    t.observe(["user:600", "assistant:601"]);
    const entering = t.observe(["user:200", "user:600", "assistant:601", "assistant:1001"], ["user:200"]);
    expect(entering.has("user:200")).toBe(false);
    expect(entering.has("assistant:1001")).toBe(true);
  });
});

describe("a message's Markdown is parsed once", () => {
  it("is not parsed again because the caller handed a new path handler", () => {
    /* The handler is usually an inline arrow, new on every render of the pane — and keyed on its
       identity, every message re-parsed and re-sanitised on each keystroke and each streamed word. */
    const sanitize = vi.spyOn(DOMPurify, "sanitize");
    const { rerender } = render(<Markdown text="see `src/app.ts`" onPath={() => {}} />);
    const after = sanitize.mock.calls.length;
    rerender(<Markdown text="see `src/app.ts`" onPath={() => {}} />);
    rerender(<Markdown text="see `src/app.ts`" onPath={() => {}} />);
    expect(sanitize.mock.calls.length).toBe(after);
    sanitize.mockRestore();
  });
});
