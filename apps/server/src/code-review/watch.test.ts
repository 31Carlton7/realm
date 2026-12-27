import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prKey, type PrCheck, type PrLive, type PrRef } from "@realm/contracts";
import { RpcError } from "../store/rows";
import type { GhClient } from "./gh";
import { FAST_POLL_MAX, HOURLY_READS, PrWatcher, SHIP_WATCH_MS, type PrEvent } from "./watch";

/**
 * The PR watcher against a `GhClient` that answers whatever the test last set, on fake timers: when
 * it reads, what it broadcasts, and what it tells the notifications feed.
 */

const ref: PrRef = { owner: "acme", repo: "widgets", number: 42 };
const check = (name: string, over: Partial<PrCheck> = {}): PrCheck =>
  ({ name, state: "success", url: null, phase: "done", workflow: "CI", startedAt: 1, completedAt: 2, required: false, ...over });
const running = check("test", { state: "pending", phase: "running", completedAt: null });

type Answer = Omit<PrLive, "ref" | "checkedAt"> | RpcError;
const reading = (over: Partial<PrLive> = {}): Answer => ({
  title: "Stream the tokenizer", base: "main", state: "open", draft: false, headSha: "aaa1111", updatedAt: 1, mergeable: "mergeable",
  mergeState: "clean", decision: null, checks: [check("lint")], mergedAt: null, mergedBy: null, autoMerge: false, error: null, ...over,
});

function rig() {
  const answers = new Map<string, Answer>();
  let answer: Answer = reading();
  let required: string[] = [];
  let reset: number | null = null;
  const gh = {
    live: vi.fn(async (r: PrRef, at: number): Promise<PrLive> => {
      const a = answers.get(prKey(r)) ?? answer;
      if (a instanceof RpcError) throw a;
      return { ...a, ref: r, checkedAt: at };
    }),
    requiredChecks: vi.fn(async () => required),
    rateLimitReset: vi.fn(async () => reset),
    dispatchedRuns: vi.fn(async () => []),
  };
  const broadcast = vi.fn();
  const applyLive = vi.fn();
  const prMerged = vi.fn();
  const prChecksFailed = vi.fn();
  const watcher = new PrWatcher({
    gh: gh as unknown as GhClient, rpc: { broadcast }, codeReview: { applyLive }, notifications: { prMerged, prChecksFailed },
    spaceOf: (holder) => (holder === "changes:env1" ? "space1" : null),
  });
  return {
    watcher, gh, broadcast, applyLive, prMerged, prChecksFailed,
    answer: (a: Answer) => { answer = a; },
    answerFor: (r: PrRef, a: Answer) => answers.set(prKey(r), a),
    require: (names: string[]) => { required = names; },
    resetAt: (ms: number) => { reset = ms; },
    reads: (r: PrRef = ref) => gh.live.mock.calls.filter(([x]) => prKey(x) === prKey(r)).length,
    runReads: () => gh.dispatchedRuns.mock.calls.length,
  };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let r: ReturnType<typeof rig>;
beforeEach(() => { vi.useFakeTimers(); r = rig(); });
afterEach(() => { r.watcher.close(); vi.useRealTimers(); });

describe("cadence", () => {
  it("reads every 10 s while a check runs, and every minute once they settle", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    expect(r.reads()).toBe(1);
    await tick(9_999);
    expect(r.reads()).toBe(1);
    r.answer(reading());
    await tick(1);
    expect(r.reads()).toBe(2);
    await tick(59_999);
    expect(r.reads()).toBe(2);
    await tick(1);
    expect(r.reads()).toBe(3);
  });

  it("reads fast while GitHub is still working out whether it can merge", async () => {
    r.answer(reading({ mergeable: "unknown" }));
    await r.watcher.watch(ref, "changes:env1");
    await tick(10_000);
    expect(r.reads()).toBe(2);
  });

  it("stops reading once the request has merged", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(reading({ state: "merged", mergedAt: 5, mergedBy: "octo" }));
    await tick(10_000);
    expect(r.reads()).toBe(2);
    await tick(3_600_000);
    expect(r.reads()).toBe(2);
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("doubles the wait after each failed read, up to five minutes, and keeps the last reading", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(new RpcError("GH_FAILED", "error connecting to api.github.com"));
    await tick(10_000); // fails: next in 20 s
    expect(r.reads()).toBe(2);
    expect(r.broadcast).toHaveBeenLastCalledWith("codeReview.prChanged", expect.objectContaining({
      live: expect.objectContaining({ state: "open", error: "error connecting to api.github.com" }) }));
    await tick(19_999);
    expect(r.reads()).toBe(2);
    await tick(1); // fails again: next in 40 s
    expect(r.reads()).toBe(3);
    await tick(39_999);
    expect(r.reads()).toBe(3);
    await tick(1);
    expect(r.reads()).toBe(4);
    await tick(80_000 + 160_000 + 300_000);
    expect(r.reads()).toBe(7);
    await tick(299_999); // capped
    expect(r.reads()).toBe(7);
    await tick(1);
    expect(r.reads()).toBe(8);
    // An error is never written over Code review's detail.
    expect(r.applyLive).toHaveBeenCalledTimes(1);
  });

  it("pauses on a spent rate limit until GitHub says it refills", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(new RpcError("GH_RATE_LIMITED", "GitHub's rate limit for this account is spent"));
    r.resetAt(Date.now() + 15 * 60_000);
    await tick(10_000);
    expect(r.reads()).toBe(2);
    await tick(15 * 60_000 - 10_000 - 1);
    expect(r.reads()).toBe(2);
    r.answer(reading({ checks: [running] }));
    await tick(1);
    expect(r.reads()).toBe(3);
    await tick(10_000);
    expect(r.reads()).toBe(4);
  });

  it(`holds no more than ${FAST_POLL_MAX} requests to the fast pace, letting the least recently watched slow`, async () => {
    r.answer(reading({ checks: [running] }));
    const refs = Array.from({ length: FAST_POLL_MAX + 1 }, (_, i) => ({ owner: "acme", repo: "widgets", number: i + 1 }));
    for (const x of refs) { await r.watcher.watch(x, "changes:env1"); await tick(1); }
    // The first was scheduled fast before the others came; from its next read it is the one let go.
    await tick(10_000);
    expect(refs.map((x) => r.reads(x))).toEqual(refs.map(() => 2));
    await tick(50_000);
    expect(r.reads(refs[0]!)).toBe(2);
    expect(refs.slice(1).map((x) => r.reads(x))).toEqual(refs.slice(1).map(() => 7));
  });
});

describe("agents waiting", () => {
  const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ owner: "acme", repo: "widgets", number: from + i }));
  const HOUR = 3_600_000;

  it("reads for an agent every 30 s while checks run, and as often as a pane asks once one looks", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "agent:s1~1");
    await tick(29_999);
    expect(r.reads()).toBe(1);
    await tick(1);
    expect(r.reads()).toBe(2);
    await r.watcher.watch(ref, "tab:item1");
    await tick(10_000);
    expect(r.reads()).toBe(4);
  });

  it("reads for the team board each minute while checks run and every five once they settle, and makes no notification", async () => {
    // THE MUTANT: the board's hold counted as on screen, which spends the panes' budget on every open row.
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "board:1");
    await tick(59_999);
    expect(r.reads()).toBe(1);
    await tick(1);
    expect(r.reads()).toBe(2);
    r.answer(reading({ checks: [check("test", { state: "failure" })] }));
    await tick(60_000);
    expect(r.reads()).toBe(3);
    expect(r.prChecksFailed).not.toHaveBeenCalled();
    await tick(299_999);
    expect(r.reads()).toBe(3);
    await tick(1);
    expect(r.reads()).toBe(4);
  });

  it.each([[5, 600, 30], [20, 2_400, 30], [60, HOURLY_READS, 72]])("%i requests cost about %i reads an hour, each read every %i s", async (n, hourly, pace) => {
    r.answer(reading({ checks: [running] }));
    for (const x of many(n)) await r.watcher.watch(x, `agent:s${x.number}~1`);
    await tick(HOUR); // the pace each settles to as the others arrive
    expect(r.watcher.agentPaceMs()).toBe(pace * 1_000);
    const before = r.gh.live.mock.calls.length;
    await tick(HOUR);
    const spent = r.gh.live.mock.calls.length - before;
    expect(spent).toBeGreaterThan(hourly * 0.95);
    expect(spent).toBeLessThanOrEqual(hourly * 1.02);
  });

  it("slows the agents and not the panes, and stays inside GitHub's hour with both at their most", async () => {
    // THE MUTANT: a budget that counts the agents alone. 8 fast panes and 60 agents then spend 5,880.
    r.answer(reading({ checks: [running] }));
    const panes = many(FAST_POLL_MAX, 101);
    for (const x of panes) await r.watcher.watch(x, `tab:${x.number}`);
    for (const x of many(60)) await r.watcher.watch(x, `agent:s${x.number}~1`);
    await tick(HOUR);
    const [paneBefore, before] = [r.reads(panes[0]!), r.gh.live.mock.calls.length];
    await tick(HOUR);
    expect(r.reads(panes[0]!) - paneBefore).toBe(360);
    expect(r.gh.live.mock.calls.length - before).toBeLessThan(3_600);
  });

  it("reads the runs started by hand only for a wait that asks, and no faster than an agent's pace while a pane reads every 10 s", async () => {
    // THE MUTANT: the runs read on every read of the request, which adds a call to each of a pane's fast reads.
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "tab:item1");
    await r.watcher.watch(ref, "board:1");
    await tick(60_000);
    expect(r.runReads()).toBe(0);
    await r.watcher.watch(ref, "agent:s1~1", { runs: true });
    const [reads, runReads] = [r.reads(), r.runReads()];
    await tick(HOUR);
    expect(r.reads() - reads).toBe(360);
    expect(r.runReads() - runReads).toBe(120);
    r.watcher.unwatch(ref, "agent:s1~1");
    await tick(HOUR);
    expect(r.runReads() - runReads).toBe(120);
  });

  it("counts the waits' reads of runs started by hand in the hour's budget", async () => {
    // THE MUTANT: those reads left out of the budget. 60 waits then spend 3,000 reads of the request and 3,000 of runs.
    r.answer(reading({ checks: [running] }));
    for (const x of many(60)) await r.watcher.watch(x, `agent:s${x.number}~1`, { runs: true });
    await tick(HOUR);
    const before = r.gh.live.mock.calls.length + r.runReads();
    await tick(HOUR);
    const spent = r.gh.live.mock.calls.length + r.runReads() - before;
    expect(spent).toBeGreaterThan(HOURLY_READS * 0.95);
    expect(spent).toBeLessThanOrEqual(HOURLY_READS * 1.02);
  });

  it("stops every request's reads at the first refusal, and starts them again one after another", async () => {
    // THE MUTANT: a pause per request. Each of the others then finds the limit out with a call of its own.
    r.answer(reading({ checks: [running] }));
    for (const x of many(5)) { await r.watcher.watch(x, `agent:s${x.number}~1`); await tick(1_000); }
    r.answer(new RpcError("GH_RATE_LIMITED", "spent"));
    const refill = Date.now() + 20 * 60_000;
    r.resetAt(refill);
    const before = r.gh.live.mock.calls.length;
    await tick(19 * 60_000);
    expect(r.gh.live.mock.calls.length - before).toBe(1);
    expect(r.watcher.limitedUntil()).toBe(refill);
    // Somebody new asking meanwhile spends nothing either.
    await expect(r.watcher.watch({ ...ref, number: 77 }, "agent:s9~1")).rejects.toMatchObject({ code: "GH_RATE_LIMITED" });
    expect(r.gh.live.mock.calls.length - before).toBe(1);
    r.answer(reading({ checks: [running] }));
    await tick(refill - Date.now());
    expect(r.gh.live.mock.calls.length - before).toBe(2);
    await tick(2_500);
    expect(r.gh.live.mock.calls.length - before).toBe(7);
    expect(r.watcher.limitedUntil()).toBeNull();
  });

  it("makes no notification for a request only agents hold", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "agent:s1~1");
    r.answer(reading({ checks: [check("e2e", { state: "failure" })] }));
    await tick(30_000);
    r.answer(reading({ state: "merged" }));
    await tick(60_000);
    expect(r.prChecksFailed).not.toHaveBeenCalled();
    expect(r.prMerged).not.toHaveBeenCalled();
  });

  it("takes a reading young enough without a new one, and keeps the next read on time however often it is asked", async () => {
    // THE MUTANT: each cached answer starts the clock again, and a caller asking every 5 s stops the reads.
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "agent:s1~1");
    for (let i = 0; i < 5; i++) {
      await tick(5_000);
      await r.watcher.watch(ref, `agent:s2~${i}`, { maxAgeMs: 30_000 });
    }
    expect(r.reads()).toBe(1);
    await tick(5_000);
    expect(r.reads()).toBe(2);
  });

  it("quickens a request only a ship held, from the reading it already had", async () => {
    r.answer(reading({ checks: [running] }));
    r.watcher.watchShip({ id: "ship1", prUrl: "https://github.com/acme/widgets/pull/42", createdAt: Date.now() });
    await tick(4_000);
    await r.watcher.watch(ref, "agent:s1~1", { maxAgeMs: 5_000 });
    expect(r.reads()).toBe(1);
    await tick(26_000);
    expect(r.reads()).toBe(2);
  });
});

describe("events", () => {
  const heard = () => { const events: PrEvent[] = []; r.watcher.onEvent((e) => events.push(e)); return { events, kinds: () => events.map((e) => `${e.kind}@${e.headSha}`) }; };

  it("tells each thing that happens once per head, and again for a new one", async () => {
    const h = heard();
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "agent:s1~1");
    r.answer(reading({ checks: [running, check("e2e", { state: "failure" })] }));
    await tick(90_000);
    expect(h.kinds()).toEqual(["checks_failed@aaa1111"]);
    r.answer(reading({ mergeable: "conflicting" })); // re-run green, while main moved
    await tick(180_000);
    expect(h.kinds()).toEqual(["checks_failed@aaa1111", "checks_finished@aaa1111", "conflicts@aaa1111"]);
    r.answer(reading({ headSha: "bbb2222" }));
    await tick(120_000);
    r.answer(reading({ headSha: "bbb2222", state: "merged" }));
    await tick(120_000);
    expect(h.kinds().slice(3)).toEqual(["checks_finished@bbb2222", "merged@bbb2222"]);
    expect(h.events.every((e) => e.news)).toBe(true);
  });

  it("does not tell a head again after everyone let go and somebody came back", async () => {
    const h = heard();
    await r.watcher.watch(ref, "agent:s1~1");
    r.watcher.unwatch(ref, "agent:s1~1");
    await r.watcher.watch(ref, "agent:s2~1");
    expect(h.kinds()).toEqual(["checks_finished@aaa1111"]);
    // Its first look found it so: what the listener does with old news is its own to decide.
    expect(h.events[0]!.news).toBe(false);
  });

  it("does not take checks that ended a moment ago for all of them", async () => {
    const h = heard();
    r.answer(reading({ checks: [check("changes", { completedAt: Date.now() })] }));
    await r.watcher.watch(ref, "agent:s1~1");
    expect(h.kinds()).toEqual([]);
    await tick(30_000);
    expect(h.kinds()).toEqual(["checks_finished@aaa1111"]);
  });

  it("goes on reading, and telling the others, when a listener throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    r.watcher.onEvent(() => { throw new Error("no"); });
    const h = heard();
    await expect(r.watcher.watch(ref, "agent:s1~1")).resolves.toMatchObject({ headSha: "aaa1111" });
    expect(h.kinds()).toHaveLength(1);
    log.mockRestore();
  });
});

describe("holders", () => {
  it("keeps reading while any holder is left", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    await r.watcher.watch(ref, "tab:item1");
    expect(r.reads()).toBe(2); // a new holder reads at once
    await r.watcher.watch(ref, "tab:item1");
    expect(r.reads()).toBe(2); // the same holder again does not
    r.watcher.unwatch(ref, "tab:item1");
    await tick(10_000);
    expect(r.reads()).toBe(3);
    r.watcher.unwatch(ref, "changes:env1");
    await tick(600_000);
    expect(r.reads()).toBe(3);
  });

  it("keeps one window's hold when another window showing the same request lets go of its own", async () => {
    // Two windows on one request in Code review, each as `review:<key>`. THE MUTANT: holds keyed by
    // the holder alone, and the first window's unwatch drops the second's.
    const win = () => { const on = new Map<string, () => void>(); return { once: (e: string, fn: () => void) => on.set(e, fn), close: () => on.get("close")?.() }; };
    const [a, b] = [win(), win()];
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "review:acme/widgets#42", { client: a });
    await r.watcher.watch(ref, "review:acme/widgets#42", { client: b });
    expect(r.watcher.holders(ref)).toHaveLength(2);
    r.watcher.unwatch(ref, "review:acme/widgets#42", a);
    await tick(10_000);
    expect(r.reads()).toBe(3);
    // A window that goes without letting go (a reload, a crash) takes its holds with it.
    b.close();
    expect(r.watcher.holders(ref)).toEqual([]);
    await tick(600_000);
    expect(r.reads()).toBe(3);
  });

  it("asks a window's hold for its space by the surface's own name", async () => {
    const once = () => {};
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1~3", { client: { once } });
    r.answer(reading({ state: "merged", mergedAt: 5, mergedBy: "octo" }));
    await tick(10_000);
    expect(r.prMerged).toHaveBeenCalledWith(expect.objectContaining({ spaceId: "space1" }));
  });

  it("lets go of a holder whose request cannot be read, when there was nothing to show", async () => {
    r.answer(new RpcError("PR_NOT_FOUND", "GitHub has no pull request there"));
    await expect(r.watcher.watch(ref, "tab:item1")).rejects.toMatchObject({ code: "PR_NOT_FOUND" });
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("watches a ship's request for a day from the ship, every five minutes while nothing else holds it", async () => {
    r.answer(reading({ checks: [running] }));
    r.watcher.watchShip({ id: "ship1", prUrl: "https://github.com/acme/widgets/pull/42", createdAt: Date.now() - SHIP_WATCH_MS + 7 * 60_000 });
    await tick(0);
    expect(r.watcher.holders(ref)).toEqual(["ship:ship1"]);
    expect(r.reads()).toBe(1);
    await tick(299_999);
    expect(r.reads()).toBe(1);
    await tick(1);
    expect(r.reads()).toBe(2);
    // Its day is up before the next read.
    await tick(300_000);
    expect(r.reads()).toBe(2);
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("watches no ship whose link is not a pull request, or whose day is over", async () => {
    r.watcher.watchShip({ id: "a", prUrl: "https://github.com/acme/widgets/compare/main...feature", createdAt: Date.now() });
    r.watcher.watchShip({ id: "b", prUrl: "https://github.com/acme/widgets/pull/42", createdAt: Date.now() - SHIP_WATCH_MS });
    r.watcher.watchShip({ id: "c", prUrl: null, createdAt: Date.now() });
    await tick(0);
    expect(r.gh.live).not.toHaveBeenCalled();
  });
});

describe("what it tells", () => {
  it("broadcasts a reading only when it changed", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    await tick(30_000);
    expect(r.reads()).toBe(4);
    expect(r.broadcast).toHaveBeenCalledTimes(1);
    r.answer(reading({ checks: [check("test")] }));
    await tick(10_000);
    expect(r.broadcast).toHaveBeenCalledTimes(2);
    expect(r.broadcast).toHaveBeenLastCalledWith("codeReview.prChanged", { key: "acme/widgets#42", live: expect.objectContaining({ checks: [check("test")] }) });
    expect(r.applyLive).toHaveBeenCalledTimes(2);
  });

  it("marks the checks a branch rule requires, asking once per head", async () => {
    r.require(["test"]);
    r.answer(reading({ checks: [running, check("lint")] }));
    const live = await r.watcher.watch(ref, "changes:env1");
    expect(live.checks.map((c) => [c.name, c.required])).toEqual([["test", true], ["lint", false]]);
    await tick(20_000);
    expect(r.gh.requiredChecks).toHaveBeenCalledTimes(1);
    r.answer(reading({ headSha: "bbb2222", checks: [running] }));
    await tick(10_000);
    expect(r.gh.requiredChecks).toHaveBeenCalledTimes(2);
  });

  it("asks which are required again when a check it had not listed turns up, and not at all with none", async () => {
    r.answer(reading({ checks: [] }));
    await r.watcher.watch(ref, "changes:env1");
    expect(r.gh.requiredChecks).not.toHaveBeenCalled();
    r.answer(reading({ checks: [check("lint")] }));
    await tick(60_000);
    r.require(["e2e"]);
    r.answer(reading({ checks: [check("lint"), check("e2e", { state: "failure" })] }));
    await tick(60_000);
    expect(r.broadcast.mock.lastCall![1].live.checks.map((c: PrCheck) => [c.name, c.required])).toEqual([["lint", false], ["e2e", true]]);
    expect(r.gh.requiredChecks).toHaveBeenCalledTimes(2);
  });

  it("tells a merge once, in the space of whoever held it, and not for a request first read merged", async () => {
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(reading({ state: "merged", mergedAt: 5, mergedBy: "octo" }));
    await tick(10_000);
    expect(r.prMerged).toHaveBeenCalledTimes(1);
    expect(r.prMerged).toHaveBeenCalledWith({ spaceId: "space1", ref, title: "#42 merged into main", body: "Stream the tokenizer" });
    // Opened again later, it is read merged at once: old news, not a second merge.
    await r.watcher.watch(ref, "changes:env1");
    expect(r.reads()).toBe(3);
    expect(r.prMerged).toHaveBeenCalledTimes(1);
  });

  it("tells failing checks once per head, and again for a new head", async () => {
    const failing = (sha: string) => reading({ headSha: sha, checks: [check("e2e", { state: "failure" }), check("lint", { state: "failure" }), check("test")] });
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(failing("aaa1111"));
    await tick(60_000);
    r.answer(reading({ headSha: "aaa1111", checks: [check("e2e", { state: "failure", completedAt: 9 }), check("lint", { state: "failure" }), check("test")] }));
    await tick(60_000);
    expect(r.prChecksFailed).toHaveBeenCalledTimes(1);
    expect(r.prChecksFailed).toHaveBeenCalledWith({ spaceId: "space1", ref, headSha: "aaa1111", title: "2 checks failed on #42", body: "e2e, lint" });
    r.answer(failing("bbb2222"));
    await tick(60_000);
    expect(r.prChecksFailed).toHaveBeenCalledTimes(2);
    expect(r.prChecksFailed).toHaveBeenLastCalledWith(expect.objectContaining({ headSha: "bbb2222" }));
  });

  it("does not tell a re-run that fails again at the same head", async () => {
    const failing = reading({ checks: [check("e2e", { state: "failure" })] });
    r.answer(reading({ checks: [running] }));
    await r.watcher.watch(ref, "changes:env1");
    r.answer(failing);
    await tick(10_000);
    r.answer(reading({ checks: [check("e2e", { state: "pending", phase: "queued" })] }));
    await tick(60_000);
    r.answer(failing);
    await tick(10_000);
    expect(r.reads()).toBe(4);
    expect(r.prChecksFailed).toHaveBeenCalledTimes(1);
  });

  it("does not tell checks that were already failing when it was first read", async () => {
    r.answer(reading({ checks: [check("e2e", { state: "failure" })] }));
    await r.watcher.watch(ref, "changes:env1");
    await tick(120_000);
    expect(r.prChecksFailed).not.toHaveBeenCalled();
  });
});
