import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { tempDir } from "@realm/test-utils";
import { prKey, type PrCheck, type PrLive, type PrRef, type Session } from "@realm/contracts";
import { RpcError } from "../store/rows";
import { gitCapture } from "../workspace/git-exec";
import { createPrTools, repoOf } from "./agent-tools";
import type { DispatchedRun, GhClient } from "./gh";
import { PrWatcher } from "./watch";

/**
 * `pr_wait` and `pr_status` on the real watcher, over a `GhClient` that answers whatever the test last
 * set, on fake timers: what ends a wait, what each answer says, and that nothing is held once it has.
 */

const ref: PrRef = { owner: "acme", repo: "widgets", number: 42 };
const NAME = "acme/widgets#42";
const START = 1_800_000_000_000;
const check = (name: string, over: Partial<PrCheck> = {}): PrCheck =>
  ({ name, state: "success", url: null, phase: "done", workflow: "CI", startedAt: 1, completedAt: 2, required: false, ...over });
const running = check("test", { state: "pending", phase: "running", completedAt: null });
const failed = check("e2e", { state: "failure", url: "https://github.com/acme/widgets/actions/runs/1/job/2" });
const HEAD = "aaa1111222";
const byHand = (id: number, over: Partial<DispatchedRun> = {}): DispatchedRun =>
  ({ id, name: "Live check", url: `https://github.com/acme/widgets/actions/runs/${id}`, phase: "done", conclusion: "success", ...over });

type Answer = Omit<PrLive, "ref" | "checkedAt"> | RpcError;
const reading = (over: Partial<PrLive> = {}): Answer => ({
  title: "Stream the tokenizer", base: "main", state: "open", draft: false, headSha: "aaa1111222", updatedAt: 1, mergeable: "mergeable",
  mergeState: "clean", decision: null, checks: [check("lint")], mergedAt: null, mergedBy: null, autoMerge: false, error: null, ...over,
});
const text = (r: CallToolResult) => r.content.map((c) => (c as { text: string }).text).join("\n");

function rig() {
  let answer: Answer = reading();
  const answers = new Map<string, Answer>();
  let required: string[] = [];
  let reset: number | null = null;
  const open = new Set<number>();
  const runs = new Map<string, DispatchedRun[]>();
  const gh = {
    live: vi.fn(async (r: PrRef, at: number): Promise<PrLive> => {
      const a = answers.get(prKey(r)) ?? answer;
      if (a instanceof RpcError) throw a;
      return { ...a, ref: r, checkedAt: at };
    }),
    requiredChecks: vi.fn(async () => required),
    rateLimitReset: vi.fn(async () => reset),
    openNumbers: vi.fn(async () => open),
    // GitHub's own filter by head: a run is listed only for the sha it ran at.
    dispatchedRuns: vi.fn(async (_r: PrRef, sha: string) => runs.get(sha) ?? []),
  };
  const watcher = new PrWatcher({
    gh: gh as unknown as GhClient, rpc: { broadcast: vi.fn() }, codeReview: { applyLive: vi.fn() },
    notifications: { prMerged: vi.fn(), prChecksFailed: vi.fn() }, spaceOf: () => null,
  });
  const sessions = new Map<string, { id: string; parent: string | null; activityAt: number; prs: string[]; kind?: string }>([["me", { id: "me", parent: null, activityAt: START, prs: [] }]]);
  const listeners = new Set<(m: { queued: boolean }) => void>();
  const queue: { prompt: unknown; msg: { byPerson: boolean } }[] = [];
  const as = (s: { id: string } | undefined) => (s ? ({ dispatchedBy: { kind: (s as { kind?: string }).kind ?? "agent_run" }, ...s, cwd: "/repo", status: "idle" } as unknown as Session) : null);
  const tools = createPrTools({
    watcher: () => watcher, gh,
    sessions: { get: (id) => as(sessions.get(id)), listDispatchedBy: (id) => [...sessions.values()].filter((s) => s.parent === id).map((s) => as(s)!) },
    messages: { onMessage: (_id: string, fn: (m: { queued: boolean }) => void) => { listeners.add(fn); return () => listeners.delete(fn); }, queuedFor: () => queue } as never,
    openedPrs: async (s) => sessions.get(s.id)!.prs,
    git: async (_cwd, args) => ({ code: 0, stderr: "", stdout: args[0] === "remote" ? "origin\tgit@github.com:acme/widgets.git (fetch)\n" : "" }),
  });
  const ctx = (over: { progress?: (m: string, done?: number, total?: number) => void; signal?: AbortSignal } = {}) => ({ sessionId: "me", spaceId: "s", ...over });
  return {
    watcher, gh, tools, sessions, listeners, queue, open,
    answer: (a: Answer) => { answer = a; }, answerFor: (r: PrRef, a: Answer) => answers.set(prKey(r), a),
    require: (names: string[]) => { required = names; }, resetAt: (ms: number) => { reset = ms; },
    dispatch: (sha: string, list: DispatchedRun[]) => runs.set(sha, list),
    reads: () => gh.live.mock.calls.length,
    /** A wait and whatever it has answered so far. */
    wait: (args: Record<string, unknown> = {}, over?: Parameters<typeof ctx>[0]) => {
      const w = { result: null as CallToolResult | null, done: null as unknown as Promise<void> };
      w.done = tools.handlers.pr_wait!(ctx(over), { pr: NAME, ...args }).then((r) => { w.result = r; });
      return w;
    },
    status: (args: Record<string, unknown> = {}) => tools.handlers.pr_status!(ctx(), args),
  };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let r: ReturnType<typeof rig>;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); r = rig(); });
afterEach(() => { r.watcher.close(); vi.useRealTimers(); });

describe("pr_wait until the checks are done", () => {
  it("answers at the first failure, naming the jobs still running, and the next wait goes on to the end", async () => {
    r.answer(reading({ checks: [check("lint"), running, failed] }));
    const w = r.wait();
    await tick(0);
    expect(w.result!.isError).toBe(false);
    expect(text(w.result!)).toBe([
      "e2e failed, and 1 job is still running: test. Read the failure now, but before you push a fix, call pr_wait again and read how the others end, "
        + "so every fix goes up in one push. It returns early again only for a failure it has not told you of.",
      `${NAME} "Stream the tokenizer", head aaa1111: 3 checks: 1 passed, 1 failed, 1 running. Review: none required. Merge: can merge`,
      "- failed: e2e (CI) https://github.com/acme/widgets/actions/runs/1/job/2",
    ].join("\n"));
    // THE MUTANT: the failure not remembered. This wait would then return at once for the same one.
    const again = r.wait();
    await tick(60_000);
    expect(again.result).toBeNull();
    r.answer(reading({ checks: [check("lint"), check("test"), failed, check("docs", { state: "skipped" })] }));
    await tick(30_000);
    expect(text(again.result!)).toBe([
      "Every check is done, and not all passed.",
      `${NAME} "Stream the tokenizer", head aaa1111: 4 checks: 2 passed, 1 failed, 1 skipped. Review: none required. Merge: can merge`,
      "- failed: e2e (CI) https://github.com/acme/widgets/actions/runs/1/job/2",
    ].join("\n"));
    expect(r.watcher.holders(ref)).toEqual([]);
    const reads = r.reads();
    await tick(3_600_000);
    expect(r.reads()).toBe(reads);
  });

  it("returns early again for a failure it has not told of", async () => {
    r.answer(reading({ checks: [running, check("build", { state: "pending", phase: "running", completedAt: null }), failed] }));
    await r.wait().done;
    const again = r.wait();
    await tick(0);
    expect(again.result).toBeNull();
    r.answer(reading({ checks: [running, check("build", { state: "failure" }), failed] }));
    await tick(30_000);
    expect(text(again.result!)).toMatch(/^build, e2e failed, and 1 job is still running: test\./);
  });

  it("with checks a branch rule requires, a failure of another does not end it", async () => {
    // THE MUTANT: any failure ends it, which changes what a repository with required checks has asked for.
    r.require(["test"]);
    r.answer(reading({ checks: [running, failed] }));
    const w = r.wait();
    await tick(60_000);
    expect(w.result).toBeNull();
  });

  it("answers as soon as a required check fails, with others still running", async () => {
    r.require(["e2e"]);
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(0);
    r.answer(reading({ checks: [running, failed] }));
    await tick(30_000);
    expect(text(w.result!)).toContain("A required check failed.");
    expect(text(w.result!)).toContain("1 failed, 1 running");
    expect(text(w.result!)).toContain("- failed: e2e (CI), required https://");
  });

  it("does not take the gap between two stages of a run for its end", async () => {
    // GitHub lists a job that needs another only once that one is over.
    r.answer(reading({ checks: [check("changes", { completedAt: START - 2_000 })] }));
    const w = r.wait();
    await tick(0);
    expect(w.result).toBeNull();
    r.answer(reading({ checks: [check("changes", { completedAt: START - 2_000 }), running] }));
    await tick(30_000);
    expect(w.result).toBeNull();
    r.answer(reading({ checks: [check("changes"), check("test")] }));
    await tick(30_000);
    expect(text(w.result!)).toContain("Every check is done, and none failed.");
  });

  it("follows a head that moves, and says so", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(0);
    r.answer(reading({ headSha: "bbb2222333", checks: [running] }));
    await tick(30_000);
    expect(w.result).toBeNull();
    r.answer(reading({ headSha: "bbb2222333" }));
    await tick(30_000);
    expect(text(w.result!)).toContain("The head moved from aaa1111 to bbb2222 while you waited");
    expect(text(w.result!)).toContain("head bbb2222: 1 check: 1 passed");
  });

  it("reads the request again when it was last read moments before a push", async () => {
    // THE MUTANT: a wait that starts from any fresh-enough reading answers for the commit before the push.
    await r.watcher.watch(ref, "tab:item1");
    await tick(6_000);
    r.answer(reading({ headSha: "bbb2222333", checks: [running] }));
    const w = r.wait();
    await tick(0);
    expect(w.result).toBeNull();
  });

  it("does not wait for ever on a request with no checks, and says why there may be none", async () => {
    r.answer(reading({ checks: [] }));
    const w = r.wait();
    await tick(59_000);
    expect(w.result).toBeNull();
    await tick(31_000);
    expect(text(w.result!)).toContain("No checks have started at this head, so there is nothing to wait for.");
    r.answer(reading({ checks: [], draft: true }));
    const draft = r.wait();
    await tick(90_000);
    expect(text(draft.result!)).toContain("It is a draft");
    r.answer(reading({ checks: [], mergeable: "conflicting" }));
    const conflicts = r.wait();
    await tick(90_000);
    expect(text(conflicts.result!)).toContain("It conflicts with main, and GitHub does not run a request's checks");
  });

  it("gives a new head its own time to list its checks", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(120_000);
    r.answer(reading({ headSha: "bbb2222333", checks: [] }));
    await tick(60_000);
    expect(w.result).toBeNull();
    await tick(60_000);
    expect(text(w.result!)).toContain("No checks have started at this head");
  });

  it("answers at its timeout with where things stand, and not as an error", async () => {
    r.answer(reading({ checks: [running, check("lint")] }));
    const w = r.wait({ timeoutMs: 120_000 });
    await tick(120_000);
    expect(w.result!.isError).toBe(false);
    expect(text(w.result!)).toContain("Waited 2 minutes and its checks are not all done.");
    expect(text(w.result!)).toContain("2 checks: 1 passed, 1 running");
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("waits half an hour unless told otherwise", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(1_799_000);
    expect(w.result).toBeNull();
    await tick(1_000);
    expect(text(w.result!)).toContain("Waited 30 minutes");
  });

  it("reports how many checks are done as they finish", async () => {
    r.answer(reading({ checks: [running, check("lint")] }));
    const progress = vi.fn();
    r.wait({}, { progress });
    await tick(0);
    expect(progress).toHaveBeenLastCalledWith(`${NAME} at aaa1111: 2 checks: 1 passed, 1 running`, 1, 2);
  });
});

describe("pr_wait and the runs started by hand", () => {
  it("waits for a run started by hand at the head after the request's checks are done", async () => {
    // THE MUTANT: the wait not asking for runs, or not holding for one still going. It would answer at once.
    r.dispatch(HEAD, [byHand(7, { phase: "running", conclusion: null })]);
    const w = r.wait();
    await tick(60_000);
    expect(w.result).toBeNull();
    expect(r.gh.dispatchedRuns).toHaveBeenCalledWith(ref, HEAD);
    r.dispatch(HEAD, [byHand(7)]);
    await tick(30_000);
    expect(text(w.result!)).toBe([
      "Every check is done, and none failed.",
      `${NAME} "Stream the tokenizer", head aaa1111: 1 check: 1 passed. Review: none required. Merge: can merge`,
      "1 run started by hand: 1 passed.",
    ].join("\n"));
  });

  it("answers at a run started by hand that fails, naming it and what is still running", async () => {
    r.answer(reading({ checks: [check("lint"), running] }));
    r.dispatch(HEAD, [byHand(7, { conclusion: "failure" }), byHand(8, { phase: "queued", conclusion: null })]);
    const w = r.wait();
    await tick(0);
    expect(text(w.result!).split("\n")).toEqual([
      expect.stringMatching(/^Live check \(started by hand\) failed, and 2 jobs are still running: test, Live check \(started by hand\)\. Read the failure now/),
      `${NAME} "Stream the tokenizer", head aaa1111: 2 checks: 1 passed, 1 running. Review: none required. Merge: can merge`,
      "2 runs started by hand: 1 failed, 1 queued.",
      "- failed: Live check, started by hand https://github.com/acme/widgets/actions/runs/7",
    ]);
  });

  it("returns early again when a second run of the same workflow fails", async () => {
    // THE MUTANT: failures remembered by name. The second Live check would then not end the wait.
    const going = byHand(9, { phase: "running", conclusion: null });
    r.dispatch(HEAD, [byHand(7, { conclusion: "failure" }), byHand(8, { phase: "running", conclusion: null }), going]);
    await r.wait().done;
    const again = r.wait();
    await tick(0);
    expect(again.result).toBeNull();
    r.dispatch(HEAD, [byHand(7, { conclusion: "failure" }), byHand(8, { conclusion: "failure" }), going]);
    await tick(30_000);
    expect(text(again.result!)).toContain("1 job is still running: Live check (started by hand).");
  });

  it("does not count a run started by hand at an earlier head", async () => {
    r.answer(reading({ headSha: "bbb2222333" }));
    r.dispatch(HEAD, [byHand(7, { phase: "running", conclusion: null }), byHand(8, { conclusion: "failure" })]);
    const w = r.wait();
    await tick(0);
    expect(text(w.result!)).toBe(`Every check is done, and none failed.\n${NAME} "Stream the tokenizer", head bbb2222: 1 check: 1 passed. Review: none required. Merge: can merge`);
  });

  it("counts a cancelled run, such as one a newer run replaced, as neither a failure nor still going", async () => {
    r.dispatch(HEAD, [byHand(7, { conclusion: "cancelled" }), byHand(8, { phase: "running", conclusion: null })]);
    const w = r.wait();
    await tick(30_000);
    expect(w.result).toBeNull();
    r.dispatch(HEAD, [byHand(7, { conclusion: "cancelled" }), byHand(8)]);
    await tick(30_000);
    expect(text(w.result!)).toContain("Every check is done, and none failed.");
    expect(text(w.result!)).toContain("2 runs started by hand: 1 passed, 1 cancelled.");
  });

  it("is not held by runs it cannot read, and says so", async () => {
    r.gh.dispatchedRuns.mockRejectedValue(new RpcError("GH_FAILED", "Server Error"));
    const w = r.wait();
    await tick(0);
    expect(text(w.result!)).toContain("Every check is done, and none failed.");
    expect(text(w.result!)).toContain("The runs started by hand at this head could not be read: Server Error.");
  });

  it("does not read them for a wait on the merge or on any change", async () => {
    const merged = r.wait({ until: "merged" });
    const change = r.wait({ until: "change" });
    await tick(60_000);
    expect(r.gh.dispatchedRuns).not.toHaveBeenCalled();
    r.answer(reading({ state: "merged" }));
    await tick(60_000);
    await Promise.all([merged.done, change.done]);
  });
});

describe("pr_wait until it merges, or anything changes", () => {
  it("answers at the merge", async () => {
    const w = r.wait({ until: "merged" });
    await tick(60_000);
    expect(w.result).toBeNull();
    r.answer(reading({ state: "merged" }));
    await tick(60_000);
    expect(text(w.result!)).toContain("It has merged.");
  });

  it("answers at once when it cannot merge until somebody acts", async () => {
    for (const [over, says] of [[{ draft: true }, "It is a draft"], [{ mergeable: "conflicting" }, "It conflicts with main"], [{ state: "closed" }, "It was closed without merging"]] as const) {
      r.answer(reading(over));
      const w = r.wait({ until: "merged" });
      await tick(0);
      expect(text(w.result!)).toContain(says);
      await tick(10_000);
    }
  });

  it.each<[string, Partial<PrLive>, string]>([
    ["a failure", { checks: [failed, running] }, "failed: e2e"],
    ["the checks finishing", { checks: [check("test")] }, "its checks finished"],
    ["a review", { checks: [running], decision: "approved" }, "review: approved"],
    ["conflicts", { checks: [running], mergeable: "conflicting" }, "it now conflicts with main"],
    ["a push", { checks: [running], headSha: "ccc3333444" }, "new commits were pushed"],
    ["a merge", { checks: [running], state: "merged" }, "it merged"],
    ["leaving draft", { checks: [running], draft: true }, "it is a draft again"],
  ])("change: answers at %s", async (_what, over, says) => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait({ until: "change" });
    await tick(30_000);
    expect(w.result).toBeNull();
    r.answer(reading(over));
    await tick(30_000);
    expect(text(w.result!)).toContain(says);
  });

  it("change: GitHub working out again whether it can merge is not one", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait({ until: "change" });
    await tick(0);
    r.answer(reading({ checks: [running], mergeable: "unknown" }));
    await tick(30_000);
    r.answer(reading({ checks: [running] }));
    await tick(30_000);
    expect(w.result).toBeNull();
  });
});

describe("a wait that ends early", () => {
  it("returns when a message for the session arrives, and only once for one that was already queued", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(0);
    r.queue.push({ prompt: {}, msg: { byPerson: true } });
    for (const fn of r.listeners) fn({ queued: true });
    await tick(0);
    expect(text(w.result!)).toContain("A new message for you arrived while you waited");
    expect(text(w.result!)).toContain("held until this turn ends");
    expect(text(w.result!)).toContain("1 check: 1 running");
    const again = r.wait();
    await tick(0);
    expect(again.result).toBeNull();
    r.queue.push({ prompt: {}, msg: { byPerson: true } });
    const queued = r.wait();
    await tick(0);
    expect(text(queued.result!)).toContain("A new message for you arrived");
  });

  it("lets go when the call is cancelled or the session's turn is stopped", async () => {
    r.answer(reading({ checks: [running] }));
    const gone = new AbortController();
    const a = r.wait({}, { signal: gone.signal });
    const b = r.wait();
    await tick(0);
    // Each wait holds for itself, so the end of one does not end the other's.
    expect(r.watcher.holders(ref)).toHaveLength(2);
    expect(r.watcher.holders(ref).every((h) => h.startsWith("agent:me"))).toBe(true);
    gone.abort();
    await tick(0);
    expect(text(a.result!)).toContain("cancelled");
    expect(r.watcher.holders(ref)).toHaveLength(1);
    r.tools.release("someone-else");
    await tick(0);
    expect(b.result).toBeNull();
    r.tools.release("me");
    await tick(0);
    expect(text(b.result!)).toContain("cancelled");
    expect(r.watcher.holders(ref)).toEqual([]);
    expect(r.listeners.size).toBe(0);
  });
});

describe("when GitHub cannot be read", () => {
  it.each([
    ["GH_MISSING", "is not installed here"], ["GH_SIGNED_OUT", "not signed in to GitHub"], ["PR_NOT_FOUND", "cannot see it"],
  ])("%s ends the wait with a plain sentence", async (code, says) => {
    r.answer(new RpcError(code, "x"));
    const w = r.wait();
    await tick(0);
    expect(w.result!.isError).toBe(true);
    expect(text(w.result!)).toContain(says);
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("signed out half-way, it ends with the last reading", async () => {
    r.answer(reading({ checks: [running] }));
    const w = r.wait();
    await tick(0);
    r.answer(new RpcError("GH_SIGNED_OUT", "x"));
    await tick(30_000);
    expect(text(w.result!)).toContain("not signed in");
    expect(text(w.result!)).toContain("1 check: 1 running");
  });

  it("waits out a spent limit that refills in time, and says so at once when it does not", async () => {
    r.answer(new RpcError("GH_RATE_LIMITED", "spent"));
    r.resetAt(START + 600_000);
    const progress = vi.fn();
    const long = r.wait({}, { progress });
    const short = r.wait({ timeoutMs: 300_000 });
    await tick(1);
    expect(short.result!.isError).toBe(true);
    expect(text(short.result!)).toContain("hourly GitHub limit is spent. Realm reads again when it refills, at ");
    expect(long.result).toBeNull();
    expect(progress).toHaveBeenLastCalledWith(expect.stringContaining("Still waiting."));
    const reads = r.reads();
    await tick(599_000);
    expect(r.reads()).toBe(reads);
    r.answer(reading());
    await tick(1_000);
    expect(text(long.result!)).toContain("Every check is done");
  });

  it("keeps waiting through a dropped network", async () => {
    r.answer(new RpcError("GH_FAILED", "error connecting to api.github.com"));
    const w = r.wait();
    await tick(0);
    expect(w.result).toBeNull();
    r.answer(reading());
    await tick(300_000);
    expect(text(w.result!)).toContain("Every check is done");
  });
});

describe("naming a request", () => {
  it("takes a number in the session's repository, owner/repo#number and a URL", async () => {
    for (const pr of ["42", "#42", 42, NAME, "https://github.com/acme/widgets/pull/42/files"]) {
      const w = r.wait({ pr });
      await tick(0);
      expect(text(w.result!), String(pr)).toContain(`${NAME} "Stream the tokenizer"`);
    }
    const bad = r.wait({ pr: "the tokenizer one" });
    await tick(0);
    expect(bad.result!.isError).toBe(true);
    expect(text(bad.result!)).toContain("does not name a pull request");
  });
});

describe("pr_status", () => {
  it("gives a line for each request named, and says which could not be read", async () => {
    const other = { owner: "acme", repo: "widgets", number: 7 };
    r.answerFor(other, reading({ title: "Tidy\nup", decision: "changes_requested", mergeable: "conflicting", checks: [] }));
    r.answerFor({ ...ref, number: 9 }, new RpcError("PR_NOT_FOUND", "x"));
    const out = await r.status({ prs: ["42", "7", "7", "9"] });
    expect(out.isError).toBe(false);
    expect(text(out).split("\n")).toEqual([
      `- ${NAME} "Stream the tokenizer", head aaa1111: 1 check: 1 passed. Review: none required. Merge: can merge`,
      '- acme/widgets#7 "Tidy up", head aaa1111: no checks. Review: changes requested. Merge: conflicts with main',
      "- acme/widgets#9: GitHub has no pull request there, or the account `gh` is signed in as cannot see it.",
    ]);
    expect(r.watcher.holders(ref)).toEqual([]);
  });

  it("answers from the watcher's reading while it is fresh, and from the last one when the limit is spent", async () => {
    await r.status({ prs: ["42"] });
    await tick(20_000);
    await r.status({ prs: ["42"] });
    expect(r.reads()).toBe(1);
    await tick(20_000);
    r.answer(new RpcError("GH_RATE_LIMITED", "spent"));
    r.resetAt(START + 3_600_000);
    const out = text(await r.status({ prs: ["42"] }));
    expect(out).toContain("1 check: 1 passed");
    expect(out).toContain("(as of 40 seconds ago: This account's hourly GitHub limit is spent.");
  });

  it("without names, reads the open requests the session and everything under it opened", async () => {
    const url = (n: number) => `https://github.com/acme/widgets/pull/${n}`;
    r.sessions.get("me")!.prs = [url(1)];
    r.sessions.set("child", { id: "child", parent: "me", activityAt: START, prs: [url(2), url(3)] });
    r.sessions.set("grandchild", { id: "grandchild", parent: "child", activityAt: START, prs: [url(4)] });
    r.sessions.set("old", { id: "old", parent: "me", activityAt: START - 31 * 86_400_000, prs: [url(5)] });
    r.sessions.set("stranger", { id: "stranger", parent: null, activityAt: START, prs: [url(6)] });
    // Opened beside this session for the person: its requests are not this session's.
    r.sessions.set("beside", { id: "beside", parent: "me", activityAt: START, prs: [url(7)], kind: "session_open" });
    for (const n of [1, 2, 4, 5, 6, 7]) r.open.add(n); // 3 has merged
    const out = text(await r.status());
    expect([...out.matchAll(/widgets#(\d+)/g)].map((m) => m[1])).toEqual(["1", "2", "4"]);
    expect(r.gh.openNumbers).toHaveBeenCalledTimes(1);
    expect(r.reads()).toBe(3);
  });

  it("says so when it opened none", async () => {
    expect(text(await r.status())).toContain("No open pull requests that this session");
    expect(r.gh.openNumbers).not.toHaveBeenCalled();
  });
});

describe("the repository a bare number is in", () => {
  it("is the one gh would use: its default, then upstream, then origin", async () => {
    vi.useRealTimers();
    const dir = tempDir("realm-pr-repo-");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir });
    git("init", "-q");
    expect(await repoOf(gitCapture, dir)).toBeNull();
    git("remote", "add", "origin", "git@github.com:me/widgets.git");
    expect(await repoOf(gitCapture, dir)).toEqual({ owner: "me", repo: "widgets" });
    git("remote", "add", "upstream", "https://github.com/acme/widgets.git");
    expect(await repoOf(gitCapture, dir)).toEqual({ owner: "acme", repo: "widgets" });
    git("config", "remote.origin.gh-resolved", "base");
    expect(await repoOf(gitCapture, dir)).toEqual({ owner: "me", repo: "widgets" });
    expect(await repoOf(gitCapture, "/nowhere/at/all")).toBeNull();
  });
});
