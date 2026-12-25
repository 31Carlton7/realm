import { describe, expect, it, vi } from "vitest";
import type { StoredSessionEvent, SessionEvent } from "@realm/contracts";
import { BACKGROUND_RECHECK_MS, DelegationEngine, type ActiveRun, type SettledRun } from "./engine";

/**
 * Direct unit tests for `awaitAnswer` (Plan 20), against a scripted transcript.
 *
 * These exist because the behaviour suite CANNOT pin the turn-boundary rule: through the real app the
 * peer's next turn starts microseconds after the interrupt, so whether a poll lands in the gap between
 * the old turn's `idle` and the new turn's `running` is a race. The integration test passed with the
 * rule removed — a surviving mutant, which is the only kind of evidence that counts. Here the
 * transcript is handed over one batch at a time, so the gap is exact and the rule is provable.
 */

const ev = (e: SessionEvent, seq: number): StoredSessionEvent => ({ seq, event: e } as StoredSessionEvent);
const status = (s: string, seq: number) => ev({ type: "status", ts: 0, payload: { status: s } } as SessionEvent, seq);
const said = (text: string, seq: number) => ev({ type: "assistant_text", ts: 0, payload: { messageId: "m", text } } as SessionEvent, seq);

/** Serves one scripted batch per `events()` call, so each poll of the wait sees exactly one slice.
 *  A batch of `[]` is a poll that found nothing new — the gap the rule turns on. */
function engineOver(batches: StoredSessionEvent[][]) {
  let i = 0;
  const interrupted: string[] = [];
  const engine = new DelegationEngine({
    sessions: {
      events: () => batches[Math.min(i++, batches.length - 1)] ?? [],
      interrupt: async (id: string) => { interrupted.push(id); },
    },
  });
  return { engine, interrupted };
}

const run = (): ActiveRun => ({ parentSessionId: "asker", childSessionId: "peer", cancelled: false, startedAt: 0, interruptOnCancel: false, detached: false, settled: null, done: null });
const wait = (engine: DelegationEngine, r = run(), answer: { text: string | null } = { text: null }, deadlineMs = 2000) =>
  engine.awaitAnswer({ targetId: "peer", fromSeq: 0, run: r, answer, deadline: Date.now() + deadlineMs, pollMs: 1 });

describe("awaitAnswer — the prose fallback only counts a turn that started AFTER the question", () => {
  it("ignores the interrupted turn's trailing text and waits for the real answer", async () => {
    // Exactly what an interrupted peer emits: the tail of the work it was already doing (text, then
    // idle), a gap, then the turn Realm's question started. THE MUTANT: drop `sawTurnStart` and the
    // first batch alone satisfies "idle with text", so the asker is handed "UNRELATED WORK" — a
    // fragment of the peer's own unrelated task — as its answer.
    const { engine } = engineOver([
      [said("UNRELATED WORK", 1), status("idle", 2)],
      [],
      [status("running", 3)],
      [said("THE REAL ANSWER", 4), status("idle", 5)],
    ]);
    const settled = await wait(engine);
    expect(settled.outcome).toBe("replied");
    expect(settled.answer).toBe("THE REAL ANSWER");
  });

  it("times out rather than answering, when the peer never starts a turn at all", async () => {
    // The same trailing tail, and then nothing. There is no answer here and the honest outcome is a
    // timeout — never the stale text.
    const { engine, interrupted } = engineOver([[said("UNRELATED WORK", 1), status("idle", 2)], []]);
    const settled = await wait(engine, run(), { text: null }, 60);
    expect(settled.outcome).toBe("timeout");
    expect(settled.answer).toBeNull();
    // And the peer is NOT interrupted on timeout — drain does that to its child; a peer is not a child.
    expect(interrupted).toEqual([]);
  });

  it("still accepts a whole turn delivered in ONE batch", async () => {
    // The reason the boundary is detected inside `scan` rather than by comparing last-status across
    // polls: a single batch can hold running → text → idle, and a caller watching only the batch's
    // final status would never see the `running`, so this would hang until the budget expired.
    const { engine } = engineOver([[status("running", 1), said("ANSWERED IN ONE BATCH", 2), status("idle", 3)]]);
    const settled = await wait(engine);
    expect(settled.outcome).toBe("replied");
    expect(settled.answer).toBe("ANSWERED IN ONE BATCH");
  });

  it("an explicit agent_answer beats the prose fallback even when both are available", async () => {
    const { engine } = engineOver([[status("running", 1), said("prose", 2), status("idle", 3)]]);
    const settled = await wait(engine, run(), { text: "the tool answer" });
    expect(settled.outcome).toBe("answered");
    expect(settled.answer).toBe("the tool answer");
  });

  it("cancelled wins over an answer that landed in the same poll window", async () => {
    const r = { ...run(), cancelled: true };
    const { engine } = engineOver([[status("running", 1), said("x", 2), status("idle", 3)]]);
    const settled = await wait(engine, r, { text: "answered too" });
    // Same ordering rule drain uses: once the asker is gone, nobody is listening, and reporting an
    // answer nobody received would be a lie about what happened.
    expect(settled.outcome).toBe("cancelled");
    expect(settled.answer).toBeNull();
  });

  it("reports a peer that errored or ended, rather than waiting out the budget", async () => {
    for (const bad of ["error", "ended"]) {
      const { engine } = engineOver([[status("running", 1), status(bad, 2)]]);
      const settled = await wait(engine);
      expect(settled.outcome, bad).toBe("failed");
      expect(settled.lastStatus, bad).toBe(bad);
    }
  });

  it("reports `gone` when the session's transcript can no longer be read", async () => {
    const engine = new DelegationEngine({
      sessions: { events: () => { throw new Error("deleted"); }, interrupt: async () => {} },
    });
    expect((await wait(engine)).outcome).toBe("gone");
  });
});

describe("parentInterrupted honours interruptOnCancel", () => {
  it("stops a delegated CHILD but never a peer", async () => {
    const { engine, interrupted } = engineOver([[]]);
    const child = engine.begin("parentA", "childA");                             // default: ours to stop
    const peer = engine.begin("parentB", "peerB", { interruptOnCancel: false }); // Plan 20's ask
    engine.parentInterrupted("parentA");
    engine.parentInterrupted("parentB");
    await new Promise((r) => setTimeout(r, 10));
    expect(child.cancelled).toBe(true);
    expect(peer.cancelled).toBe(true);
    // Both waits are cancelled; only the child is actually stopped. Kills the default leaking onto
    // the ask, which would make one session's stop destroy another session's unrelated work.
    expect(interrupted).toEqual(["childA"]);
  });
});

describe("drain — a turn a person stopped is not a finish", () => {
  const stoppedAt = (seq: number) => ev({ type: "status", ts: 0, payload: { status: "idle", interrupted: true } } as SessionEvent, seq);
  const settle = (engine: DelegationEngine, r = run(), deadlineMs = 2000) =>
    engine.drain("child", 0, r, Date.now() + deadlineMs, 1);

  it("reports a stopped turn as stopped, carrying what the child had said by then", async () => {
    // Stopping the child winds it down to idle WITH its partial text — exactly what a finish looks
    // like — and the parent was told "Delegated agent finished." THE MUTANT: drop the stop check,
    // or read it after the finish.
    const { engine } = engineOver([[status("running", 1), said("partial: read two files", 2), stoppedAt(3)]]);
    const settled = await settle(engine);
    expect(settled.outcome).toBe("stopped");
    expect(settled.finalText).toBe("partial: read two files");
  });

  it("settles a child stopped before its first word at once, rather than timing it out", async () => {
    // Nothing said, so the finish rule never fires. THE MUTANT: demand a report before settling as
    // stopped, and the wait runs out the whole budget and then reports a timeout — and interrupts a
    // child that had already been stopped.
    const { engine, interrupted } = engineOver([[status("running", 1), stoppedAt(2)], []]);
    const settled = await settle(engine, run(), 80);
    expect(settled.outcome).toBe("stopped");
    expect(settled.finalText).toBeNull();
    expect(interrupted).toEqual([]);
  });

  it("still reports the parent's own cancel as cancelled — it stops its child the same way", async () => {
    // `parentInterrupted` interrupts the child, which winds down to the same stopped idle. THE
    // MUTANT: read the stop before the cancel, and every cancelled run is misreported as the user
    // stopping its child.
    const { engine } = engineOver([[status("running", 1), said("partial", 2), stoppedAt(3)]]);
    const settled = await settle(engine, { ...run(), cancelled: true });
    expect(settled.outcome).toBe("interrupted");
  });

  it("judges a slice by how it ENDS — a finish is still a finish, whatever came before it", async () => {
    // A stop the child was then sent past — a steered message — followed by a turn that finished.
    // THE MUTANT: let the stop stick once seen, and a child that went on to finish is reported as
    // stopped. (And the plain finish, with no stop anywhere, must not be touched at all.)
    const steered = engineOver([[
      status("running", 1), said("first", 2), stoppedAt(3),
      status("running", 4), said("second, and final", 5), status("idle", 6),
    ]]);
    expect(await settle(steered.engine)).toMatchObject({ outcome: "done", finalText: "second, and final" });
    const plain = engineOver([[status("running", 1), said("all done", 2), status("idle", 3)]]);
    expect((await settle(plain.engine)).outcome).toBe("done");
  });
});

/**
 * A waiting tool is only audible on the wire if the wait says it is still waiting — and only useful
 * while someone is listening. These pin both halves of `awaitRuns`'s options.
 */
describe("awaitRuns — ticks while it waits, and stops for a caller that has gone", () => {
  it("reports a tick on every pass that is still waiting, and none once satisfied", async () => {
    // THE MUTANT: ticks never called — agent_wait goes silent and Claude aborts it at 300 s.
    const { engine } = engineOver([[]]);
    const r = run();
    let ticks = 0;
    setTimeout(() => { r.done = { outcome: "done", finalText: "ok", lastStatus: "idle", texts: ["ok"], editedFiles: [] }; }, 30);
    const outcome = await engine.awaitRuns([r], "all", Date.now() + 2000, 5, { onTick: () => { ticks += 1; } });
    expect(outcome).toBe("settled");
    expect(ticks).toBeGreaterThanOrEqual(2);
    const after = ticks;
    await new Promise((res) => setTimeout(res, 30));
    expect(ticks).toBe(after);
  });

  it("returns aborted when the caller's signal fires, leaving the run untouched", async () => {
    // THE MUTANT: the signal ignored — the wait listens on to its deadline for a socket that is gone.
    const { engine, interrupted } = engineOver([[]]);
    const r = run();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const t0 = Date.now();
    const outcome = await engine.awaitRuns([r], "all", Date.now() + 5000, 5, { signal: controller.signal });
    expect(outcome).toBe("aborted");
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.done).toBeNull();
    expect(r.cancelled).toBe(false);
    expect(interrupted).toEqual([]);
  });

  it("returns woken the moment `wake` fires, without waiting out the poll", async () => {
    // THE MUTANT: the sleep ignores `wake` — the wait hears the message only on its next pass.
    const { engine } = engineOver([[]]);
    const r = run();
    const wake = new AbortController();
    setTimeout(() => wake.abort(), 20);
    const t0 = Date.now();
    const outcome = await engine.awaitRuns([r], "all", Date.now() + 60_000, 30_000, { wake: wake.signal });
    expect(outcome).toBe("woken");
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.done).toBeNull();
  });

  it("drain ticks while the child works", async () => {
    const { engine } = engineOver([[status("running", 1)], [], [said("done", 2), status("idle", 3)]]);
    let ticks = 0;
    const settled = await engine.drain("peer", 0, run(), Date.now() + 2000, 1, () => { ticks += 1; });
    expect(settled.outcome).toBe("done");
    expect(ticks).toBe(2);
  });
});

describe("drain — the budget is working time", () => {
  const waiting = (seq: number) => status("waiting_permission", seq);

  it("does not time a child out while it waits on the user, and gives back the time it waited", async () => {
    // THE MUTANT: a fixed deadline. The child waits on the user for twice its budget, then finishes —
    // and is reported (and interrupted) as timed out for a wait the user caused.
    const batches: StoredSessionEvent[][] = [[status("running", 1)], [waiting(2)], ...Array.from({ length: 30 }, () => []), [status("running", 3)], [], [said("done", 4), status("idle", 5)]];
    const { engine, interrupted } = engineOver(batches);
    const settled = await engine.drain("child", 0, run(), Date.now() + 40, 4);
    expect(settled.outcome).toBe("done");
    expect(interrupted).toEqual([]);
  });

  it("still times out a child that is working past its budget", async () => {
    const { engine, interrupted } = engineOver([[status("running", 1)], []]);
    const settled = await engine.drain("child", 0, run(), Date.now() + 30, 4);
    expect(settled.outcome).toBe("timeout");
    expect(interrupted).toEqual(["child"]);
  });
});

describe("drain — a turn that ends on a background command", () => {
  it("waits for the reply of a Claude child woken with no running status, however slow it is", async () => {
    // The order a real Claude child's transcript has: the turn ends with
    // `sleep 20` in the background; 20 s later the work stops, the CLI's wake writes `init` and `idle`,
    // and the reply comes 1.4 s after that, with no `running` in between. THE MUTANT: the wake not
    // read as a turn coming, and the run settles on "STARTED" once the work has been gone a second.
    let holding = true;
    let i = 0;
    const feed: (() => StoredSessionEvent[])[] = [
      () => [status("running", 1), said("STARTED", 2), status("idle", 3)],
      () => { holding = false; return [ev({ type: "background_task", ts: 0, payload: { toolUseId: "t", status: "stopped" } } as SessionEvent, 4), ev({ type: "init", ts: 0, payload: { providerSessionId: "p", model: "m", tools: [], cwd: "/" } } as SessionEvent, 5), status("idle", 6)]; },
    ];
    let quietUntil = 0;
    const engine = new DelegationEngine({
      sessions: {
        events: () => {
          if (i < feed.length) { const batch = feed[i++]!(); if (i === feed.length) quietUntil = Date.now() + BACKGROUND_RECHECK_MS + 500; return batch; }
          if (Date.now() < quietUntil || i > feed.length) return [];
          i += 1;
          return [said("DONE", 7), status("idle", 8)];
        },
        interrupt: async () => {},
        holdsBackgroundWork: async () => holding,
      },
    });
    const settled = await engine.drain("child", 0, run(), Date.now() + 10_000, 20);
    expect(settled).toMatchObject({ outcome: "done", finalText: "DONE", background: "settled" });
  }, 15_000);

  it("settles on a woken turn that only calls tools and goes idle without a word", async () => {
    // A child woken by its background command may only act on the result: a tool call, its result, and
    // idle, with no text and no `running`. THE MUTANT: only text or `running` counted as answering, and
    // the run waits out its budget.
    let holding = true;
    const feed: StoredSessionEvent[][] = [
      [status("running", 1), said("STARTED", 2), status("idle", 3)],
      [],
      [ev({ type: "background_task", ts: 0, payload: { toolUseId: "t", status: "stopped" } } as SessionEvent, 4), ev({ type: "init", ts: 0, payload: { providerSessionId: "p", model: "m", tools: [], cwd: "/" } } as SessionEvent, 5), status("idle", 6)],
      [ev({ type: "tool_call", ts: 0, payload: { toolUseId: "u", name: "Bash", input: { command: "git push" }, parentToolUseId: null } } as SessionEvent, 7), ev({ type: "tool_result", ts: 0, payload: { toolUseId: "u", content: "ok", isError: false } } as SessionEvent, 8), status("idle", 9)],
    ];
    let i = 0;
    const engine = new DelegationEngine({
      sessions: {
        events: () => { const batch = feed[i++] ?? []; if (i === 2) holding = false; return batch; },
        interrupt: async () => {},
        holdsBackgroundWork: async () => holding,
      },
    });
    const began = Date.now();
    const settled = await engine.drain("child", 0, run(), Date.now() + 8_000, 20);
    expect(settled).toMatchObject({ outcome: "done", background: "settled" });
    expect(Date.now() - began).toBeLessThan(4_000);
  }, 15_000);
});

describe("involves — what the idle-engine reaper asks before it stops a session's engine", () => {
  it("is true for either end of a run still executing, and false once it settles", () => {
    const { engine } = engineOver([[]]);
    const r = engine.begin("parent", "child", { detached: true });
    expect(engine.involves("parent")).toBe(true);
    expect(engine.involves("child")).toBe(true);
    expect(engine.involves("bystander")).toBe(false);
    r.done = { outcome: "replied" } as unknown as NonNullable<ActiveRun["done"]>;
    expect(engine.involves("parent")).toBe(false);
    expect(engine.involves("child")).toBe(false);
  });
});

describe("drain — a plan is the child's report", () => {
  const planned = (text: string, seq: number) => ev({ type: "plan", ts: 0, payload: { planId: "toolu_plan", text } } as SessionEvent, seq);
  const settle = (engine: DelegationEngine) => engine.drain("child", 0, run(), Date.now() + 2000, 1);
  const plan = `# Verdict\n\n${"A finding the parent needs to read. ".repeat(200)}`;

  it("hands the plan back whole, though the child said only a line before it", async () => {
    const { engine } = engineOver([[status("running", 1), said("Here is the plan.", 2), planned(plan, 3), status("idle", 4)]]);
    expect(await settle(engine)).toMatchObject({ outcome: "done", finalText: plan });
  });

  it("keeps the plan when the child adds a line after it is handed back", async () => {
    const { engine } = engineOver([[status("running", 1), planned(plan, 2), said("Handed back.", 3), status("idle", 4)]]);
    expect((await settle(engine)).finalText).toBe(`${plan}\n\nHanded back.`);
  });

  it("settles a turn that ended on a plan with nothing said at all", async () => {
    const { engine } = engineOver([[status("running", 1), planned(plan, 2), status("idle", 3)], []]);
    expect(await settle(engine)).toMatchObject({ outcome: "done", finalText: plan });
  });
});

describe("awaitsReport — whether a plan goes back instead of asking", () => {
  it("is true for a child its parent is still waiting on, and for nobody else", () => {
    const { engine } = engineOver([[]]);
    const child = engine.begin("parent", "child", { detached: true });
    engine.begin("asker", "peer", { interruptOnCancel: false });
    expect(engine.awaitsReport("child")).toBe(true);
    expect(engine.awaitsReport("parent")).toBe(false);
    expect(engine.awaitsReport("peer")).toBe(false);
    child.done = { outcome: "done" } as unknown as NonNullable<ActiveRun["done"]>;
    expect(engine.awaitsReport("child")).toBe(false);
  });
});

/**
 * The line: what waits, in what order it is served, and what takes a run out of it. The transcripts are
 * empty, so a run ends only when a test ends it.
 */
describe("the line", () => {
  function lineOf(atOnce: number) {
    const limit = { now: atOnce };
    const interrupted: string[] = [];
    const announced: string[] = [];
    const started: string[] = [];
    const engine = new DelegationEngine({
      sessions: { events: () => [], interrupt: async (id) => { interrupted.push(id); } },
      atOnce: () => limit.now,
      onChange: (parent, child, placesOnly) => { announced.push(`${parent}:${child ?? "-"}${placesOnly ? ":places" : ""}`); },
    });
    const ends = new Map<string, (s: SettledRun) => void>();
    const enter = (lead: string, child: string, opts: { byPerson?: boolean } = {}): ActiveRun =>
      engine.queue(lead, child, (run) => new Promise((resolve) => {
        const cut = engine.launch(run);
        if (cut) { resolve(cut); return; }
        started.push(child);
        ends.set(child, resolve);
      }), { detached: true, ...opts });
    const end = async (child: string) => {
      ends.get(child)!({ outcome: "done", finalText: "ok", lastStatus: "idle", texts: ["ok"], editedFiles: [] });
      await new Promise((r) => setImmediate(r));
    };
    const line = () => engine.waiting().map((r) => r.childSessionId);
    return { engine, limit, interrupted, announced, started, enter, end, line };
  }

  it("starts as many as the machine runs at once, and the next when one ends", async () => {
    const l = lineOf(2);
    for (const c of ["a1", "a2", "a3", "a4"]) l.enter("A", c);
    expect(l.started).toEqual(["a1", "a2"]);
    expect(l.engine.liveRuns("A").map((r) => r.place)).toEqual([undefined, undefined, 1, 2]);
    await l.end("a1");
    expect(l.started).toEqual(["a1", "a2", "a3"]);
    expect(l.engine.liveRuns("A").map((r) => [r.sessionId, r.place])).toEqual([["a2", undefined], ["a3", undefined], ["a4", 1]]);
  });

  it("takes turns between leads, so twenty tasks do not hold up another lead's one", async () => {
    // THE MUTANT: one queue, oldest first. b1 would wait behind every one of A's.
    const l = lineOf(1);
    for (let i = 1; i <= 20; i++) l.enter("A", `a${i}`);
    l.enter("B", "b1");
    l.enter("C", "c1");
    l.enter("C", "c2");
    expect(l.line().slice(0, 6)).toEqual(["b1", "c1", "a2", "c2", "a3", "a4"]);
    for (const c of ["a1", "b1", "c1", "a2", "c2"]) await l.end(c);
    // And the places told are the order served.
    expect(l.started).toEqual(["a1", "b1", "c1", "a2", "c2", "a3"]);
  });

  it("puts a sub-agent the person started first, and does not count it as its lead's turn", async () => {
    const l = lineOf(1);
    l.enter("A", "a1");
    l.enter("A", "a2");
    l.enter("B", "b1");
    l.enter("B", "mine", { byPerson: true });
    expect(l.line()).toEqual(["mine", "b1", "a2"]);
    await l.end("a1");
    await l.end("mine");
    expect(l.started).toEqual(["a1", "mine", "b1"]);
  });

  it("follows the limit as it moves, and never stops one that is running", async () => {
    const l = lineOf(3);
    for (let i = 1; i <= 5; i++) l.enter("A", `a${i}`);
    l.limit.now = 1;
    l.engine.advance();
    expect(l.started).toHaveLength(3);
    expect(l.interrupted).toEqual([]);
    await l.end("a1");
    await l.end("a2");
    expect(l.started).toHaveLength(3); // one is still going, which is as many as there may be
    l.limit.now = 3;
    l.engine.advance();
    expect(l.started).toEqual(["a1", "a2", "a3", "a4", "a5"]);
  });

  it("gives a new run no slot while others wait, even when the machine can suddenly run more", () => {
    const l = lineOf(1);
    l.enter("A", "a1");
    l.enter("A", "a2");
    l.limit.now = 2;
    expect(l.engine.reserve()).toBeNull();
    l.enter("B", "b1");
    expect(l.started).toHaveLength(2);
    expect(l.engine.waiting()).toHaveLength(1);
  });

  it("holds a slot for a run being set up, and gives it to the next if that run is refused", () => {
    const l = lineOf(1);
    const release = l.engine.reserve();
    expect(release).not.toBeNull();
    expect(l.engine.reserve()).toBeNull();
    l.enter("A", "a1");
    expect(l.started).toEqual([]);
    release!();
    release!();
    expect(l.started).toEqual(["a1"]);
    expect(l.engine.reserve()).toBeNull();
  });

  it("a slot is not held by a question to a peer, nor by a child waiting on the person", async () => {
    // THE MUTANT: count them. A few prompts nobody is there to answer would hold up everything in line.
    const asked = new DelegationEngine({
      sessions: { events: (_id, after) => (after === 0 ? [status("waiting_permission", 1)] : []), interrupt: async () => {} },
      atOnce: () => 1,
    });
    asked.begin("A", "peer", { interruptOnCancel: false });
    const run = asked.begin("A", "a1", { detached: true });
    let began = false;
    asked.queue("A", "a2", () => { began = true; return new Promise(() => {}); });
    expect(began).toBe(false);
    asked.watch(run, "a1", 0, Date.now() + 60_000, 5);
    await vi.waitFor(() => expect(began).toBe(true));
    asked.parentInterrupted("A");
  });

  it("ending a run that never settled through the watcher frees its slot too", () => {
    // A browser agent's and a reviewer's runs leave the registry by `end` alone.
    const l = lineOf(1);
    const browser = l.engine.begin("A", "browser");
    l.enter("B", "b1");
    expect(l.started).toEqual([]);
    l.engine.end("A", browser);
    expect(l.started).toEqual(["b1"]);
  });

  it("a stopped lead's waiting runs settle as cancelled without a stop sent to their children", async () => {
    const l = lineOf(1);
    l.enter("B", "b1");
    const waiting = l.enter("A", "a1");
    const mine = l.enter("A", "mine", { byPerson: true });
    l.engine.parentInterrupted("A", { sparePeople: true });
    await expect(waiting.settled).resolves.toMatchObject({ outcome: "interrupted", neverBegan: expect.any(String) });
    expect(l.interrupted).toEqual([]);
    expect(mine.done).toBeNull();
    expect(l.line()).toEqual(["mine"]);
  });

  it("a clock's turn that ran over leaves its waiting runs in line", () => {
    const l = lineOf(1);
    l.enter("A", "a1");
    l.enter("A", "a2");
    l.engine.parentInterrupted("A", { sparePeople: true, spareDetached: true });
    expect(l.line()).toEqual(["a2"]);
  });

  it("a run's time starts when its goal goes out, not when its worktree began to be made", () => {
    const l = lineOf(1);
    const run = l.engine.queue("A", "a1", () => new Promise(() => {}));
    run.startedAt = 0;
    l.engine.launch(run);
    expect(run.startedAt).toBeGreaterThan(0);
  });

  it("a child stopped while it is being set up is never sent its goal", async () => {
    // THE MUTANT: look only when it is taken off the line. Making a worktree takes seconds.
    const l = lineOf(1);
    let ready!: () => void;
    const sent: string[] = [];
    const run = l.engine.queue("A", "a1", async (r) => {
      await new Promise<void>((resolve) => { ready = resolve; });
      const cut = l.engine.launch(r);
      if (cut) return cut;
      sent.push("goal");
      return new Promise(() => {});
    });
    expect(l.engine.awaitsGoal("a1")).toBe(true);
    l.engine.dropWaiting("a1", "stopped");
    ready();
    await expect(run.settled).resolves.toMatchObject({ outcome: "stopped" });
    expect(sent).toEqual([]);
  });

  it("a start that throws settles as failed with its reason, and frees the slot", async () => {
    const l = lineOf(1);
    const run = l.engine.queue("A", "a1", async () => { throw new Error("no room on the disk"); });
    l.enter("A", "a2");
    await expect(run.settled).resolves.toMatchObject({ outcome: "failed", neverBegan: "It could not start: no room on the disk" });
    expect(l.started).toEqual(["a2"]);
  });

  it("a waiting run blocks its caller, and keeps neither end's engine up", () => {
    const l = lineOf(1);
    l.engine.begin("B", "b1");
    l.engine.queue("A", "a1", () => new Promise(() => {}));
    expect(l.engine.hasRun("A")).toBe(true);
    expect(l.engine.involves("A")).toBe(false);
    expect(l.engine.involves("a1")).toBe(false);
    expect(l.engine.involves("B")).toBe(true);
  });

  it("tells every lead whose place moved, as places only", async () => {
    const l = lineOf(1);
    l.enter("A", "a1");
    l.enter("B", "b1");
    l.enter("C", "c1");
    l.announced.length = 0;
    await l.end("a1");
    expect(l.announced).toContain("C:-:places");
    expect(l.engine.liveRuns("C")[0]!.place).toBe(1);
  });

  it("starts nothing once the server is stopping", async () => {
    const l = lineOf(1);
    l.enter("A", "a1");
    l.enter("A", "a2");
    l.engine.close();
    await l.end("a1");
    expect(l.started).toEqual(["a1"]);
  });
});
