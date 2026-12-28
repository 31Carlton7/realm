import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_LIVE_MESSAGE, liveText, type AgentViewLiveName, type AgentViewLiveValue, type DelegatedChild } from "@realm/contracts";
import type { AppState } from "../../state/store";
import { STATE_LABEL, agentsTabEntries, childTitle, subagentState } from "../agents-tab/subagent-state";
import { harnessAgents } from "../session/DelegatedRuns";
import { sessionSpend } from "../session/session-spend";
import { emptyTranscript, type Block } from "../session/transcript-model";
import { agentViewReceiver } from "./agent-bridge";
import { agentViewLiveFeed, liveAgents, liveSpend, liveTests, liveValue } from "./agent-view-live";

afterEach(() => { vi.useRealTimers(); });

const ask = (name: string, on = true) => ({ type: AGENT_VIEW_LIVE_MESSAGE, name, on });

function feed(values: Partial<Record<AgentViewLiveName, AgentViewLiveValue>>) {
  const reads: AgentViewLiveName[] = [];
  const posts: [AgentViewLiveName, AgentViewLiveValue][] = [];
  const f = agentViewLiveFeed({ read: (n) => { reads.push(n); return values[n]; }, post: (n, v) => posts.push([n, v]) });
  return { f, reads, posts, values };
}

describe("agentViewLiveFeed", () => {
  it("does no work at all while nothing is asked", () => {
    vi.useFakeTimers();
    const { reads, posts } = feed({ spend: { context: 1, output: 1, turns: 1, costUsd: null } });
    vi.advanceTimersByTime(60_000);
    expect(reads).toEqual([]);
    expect(posts).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells the value now, then each change at most once a second, the last one always, and nothing when unchanged", () => {
    vi.useFakeTimers();
    const { f, posts, values, reads } = feed({ spend: { context: 1, output: 1, turns: 1, costUsd: null } });
    f.ask(ask("spend"));
    expect(posts).toEqual([["spend", { context: 1, output: 1, turns: 1, costUsd: null }]]);
    // Many changes inside one second: only the last one arrives, on the next tick.
    for (let i = 2; i <= 50; i++) values.spend = { context: i, output: 1, turns: 1, costUsd: null };
    vi.advanceTimersByTime(999);
    expect(posts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(posts.at(-1)).toEqual(["spend", { context: 50, output: 1, turns: 1, costUsd: null }]);
    vi.advanceTimersByTime(10_000);
    expect(posts).toHaveLength(2);
    // One read a second, whatever happened in between.
    expect(reads.length).toBe(12);
  });

  it("stops: no read, no post and no timer once the view stops asking", () => {
    vi.useFakeTimers();
    const { f, posts, reads, values } = feed({ tests: { state: "none", passed: null, failed: null, skipped: null, command: null, startedAt: null, endedAt: null, failing: [] } });
    f.ask(ask("tests"));
    f.ask(ask("tests", false));
    values.tests = { ...values.tests!, state: "running" } as AgentViewLiveValue;
    vi.advanceTimersByTime(5_000);
    expect(posts).toHaveLength(1);
    expect(reads).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks again after a stop get the present value, within the second", () => {
    vi.useFakeTimers();
    const { f, posts } = feed({ spend: { context: 3, output: 1, turns: 1, costUsd: 0.5 } });
    f.ask(ask("spend"));
    f.ask(ask("spend", false));
    vi.advanceTimersByTime(1_000);
    f.ask(ask("spend"));
    expect(posts).toHaveLength(2);
    f.close();
  });

  it("holds 10,000 on and off pairs to one read and one post a second, and still sends the last value", () => {
    vi.useFakeTimers();
    const { f, posts, reads, values } = feed({ spend: { context: 0, output: 1, turns: 1, costUsd: null } });
    for (let i = 1; i <= 10_000; i++) {
      values.spend = { context: i, output: 1, turns: 1, costUsd: null };
      f.ask(ask("spend"));
      f.ask(ask("spend", false));
    }
    f.ask(ask("spend"));
    expect(reads).toHaveLength(1);
    expect(posts).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(reads).toHaveLength(2);
    expect(posts.at(-1)).toEqual(["spend", { context: 10_000, output: 1, turns: 1, costUsd: null }]);
    f.close();
  });

  it("does nothing for 10,000 asks, unknown names, extra fields or a malformed message", () => {
    vi.useFakeTimers();
    const { f, posts, reads } = feed({ agents: [] });
    for (let i = 0; i < 10_000; i++) f.ask(ask("agents"));
    expect(reads).toHaveLength(1);
    for (const m of [ask("secrets"), ask("sessions"), { ...ask("spend"), sessionId: "other" }, { type: AGENT_VIEW_LIVE_MESSAGE, name: "spend" }, null, "spend", { ...ask("spend"), on: "yes" }]) f.ask(m);
    expect(reads).toHaveLength(1);
    expect(posts).toEqual([["agents", []]]);
    expect(vi.getTimerCount()).toBe(1);
    f.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends nothing for a value this window does not hold", () => {
    const { f, posts } = feed({});
    f.ask(ask("spend"));
    expect(posts).toEqual([]);
    f.close();
  });
});

describe("the bridge", () => {
  it("hears an ask from the frame's own window only, not a child frame or another window", () => {
    const own = {} as Window;
    const heard: unknown[] = [];
    const receive = agentViewReceiver({ target: () => own, onHeight: () => {}, onLive: (m) => heard.push(m) });
    receive({ source: {}, data: ask("spend") });
    receive({ source: null, data: ask("spend") });
    expect(heard).toEqual([]);
    receive({ source: own, data: ask("spend") });
    expect(heard).toEqual([ask("spend")]);
  });
});

const child = (id: string, title: string, status: string, outcome: DelegatedChild["outcome"], startedAt = 10, settledAt: number | null = null) => ({
  session: { id, title, status, updatedAt: 0 }, goal: null, outcome, report: null, startedAt, settledAt,
}) as unknown as DelegatedChild;

function state(over: Partial<AppState>): AppState {
  return { subagents: {}, delegatedRuns: {}, sessionStatus: {}, transcripts: {}, ...over } as AppState;
}

describe("live values, against Realm's own surfaces", () => {
  it("agents: the Agents tab's state for each sub-agent of this session only, in six words", () => {
    const kids = [child("a", "Write the parser", "idle", "done", 10, 20), child("b", "Check Linux", "running", null), child("c", "Ask first", "waiting_permission", null), child("d", "Gone", "idle", "gone", 1, 5)];
    const s = state({ subagents: { lead: kids, other: [child("x", "Not mine", "running", null)] }, sessionStatus: { b: "running", c: "waiting_permission" } as AppState["sessionStatus"] });
    const value = liveAgents(s, "lead")!;
    // The tab's order: what needs you, what works, then what ended.
    expect(value.map((a) => a.title)).toEqual(["Ask first", "Check Linux", "Gone", "Write the parser"]);
    expect(value.map((a) => a.state)).toEqual(["needs you", "running", "failed", "done"]);
    // The same words as the tab, word for word where they share one.
    expect(kids.map((k) => STATE_LABEL[subagentState(k, s.sessionStatus[k.session.id], undefined)])).toEqual(["Done", "Working", "Needs you", "Failed"]);
    expect(value[3]).toEqual({ title: "Write the parser", state: "done", startedAt: 10, endedAt: 20 });
    expect(value[1]!.endedAt).toBeNull();
    expect(JSON.stringify(value)).not.toMatch(/"(a|b|c|d|x)"|Not mine/);
    expect(liveAgents(s, "nobody")).toBeUndefined();
  });

  it("agents: the same list as the Agents tab, the lead's own harness sub-agents included, in its order", () => {
    const t = emptyTranscript();
    const launch = (id: string, description: string, ts: number, result: { content: string; isError: boolean } | null): Block =>
      ({ kind: "tool", toolUseId: id, name: "Agent", input: { description, prompt: description }, result, ts, endedAt: result ? ts + 5 : undefined }) as Block;
    t.blocks = [launch("h1", "Read the logs", 3, null), launch("h2", "Sum the costs", 4, { content: "done", isError: false })];
    const kids = [child("a", "Write the parser", "idle", "done", 10, 20), child("b", "Check Linux", "running", null)];
    const s = state({ subagents: { lead: kids }, sessionStatus: { lead: "running", b: "running" } as AppState["sessionStatus"], transcripts: { lead: { lastSeq: 1, t } } });
    const own = harnessAgents(t.blocks, true);
    const { ordered, stateOf } = agentsTabEntries(kids, own, (c) => subagentState(c, s.sessionStatus[c.session.id], undefined));
    const tab = ordered.map((e) => ({ title: e.harness ? e.harness.label : childTitle(e.child!), state: STATE_LABEL[stateOf(e)] }));
    const value = liveAgents(s, "lead")!;
    expect(value.map((a) => a.title)).toEqual(tab.map((e) => e.title));
    expect(value.map((a) => a.title)).toEqual(["Read the logs", "Check Linux", "Sum the costs", "Write the parser"]);
    expect(value.map((a) => a.state)).toEqual(["running", "running", "done", "done"]);
    // Harness sub-agents alone, before the delegated list is read, are still listed.
    expect(liveAgents(state({ transcripts: { lead: { lastSeq: 1, t } } }), "lead")).toHaveLength(2);
  });

  it("agents: past 50, the live ones and the newest stay", () => {
    const kids = [child("live", "Still going", "running", null, 0), ...Array.from({ length: 70 }, (_, i) => child(`k${i}`, `Old ${i}`, "idle", "done", 100 + i, 200 + i))];
    const value = liveAgents(state({ subagents: { lead: kids }, sessionStatus: { live: "running" } as AppState["sessionStatus"] }), "lead")!;
    expect(value).toHaveLength(50);
    expect(value[0]!.title).toBe("Still going");
    expect(value.map((a) => a.title)).toContain("Old 69");
    expect(value.map((a) => a.title)).not.toContain("Old 0");
  });

  it("agents: at most 50, titles cut and cleaned", () => {
    const kids = Array.from({ length: 70 }, (_, i) => child(`k${i}`, `${"t".repeat(300)}\u200B${i}`, "idle", "done"));
    const value = liveAgents(state({ subagents: { lead: kids } }), "lead")!;
    expect(value).toHaveLength(50);
    expect(value.every((a) => a.title.length <= 200 && !a.title.includes("\u200B"))).toBe(true);
  });

  it("spend: the numbers the session's own meter shows, null cost when unknown, never 0", () => {
    const t = emptyTranscript();
    t.usage = { costUsd: 0, inputTokens: 1200, outputTokens: 300, numTurns: 2 };
    const s = state({ transcripts: { lead: { lastSeq: 1, t } } });
    expect(liveSpend(s, "lead")).toEqual({ context: 0, output: 300, turns: 2, costUsd: null });
    t.usage = { ...t.usage, contextTokens: 9000 };
    // By the panel's own names and numbers: Context, Output, Turns, Cost.
    expect(liveSpend(s, "lead")).toEqual({ context: 9000, output: 300, turns: 2, costUsd: null });
    t.usage = { ...t.usage, costUsd: 0.42 };
    expect(liveSpend(s, "lead")).toEqual({ ...sessionSpend(t.usage), costUsd: 0.42 });
    expect(liveSpend(s, "other")).toBeUndefined();
  });

  it("tests: read from this session's command items", () => {
    const t = emptyTranscript();
    const tool = (id: string, command: string, result: { content: string; isError: boolean } | null, ts: number): Block =>
      ({ kind: "tool", toolUseId: id, name: "Bash", input: { command }, result, ts, endedAt: result ? ts + 5 : undefined }) as Block;
    t.blocks = [tool("1", "grep vitest package.json", { content: "vitest", isError: false }, 1), tool("2", "pnpm vitest run", null, 2)];
    const s = state({ transcripts: { lead: { lastSeq: 1, t } } });
    expect(liveTests(s, "lead")).toMatchObject({ state: "running", command: "vitest", startedAt: 2, endedAt: null });
    t.blocks = [t.blocks[0]!, tool("2", "pnpm vitest run", { content: "      Tests  1 failed | 2 passed (3)\n FAIL  a.test.ts > adds", isError: true }, 2)];
    expect(liveValue(s, "lead", "tests")).toEqual({ state: "failed", passed: 2, failed: 1, skipped: 0, command: "vitest", startedAt: 2, endedAt: 7, failing: ["a.test.ts > adds"] });
    expect(liveTests(state({ transcripts: { lead: { lastSeq: 1, t: emptyTranscript() } } }), "lead")).toMatchObject({ state: "none" });
  });

  it("tests: a Codex command, as a string or an array, is its shell's script", () => {
    const t = emptyTranscript();
    const exec = (command: unknown, content: string): Block =>
      ({ kind: "tool", toolUseId: "c", name: "exec_command", input: { command }, result: { content, isError: false }, ts: 1, endedAt: 2 }) as Block;
    t.blocks = [exec("/bin/zsh -lc 'pnpm vitest run'", "ok")];
    const s = state({ transcripts: { lead: { lastSeq: 1, t } } });
    expect(liveTests(s, "lead")).toMatchObject({ state: "passed", command: "vitest" });
    t.blocks = [exec(["bash", "-lc", "pnpm vitest run"], "out\n[exit 1]")];
    expect(liveTests(s, "lead")).toMatchObject({ state: "failed", command: "vitest" });
    t.blocks = [exec(["git", "commit", "-m", "x; pnpm test"], "")];
    expect(liveTests(s, "lead")).toMatchObject({ state: "none" });
  });

  it("tests: a background run is unknown, never passed", () => {
    const t = emptyTranscript();
    t.blocks = [({ kind: "tool", toolUseId: "b", name: "Bash", input: { command: "pnpm vitest run", run_in_background: true },
      result: { content: "Command running in background with ID: b123.", isError: false }, ts: 1, endedAt: 2 }) as Block];
    expect(liveTests(state({ transcripts: { lead: { lastSeq: 1, t } } }), "lead")).toMatchObject({ state: "unknown" });
  });

  it("tests: an old run's item is read once, not again on every streamed change", () => {
    const t = emptyTranscript();
    const output = " Tests  1 passed (1)\n";
    let reads = 0;
    const result = { isError: false, get content() { reads++; return output; } };
    const run = ({ kind: "tool", toolUseId: "r", name: "Bash", input: { command: "pnpm vitest run" }, result, ts: 1, endedAt: 2 }) as unknown as Block;
    const s = state({ transcripts: { lead: { lastSeq: 1, t } } });
    for (let i = 0; i < 20; i++) {
      t.blocks = [run, ({ kind: "text", text: "x".repeat(i) }) as unknown as Block];
      expect(liveTests(s, "lead")).toMatchObject({ state: "passed" });
    }
    expect(reads).toBe(1);
  });
});

describe("liveText", () => {
  it("takes out hidden characters and cuts to 200", () => {
    expect(liveText("a\u202Eb\u200Bc\u0007")).toBe("abc");
    expect(liveText("x".repeat(500))).toHaveLength(200);
  });
});
