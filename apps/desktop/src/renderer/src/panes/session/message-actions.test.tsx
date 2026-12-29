import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Transcript } from "./Transcript";
import { renderMarkdown } from "./Markdown";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";

afterEach(() => cleanup());

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

const assistant = (text: string, streaming: boolean, messageId = "m1"): Block =>
  ({ kind: "assistant", messageId, text, streaming, ts: 1 });

const user = (text: string): Block => ({ kind: "user", text, ts: 0 });

const fetched = (url: string): Block =>
  ({ kind: "tool", toolUseId: `t:${url}`, name: "WebFetch", input: { url }, result: { content: "page", isError: false }, ts: 0 });

const row = () => document.querySelector(".msg-assistant-row")!;

describe("the assistant message's action bar", () => {

  it("says which of the two states it is in, on the container the reference puts it on", () => {
    const view = render(<Transcript sessionStatus="running" onDecide={() => {}}
      transcript={model([assistant("mid", true)])} />);
    expect(row()).toHaveAttribute("data-state", "streaming");
    expect(row()).toHaveAttribute("aria-busy", "true");

    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([assistant("mid stream, now done", false)])} />);
    expect(row()).toHaveAttribute("data-state", "complete");
    expect(row()).toHaveAttribute("aria-busy", "false");
  });

  it("copies the message's own source text, not the rendered prose", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.useFakeTimers();
    try {
      render(<Transcript sessionStatus="idle" onDecide={() => {}}
        transcript={model([assistant("# Heading\n\nwith `code`", false)])} />);
      const copy = screen.getByRole("button", { name: "Copy message" });
      // Both glyphs stay mounted — the tick is a state change on one control, so the swap rule has
      // something to cross-fade and the accessible name never moves.
      expect(copy.querySelector(".copy-icon")).not.toBeNull();
      expect(copy.querySelector(".copied-icon")).not.toBeNull();
      fireEvent.click(copy);
      expect(writeText).toHaveBeenCalledWith("# Heading\n\nwith `code`");
      expect(copy).toHaveAttribute("data-copied");
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(copy).not.toHaveAttribute("data-copied");
    } finally { vi.useRealTimers(); }
  });

  it("stands under the newest answer alone — earlier messages keep only the row shown to the pointer", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("first", false), user("two"), assistant("second", false, "m2")])} />);
    const bars = [...document.querySelectorAll(".msg-assistant-row .msg-actions:not([data-hover])")];
    expect(bars).toHaveLength(1);
    // …and it is the LAST row's bar, not the first one's. The mutant: gating on index 0.
    const rows = [...document.querySelectorAll(".msg-assistant-row")];
    expect(rows[0]!.querySelector(".msg-actions")).toHaveAttribute("data-hover");
    expect(rows[0]!.querySelector('[aria-label="Retry"]')).toBeNull();
    expect(rows[1]!.querySelector(".msg-actions")).toBe(bars[0]);
    expect(bars[0]!.querySelector('[aria-label="Retry"]')).not.toBeNull();
  });

  it("moves to the answer that just arrived rather than staying on the one it was under", () => {
    const view = render(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("first", false)])} />);
    expect(document.querySelector(".msg-assistant-row .msg-actions:not([data-hover])")!.closest(".msg-assistant-row")!
      .querySelector(".msg-assistant")!.textContent).toContain("first");
    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("first", false), user("two"), assistant("second", false, "m2")])} />);
    const bar = document.querySelectorAll(".msg-assistant-row .msg-actions:not([data-hover])");
    expect(bar).toHaveLength(1);
    expect(bar[0]!.closest(".msg-assistant-row")!.querySelector(".msg-assistant")!.textContent).toContain("second");
  });

  it("goes away while the next answer is still streaming — the bar never sits under stale prose", () => {
    // (Also covered by the settled-turn rule below; this pins the message-level half of it.)
    // A finished message followed by a live one: the finished message is no longer the newest, and
    // the streaming one has no bar yet, so the transcript shows none. The mutant: falling back to
    // "the last COMPLETE message", which would leave a Retry button under the previous turn while
    // the current one is still running.
    render(<Transcript sessionStatus="running" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("first", false), assistant("still going", true, "m2")])} />);
    expect(document.querySelectorAll(".msg-actions:not([data-hover])")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("does not offer Retry when there is nothing of the user's to ask again", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={() => {}}
      transcript={model([assistant("unprompted", false)])} />);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("waits for the TURN to settle, not just for the message to stop streaming", () => {
    // An agent that finishes a sentence and then runs six more tools has a complete message and an
    // unfinished answer. Retry there would re-ask a question still being answered, and Copy would
    // take half of what is coming — so the whole bar waits on the session's status.
    const view = render(<Transcript sessionStatus="running" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("done", false)])} />);
    expect(document.querySelector(".msg-actions:not([data-hover])")).toBeNull();
    view.rerender(<Transcript sessionStatus="waiting_permission" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("done", false)])} />);
    expect(document.querySelector(".msg-actions:not([data-hover])")).toBeNull();
    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={() => {}}
      transcript={model([user("one"), assistant("done", false)])} />);
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("hands the click straight to the pane", () => {
    const retried = vi.fn();
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onRetry={retried}
      transcript={model([user("one"), assistant("done", false)])} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retried).toHaveBeenCalledTimes(1);
  });

  it("shows the verdict recorded on the message the bar is actually under", () => {
    const view = render(<Transcript sessionStatus="idle" onDecide={() => {}} onRate={() => {}}
      transcript={{ ...model([assistant("one", false), assistant("two", false, "m2")]), feedback: { m2: "down" } }} />);
    expect(screen.getByRole("button", { name: "Bad response" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Good response" })).toHaveAttribute("aria-pressed", "false");
    // The same feedback map read against a transcript whose newest message is unrated: the bar shows
    // that message's verdict, not the highest-rated one anywhere in the log.
    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}} onRate={() => {}}
      transcript={{ ...model([assistant("one", false), assistant("two", false, "m2"), assistant("three", false, "m3")]), feedback: { m2: "down" } }} />);
    expect(screen.getByRole("button", { name: "Bad response" })).toHaveAttribute("aria-pressed", "false");
  });

  it("rates the message by its own id, not by where it sits", () => {
    // The mutant: keying feedback on the block index. Blocks are appended constantly, and a verdict
    // that moved to a different message on the next turn would be worse than none.
    const onRate = vi.fn();
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onRate={onRate}
      transcript={model([assistant("one", false), assistant("two", false, "m2")])} />);
    fireEvent.click(screen.getByRole("button", { name: "Good response" }));
    expect(onRate).toHaveBeenCalledWith("m2", "up");
  });

  it("pressing the verdict that is already showing takes it back", () => {
    const onRate = vi.fn();
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onRate={onRate}
      transcript={{ ...model([assistant("one", false)]), feedback: { m1: "up" } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Good response" }));
    expect(onRate).toHaveBeenCalledWith("m1", null);
  });

  it("draws no thumbs at all where nothing can record them", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([assistant("one", false)])} />);
    expect(screen.queryByRole("button", { name: "Good response" })).toBeNull();
  });

  it("folds the sources away until the reader asks, and names how many there are", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([user("q"), fetched("https://a.test/one"), fetched("https://b.test/two"), assistant("answer", false)])} />);
    const toggle = screen.getByRole("button", { name: /2 sources/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".msg-sources-list")).toHaveAttribute("hidden");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".msg-sources-list a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://a.test/one", "https://b.test/two"]);
    // target=_blank is the whole mechanism for reaching the OS browser; without it a click would
    // navigate the renderer itself out of the app.
    expect(links[0]!.getAttribute("target")).toBe("_blank");
  });

  it("credits the answer whose turn did the fetching, not the one after it", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([
        user("first"), fetched("https://a.test/one"), assistant("one", false),
        user("second"), assistant("two", false, "m2"),
      ])} />);
    const bars = [...document.querySelectorAll(".msg-assistant-row")];
    expect(bars[0]!.querySelector(".msg-sources")).not.toBeNull();
    expect(bars[1]!.querySelector(".msg-sources")).toBeNull();
  });
});

describe("inline citation markers", () => {
  it("numbers a link the agent actually fetched, matching the sources list", () => {
    const html = renderMarkdown("See [the docs](https://a.test/one) and [more](https://b.test/two).",
      ["https://a.test/one", "https://b.test/two"]);
    expect(html).toContain('<sup class="md-cite">1</sup>');
    expect(html).toContain('<sup class="md-cite">2</sup>');
  });

  it("leaves a link the agent never fetched unmarked — a typed url is not a citation", () => {
    // The mutant this kills: marking every link, which would present the model's own recollection
    // as evidence it went and checked.
    const html = renderMarkdown("Fetched [one](https://a.test/one), guessed [two](https://guess.test/x).",
      ["https://a.test/one"]);
    expect(html.match(/md-cite/g)).toHaveLength(1);
    expect(html).toContain('<sup class="md-cite">1</sup>');
    expect(html).not.toContain('<sup class="md-cite">2</sup>');
  });

  it("marks nothing when nothing was fetched, and a source the prose never links leaves it byte-identical", () => {
    const text = "Read more at [the docs](https://a.test/one).";
    const plain = renderMarkdown(text);
    expect(plain).not.toContain("md-cite");
    // The non-empty list is what makes this bite. `decorate` short-circuits only on an EMPTY cite
    // list, so naming a url the prose never links takes the same text down the DOMParser path — and
    // a mutant that marked links whenever any source existed would surface here as a diff against
    // the untouched render. Comparing the default argument against `[]` would only compare the
    // short-circuit with itself.
    expect(renderMarkdown(text, ["https://elsewhere.test/x"])).toBe(plain);
  });
});

describe("the row under the newest answer", () => {
  const read: Block = { kind: "tool", toolUseId: "r1", name: "Read", input: { file_path: "/r/README.md" }, result: { content: "ok", isError: false }, ts: 1 };
  const turn: Block[] = [user("look around"), read, assistant("Found it.", false), { kind: "run", ms: 142_000, startedAt: 2, ts: 144_000 }];

  it("holds the actions and the turn's time on one row of its own, between the message and the closing line", () => {
    /* The time was a line of its own laid over the message's last words, and the actions sat over the
       closing line (the owner, 12-05). THE mutants: the time back on its quiet line after the message,
       the row drawn inside the message's own box, or the closing line put above the row. */
    render(<Transcript sessionId="s1" sessionStatus="idle" onDecide={() => {}} transcript={model(turn)} />);
    const footer = document.querySelector(".msg-actions[data-turn-footer]")!;
    expect(footer).not.toBeNull();
    expect(document.querySelectorAll(".msg-actions:not([data-hover])")).toHaveLength(1);
    expect(footer.querySelector(".msg-footer-timing time")).not.toBeNull();
    expect(document.querySelector(".msg-run")?.closest(".msg-actions")).toBe(footer);
    expect(row().contains(footer)).toBe(false);
    expect(row().compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const closing = document.querySelector(".msg-transcript-summary")!;
    expect(closing).toHaveTextContent("You asked: “look around”.");
    expect(footer.compareDocumentPosition(closing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts the hand-off to other models in the row with the other actions", () => {
    render(<Transcript sessionId="s1" sessionStatus="idle" onDecide={() => {}} onImplementWith={() => {}} transcript={model(turn)} />);
    const labels = [...document.querySelectorAll(".msg-actions[data-turn-footer] .msg-action")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Copy message", "Implement with other models"]);
  });
});

describe("copy and quote on every finished message", () => {
  const turns: Block[] = [user("first ask"), assistant("Looking at **it**.", false, "a1"), assistant("Done with `one`.", false, "a2"),
    user("second ask"), assistant("Next.", false, "b1"), assistant("All done.", false, "b2")];
  const tool = (id: string): Block => ({ kind: "tool", toolUseId: id, name: "Read", input: { file_path: `/r/${id}.ts` }, result: { content: "ok", isError: false }, ts: 1 });
  const line = (ts: number): Block => ({ kind: "run", ms: 2_000, startedAt: ts - 2_000, ts });
  /* Two turns as a real session draws them: words between tool calls, the answer, the turn's line. */
  const lined: Block[] = [user("first ask"), assistant("Looking first.", false, "a1"), tool("t1"), assistant("The answer is **here**.", false, "a2"), line(10_000),
    user("second ask"), assistant("Checking.", false, "b1"), tool("t2"), assistant("All done.", false, "b2"), line(20_000)];
  const hoverRow = (el: Element) => el.querySelector(":scope > .msg-actions[data-hover], :scope > .msg-user-meta > .msg-actions[data-hover]");
  const labels = (el: Element | null) => [...(el?.querySelectorAll(".msg-action") ?? [])].map((b) => b.getAttribute("aria-label"));

  it("gives the person's message a row under its bubble, beside the time it was sent", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onQuote={() => {}} transcript={model(turns)} />);
    const rows = [...document.querySelectorAll(".msg-user-row")];
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      const actions = hoverRow(r)!;
      expect(actions).not.toBeNull();
      expect(actions.parentElement!.querySelector(".msg-user-at")).not.toBeNull();
      expect(labels(actions)).toEqual(["Copy message", "Quote message"]);
    }
  });

  it("puts an earlier turn's Copy and Quote in the line that closes it, and draws nothing under words between tool calls", () => {
    render(<Transcript sessionId="s1" sessionStatus="idle" onDecide={() => {}} onQuote={() => {}} onRetry={() => {}} transcript={model(lined)} />);
    const rows = [...document.querySelectorAll(".msg-assistant-row")];
    expect(rows.map((r) => r.querySelector(".msg-actions"))).toEqual([null, null, null, null]);
    const lines = [...document.querySelectorAll(".msg-run")];
    expect(labels(lines[0]!.querySelector(".msg-actions"))).toEqual(["Copy message", "Quote message"]);
    // The newest turn keeps its bar, which now reads Copy, Quote, Retry, and its line is the bar's.
    const bar = document.querySelector(".msg-actions[data-turn-footer]")!;
    expect(labels(bar).slice(0, 3)).toEqual(["Copy message", "Quote message", "Retry"]);
    expect(document.querySelectorAll(".msg-actions")).toHaveLength(2 + 2);
  });

  it("gives a closing answer with no line of its own a row shown to the pointer", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onQuote={() => {}} onRetry={() => {}} transcript={model(turns)} />);
    const rows = [...document.querySelectorAll(".msg-assistant-row")];
    expect(rows.map((r) => !!r.querySelector(".msg-actions"))).toEqual([false, true, false, true]);
    expect(labels(hoverRow(rows[1]!))).toEqual(["Copy message", "Quote message"]);
    expect(rows[3]!.querySelector(".msg-actions")).not.toHaveAttribute("data-hover");
  });

  it("quotes the whole message, by the same path a selection takes", () => {
    const quoted = vi.fn();
    render(<Transcript sessionId="s1" sessionStatus="idle" onDecide={() => {}} onQuote={quoted} transcript={model(lined)} />);
    fireEvent.click(document.querySelectorAll(".msg-user-row")[1]!.querySelector('[aria-label="Quote message"]')!);
    fireEvent.click(document.querySelectorAll(".msg-run")[0]!.querySelector('[aria-label="Quote message"]')!);
    fireEvent.click(document.querySelector('.msg-actions[data-turn-footer] [aria-label="Quote message"]')!);
    expect(quoted.mock.calls).toEqual([["second ask"], ["The answer is **here**."], ["All done."]]);
  });

  it("quotes a closing answer from its own row whole too", () => {
    const quoted = vi.fn();
    render(<Transcript sessionStatus="idle" onDecide={() => {}} onQuote={quoted} transcript={model(turns)} />);
    fireEvent.click(document.querySelectorAll(".msg-assistant-row")[1]!.querySelector('[aria-label="Quote message"]')!);
    expect(quoted.mock.calls).toEqual([["Done with `one`."]]);
  });

  it("copies a message's source: the markdown of an answer, the words of the person's message", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model(turns)} />);
    fireEvent.click(document.querySelectorAll(".msg-assistant-row")[1]!.querySelector('[aria-label="Copy message"]')!);
    fireEvent.click(document.querySelectorAll(".msg-user-row")[0]!.querySelector('[aria-label="Copy message"]')!);
    // The answer's Copy takes its whole reply — both pieces — where Quote keeps the closing words.
    expect(writeText.mock.calls).toEqual([["Looking at **it**.\n\nDone with `one`."], ["first ask"]]);
  });

  it("copies a reply written between tool calls whole, from the turn's line and from the newest bar", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Transcript sessionId="s1" sessionStatus="idle" onDecide={() => {}} transcript={model(lined)} />);
    fireEvent.click(document.querySelectorAll(".msg-run")[0]!.querySelector('[aria-label="Copy message"]')!);
    fireEvent.click(document.querySelector('.msg-actions[data-turn-footer] [aria-label="Copy message"]')!);
    expect(writeText.mock.calls).toEqual([["Looking first.\n\nThe answer is **here**."], ["Checking.\n\nAll done."]]);
  });

  it("gives an answer a stop cut off its Copy, once its turn has closed", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const stopped: Block = { kind: "run", ms: 1_000, startedAt: 1, ts: 2, stopped: true };
    render(<Transcript sessionStatus="idle" onDecide={() => {}}
      transcript={model([user("ask"), assistant("Cut off mid", true, "a1"), stopped, user("again"), assistant("Also cut", true, "b1")])} />);
    const rows = [...document.querySelectorAll(".msg-assistant-row")];
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["complete", "complete"]);
    fireEvent.click(document.querySelectorAll(".msg-run")[0]!.querySelector('[aria-label="Copy message"]')!);
    fireEvent.click(rows[1]!.querySelector('[aria-label="Copy message"]')!);
    expect(writeText.mock.calls).toEqual([["Cut off mid"], ["Also cut"]]);
  });

  it("gives a goal's turn and another teammate's message a Copy too", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const goal: Block = { kind: "user", text: "Keep going on the goal.", goal: "continuation", ts: 0 };
    const peer: Block = { kind: "user", text: "Tests pass on my side.", from: { sessionId: "s2", title: "Tester", teammateId: "tm1" }, ts: 0 };
    render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model([goal, assistant("ok", false, "a1"), peer, assistant("good", false, "b1")])} />);
    for (const host of [document.querySelector(".msg-user-row")!, document.querySelector(".msg-teammate-row")!]) {
      fireEvent.click(host.querySelector('.msg-actions[data-hover] [aria-label="Copy message"]')!);
    }
    expect(writeText.mock.calls).toEqual([["Keep going on the goal."], ["Tests pass on my side."]]);
  });

  it("draws Copy alone where nothing can take a quote", () => {
    render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model(turns)} />);
    expect(document.querySelectorAll(".msg-action[aria-label=\"Copy message\"]")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Quote message" })).toBeNull();
  });

  it("draws nothing under a message that is still streaming, nor under the running turn's words", () => {
    render(<Transcript sessionStatus="running" onDecide={() => {}} onQuote={() => {}}
      transcript={model([user("ask"), assistant("Earlier answer.", false, "a1"), user("next"), assistant("Finished first.", false, "b1"),
        assistant("still go", true, "b2"), user("sent while it streams")])} />);
    const [earlier, done, live] = [...document.querySelectorAll(".msg-assistant-row")];
    expect(hoverRow(earlier!)).not.toBeNull();
    expect(done!.querySelector(".msg-actions")).toBeNull();
    // A message sent mid-stream ends the stretch, and the streaming words still get nothing.
    expect(live!.querySelector(".msg-actions")).toBeNull();
  });

  it("draws none in the terminal face, which shows only what a terminal would", () => {
    render(<Transcript face="terminal" sessionStatus="idle" onDecide={() => {}} onQuote={() => {}} transcript={model(turns)} />);
    expect(document.querySelector(".transcript")!.textContent).toContain("All done.");
    expect(document.querySelectorAll(".msg-actions, .msg-action")).toHaveLength(0);
  });
});
