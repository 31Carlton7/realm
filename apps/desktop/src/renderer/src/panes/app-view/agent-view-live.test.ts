import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_VIEW_LIVE_MESSAGE, liveText, type AgentViewLiveName, type AgentViewLiveValue, type DelegatedChild } from "@realm/contracts";
import type { AppState } from "../../state/store";
import { STATE_LABEL, subagentState } from "../agents-tab/subagent-state";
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
    const { reads, posts } = feed({ spend: { tokens: 1, costUsd: null, estimated: false } });
    vi.advanceTimersByTime(60_000);
    expect(reads).toEqual([]);
    expect(posts).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells the value now, then each change at most once a second, the last one always, and nothing when unchanged", () => {
    vi.useFakeTimers();
    const { f, posts, values, reads } = feed({ spend: { tokens: 1, costUsd: null, estimated: false } });
    f.ask(ask("spend"));
    expect(posts).toEqual([["spend", { tokens: 1, costUsd: null, estimated: false }]]);
    // Many changes inside one second: only the last one arrives, on the next tick.
    for (let i = 2; i <= 50; i++) values.spend = { tokens: i, costUsd: null, estimated: false };
    vi.advanceTimersByTime(999);
    expect(posts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(posts.at(-1)).toEqual(["spend", { tokens: 50, costUsd: null, estimated: false }]);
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

  it("asks again after a stop get the present value at once", () => {
    const { f, posts } = feed({ spend: { tokens: 3, costUsd: 0.5, estimated: false } });
    f.ask(ask("spend"));
    f.ask(ask("spend", false));
    f.ask(ask("spend"));
    expect(posts).toHaveLength(2);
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
    expect(value.map((a) => a.title)).toEqual(["Write the parser", "Check Linux", "Ask first", "Gone"]);
    expect(value.map((a) => a.state)).toEqual(["done", "running", "needs you", "failed"]);
    // The same words as the tab, word for word where they share one.
    expect(kids.map((k) => STATE_LABEL[subagentState(k, s.sessionStatus[k.session.id], undefined)])).toEqual(["Done", "Working", "Needs you", "Failed"]);
    expect(value[0]).toEqual({ title: "Write the parser", state: "done", startedAt: 10, endedAt: 20 });
    expect(value[1]!.endedAt).toBeNull();
    expect(JSON.stringify(value)).not.toMatch(/"(a|b|c|d|x)"|Not mine/);
    expect(liveAgents(s, "nobody")).toBeUndefined();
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
    expect(liveSpend(s, "lead")).toEqual({ tokens: 1500, costUsd: null, estimated: false });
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
});

describe("liveText", () => {
  it("takes out hidden characters and cuts to 200", () => {
    expect(liveText("a\u202Eb\u200Bc\u0007")).toBe("abc");
    expect(liveText("x".repeat(500))).toHaveLength(200);
  });
});
