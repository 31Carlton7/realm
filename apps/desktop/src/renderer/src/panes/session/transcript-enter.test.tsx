import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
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

describe("Transcript enter animation (§6: 180ms, new items only)", () => {

  it("keeps the mark through the re-renders that happen during the 180ms — streaming deltas must not abort it", () => {
    const { rerender } = render(view(model([user("hi")])));
    rerender(view(model([user("hi"), assistant("he", true)]), "running"));
    expect(entering()).toEqual(["msg-assistant-row"]);
    rerender(view(model([user("hi"), assistant("hello", true)]), "running"));
    rerender(view(model([user("hi"), assistant("hello there")]), "idle"));
    expect(entering()).toEqual(["msg-assistant-row"]); // still marked, and still the only one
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
});
