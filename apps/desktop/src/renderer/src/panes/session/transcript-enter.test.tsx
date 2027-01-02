import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createEnterTracker } from "./transcript-enter";
import { Transcript } from "./Transcript";
import type { Block, PendingPermission, Transcript as TranscriptModel } from "./transcript-model";

afterEach(() => cleanup());

describe("enter tracker (§6: new items only)", () => {
  it("seeds the first observation as already-seen — a restored transcript animates nothing", () => {
    const t = createEnterTracker();
    expect([...t.observe(["a", "b", "c"])]).toEqual([]);
  });

  it("marks only keys that appear after the first observation", () => {
    const t = createEnterTracker();
    t.observe(["a", "b"]);
    expect([...t.observe(["a", "b", "c"])]).toEqual(["c"]);
    expect([...t.observe(["a", "b", "c", "d"])]).toEqual(["c", "d"]);
  });

  it("an empty first observation still counts as the mount — the first real item is new", () => {
    const t = createEnterTracker();
    expect([...t.observe([])]).toEqual([]);
    expect([...t.observe(["a"])]).toEqual(["a"]);
  });
});

const model = (blocks: Block[], pendingPermissions: PendingPermission[] = []): TranscriptModel =>
  ({ blocks, pendingPermissions, usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, run: null, feedback: {}, summary: null, promptHint: null });

const user = (text: string): Block => ({ kind: "user", text, ts: 0 });
const assistant = (text: string, streaming = false): Block => ({ kind: "assistant", messageId: "m1", text, streaming, ts: 0 });
const tool = (id: string): Block => ({ kind: "tool", toolUseId: id, name: "Bash", input: { command: "ls" }, result: null, ts: 0 });
const perm = (requestId: string): PendingPermission => ({ requestId, toolName: "Bash", input: { command: "ls" }, title: "Run ls?" });

/** Every direct child of the transcript column, looking through a ledger of tool rows to the rows in it, as `class → is it animating in?`. */
const rows = (): [string, boolean][] =>
  [...document.querySelectorAll<HTMLElement>(".transcript-col > :not(.tool-ledger), .transcript-col > .tool-ledger > *")].map((el) => [el.className, el.hasAttribute("data-enter")]);
const entering = (): string[] => rows().filter(([, e]) => e).map(([c]) => c);

const view = (t: TranscriptModel, status: "idle" | "running" | "waiting_permission" = "idle") =>
  <Transcript transcript={t} sessionStatus={status} onDecide={() => {}} />;

describe("Transcript arrival fade", () => {

  it("keeps the same row and mark through streaming deltas", () => {
    const { rerender } = render(view(model([user("hi")])));
    rerender(view(model([user("hi"), assistant("he", true)]), "running"));
    expect(entering()).toEqual(["msg-assistant-row"]);
    const row = document.querySelector(".msg-assistant-row");
    rerender(view(model([user("hi"), assistant("hello", true)]), "running"));
    rerender(view(model([user("hi"), assistant("hello there")]), "idle"));
    expect(document.querySelector(".msg-assistant-row")).toBe(row);
    expect(entering()).toEqual(["msg-assistant-row"]);
  });

  it("coming back to a session animates nothing — a fresh mount re-seeds from the full history", () => {
    const grown = model([user("hi"), assistant("hello"), tool("t1")]);
    const { rerender, unmount } = render(view(model([user("hi"), assistant("hello")])));
    rerender(view(grown));
    expect(entering()).toEqual(["tool-card"]);
    unmount();
    render(view(grown)); // the pane comes back with the same three blocks
    expect(entering()).toEqual([]);
  });

  it("a permission card that was already on screen at mount never animates, even after the status flips away and back", () => {
    // Cards render only while waiting_permission, so a status round-trip unmounts and remounts them.
    // The tracker seeded this request at mount, so it stays un-marked and the remount is silent.
    const pending = model([user("hi")], [perm("r1")]);
    const { rerender } = render(view(pending, "waiting_permission"));
    expect(rows().some(([c]) => c === "pending-request")).toBe(true);
    expect(entering()).toEqual([]);
    rerender(view(pending, "running"));
    // Off screen as a request: it is only on its way out (`data-leaving`), and comes back as it was.
    expect(document.querySelector(".pending-request:not([data-leaving])")).toBeNull();
    rerender(view(pending, "waiting_permission"));
    expect(document.querySelector(".pending-request[data-leaving]")).toBeNull();
    expect(entering()).toEqual([]);
  });

  it("inside a live tool group, only the step that just landed animates — the group wrapper never does", () => {
    // Three unfinished tools while the session runs: grouped, and auto-open because work is live.
    const run = (n: number) => model(Array.from({ length: n }, (_, k) => tool(`t${k + 1}`)));
    const { rerender } = render(view(run(3), "running"));
    expect(entering()).toEqual([]);
    rerender(view(run(4), "running"));
    const steps = [...document.querySelectorAll<HTMLElement>(".tool-group-steps > *")];
    expect(steps.map((el) => el.hasAttribute("data-enter"))).toEqual([false, false, false, true]);
    expect(document.querySelector(".tool-group")).not.toHaveAttribute("data-enter");
  });

  it("a permission card arriving mid-session animates in", () => {
    const { rerender } = render(view(model([user("hi")]), "waiting_permission"));
    rerender(view(model([user("hi")], [perm("r1")]), "waiting_permission"));
    expect(entering()).toEqual(["pending-request"]);
  });

  it("retires a live system line when it leaves the window", () => {
    const reset: Block = { kind: "context_reset", reason: "declined", note: "Reset", ts: 1 };
    const before = model([user("hi")]);
    const after = model([...before.blocks, reset]);
    const { rerender } = render(view(before));
    rerender(view(after));
    expect(entering()).toEqual(["msg-handoff"]);
    rerender(view(before));
    rerender(view(after));
    expect(entering()).toEqual([]);
  });

  it("does not replay the standalone call when the next call forms a group", () => {
    const run = (...ids: string[]) => view(model(ids.map(tool)), "running");
    const { rerender } = render(run());
    rerender(run("first"));
    expect(document.querySelector('[data-tool-use-id="first"]')).toHaveAttribute("data-enter");
    rerender(run("first", "second"));
    expect(document.querySelector('[data-tool-use-id="first"]')).not.toHaveAttribute("data-enter");
    expect(document.querySelector('[data-tool-use-id="second"]')).toHaveAttribute("data-enter");
  });

  it("keeps a hidden pane's arrivals quiet when shown again", () => {
    const pane = (visible: boolean, ...ids: string[]) =>
      <Transcript visible={visible} transcript={model(ids.map(tool))} sessionStatus="running" onDecide={() => {}} />;
    const { rerender } = render(pane(true));
    expect(document.querySelector(".msg-working")).not.toHaveAttribute("data-enter");
    rerender(pane(false, "first"));
    rerender(pane(true, "first"));
    expect(entering()).toEqual([]);
  });

  it("fades a live move once and preserves the row through step changes", () => {
    const moving = (step: "freeze" | "snapshot") => <Transcript
      transcript={{ ...model([]), move: { moveId: "one", step } }} sessionStatus="moving" onDecide={() => {}} />;
    const { rerender } = render(view(model([])));
    rerender(moving("freeze"));
    const row = document.querySelector(".move-progress");
    expect(row).toHaveAttribute("data-enter");
    rerender(moving("snapshot"));
    expect(document.querySelector(".move-progress")).toBe(row);
  });

  it("fades a new summary but seeds a restored one", () => {
    const t = { ...model([user("hi")]), summary: { text: "Done", throughSeq: 12 } };
    const { rerender } = render(view(t));
    expect(document.querySelector(".msg-transcript-summary")).not.toHaveAttribute("data-enter");
    rerender(view({ ...t, summary: { text: "More", throughSeq: 13 } }));
    expect(document.querySelector(".msg-transcript-summary")).toHaveAttribute("data-enter");
  });

  it("seeds history that arrives after the pane mounts, then fades the next live call", () => {
    const pane = (historyPending: boolean, blocks: Block[]) =>
      <Transcript historyPending={historyPending} transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} />;
    const { rerender } = render(pane(true, []));
    const old = [user("hi"), assistant("hello")];
    rerender(pane(false, old));
    expect(entering()).toEqual([]);
    rerender(pane(false, [...old, tool("new")]));
    expect(document.querySelector(".tool-card")).toHaveAttribute("data-enter");
  });

  it("does not replay arrivals when Reduce motion is turned off", () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", () => media);
    try {
      const { rerender } = render(view(model([])));
      rerender(view(model([user("hi")])));
      expect(entering()).toEqual([]);
      media.matches = false;
      act(() => { media.dispatchEvent(new Event("change")); });
      expect(entering()).toEqual([]);
      rerender(view(model([user("hi"), assistant("hello")])));
      expect(entering()).toEqual(["msg-assistant-row"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
