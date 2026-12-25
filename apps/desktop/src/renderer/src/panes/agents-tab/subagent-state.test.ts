import { describe, expect, it } from "vitest";
import { sessionEvent, type DelegatedChild } from "@realm/contracts";
import { session } from "../../state/store.test-fakes";
import { childTitle, isTicking, modelLabel, orchestratorOrder, reportSummary, rollup, spentMs, subagentElapsed, subagentState, taskTitle } from "./subagent-state";

function child(over: Partial<DelegatedChild> = {}, status: "idle" | "running" | "waiting_permission" | "error" | "ended" = "idle"): DelegatedChild {
  return {
    session: session("se2", "s1", { agentKind: "codex", model: "gpt-6-luna", status, dispatchedBy: { sessionId: "se1", kind: "agent_run" } }),
    goal: "Write the tests\n\nThe toggle lives in Settings ▸ App.", startedAt: 1_000, settledAt: null, outcome: null, report: null, activity: null,
    ...over,
  };
}

describe("subagentState", () => {
  it("a live status wins over the recorded outcome — a finished child sent another message is working again", () => {
    expect(subagentState(child({ outcome: "done" }), "running", undefined)).toBe("working");
    expect(subagentState(child(), "waiting_permission", {})).toBe("waiting");
  });

  it("once it is not busy, the outcome says how the run ended — which the status cannot", () => {
    // Mutant: read state off the status alone. A timeout and a finish both sit at idle.
    expect(subagentState(child({ outcome: "timeout" }), "idle", undefined)).toBe("timeout");
    expect(subagentState(child({ outcome: "done" }), "idle", undefined)).toBe("done");
    expect(subagentState(child({ outcome: "stopped" }), "idle", undefined)).toBe("stopped");
    expect(subagentState(child({ outcome: "interrupted" }), "idle", undefined)).toBe("cancelled");
    expect(subagentState(child({ outcome: "failed" }), "idle", undefined)).toBe("failed");
  });

  it("with nothing recorded: queued while its run is in flight, then judged by whether it spoke", () => {
    expect(subagentState(child(), "idle", {})).toBe("queued");
    // A browser agent or a reviewer keeps no ledger; its last word is the evidence it finished.
    expect(subagentState(child({ report: "Done." }), "idle", undefined)).toBe("done");
    expect(subagentState(child(), "idle", undefined)).toBe("stopped");
    expect(subagentState(child({}, "ended"), undefined, undefined)).toBe("failed");
    expect(subagentState(child({}, "error"), undefined, undefined)).toBe("failed");
  });

  it("is held while its run has a place in line, and only until it begins", () => {
    // THE MUTANT: read the place as any other run in flight, and it says "Queued" beside a running clock.
    expect(subagentState(child(), "idle", { place: 2 })).toBe("held");
    expect(isTicking("held")).toBe(false);
    expect(isTicking("queued")).toBe(true);
    expect(subagentState(child(), "running", { place: 2 })).toBe("working");
  });

  it("reads the row's status when no live one has arrived", () => {
    expect(subagentState(child({}, "running"), undefined, {})).toBe("working");
  });
});

describe("subagentElapsed", () => {
  it("ticks from the start while live, and is the run's own span once settled", () => {
    expect(subagentElapsed(child(), "working", 61_000)).toBe(60_000);
    expect(subagentElapsed(child({ settledAt: 31_000, outcome: "done" }), "done", 999_999)).toBe(30_000);
  });

  it("falls back to its last activity when the run was never timed", () => {
    const c = child({ activity: { ...sessionEvent("assistant_text", { messageId: "m", text: "ok" }), ts: 11_000 } });
    expect(subagentElapsed(c, "done", 999_999)).toBe(10_000);
  });
});

describe("modelLabel", () => {
  const probe = [{ kind: "codex" as const, models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }] },
    { kind: "acp:cursor" as const, models: [{ id: "gpt-5.3-codex[reasoning=medium]", label: "gpt-5.3-codex[reasoning=medium]" }] }];
  it("names a model from the probe's catalog, then the curated list, then gives up to the id", () => {
    expect(modelLabel("codex", "gpt-6-luna", probe)).toBe("GPT-6 Luna");
    expect(modelLabel("claude", "claude-opus-5-5", probe)).toBe("Opus 5.5");
    expect(modelLabel("codex", "gpt-9", probe)).toBe("gpt-9");
  });
  it("says what the harness runs when nothing is pinned, and drops an ACP setting suffix", () => {
    expect(modelLabel("claude", null, probe)).toBe("Fable 5.1");
    // A pinned Fable and the default Fable are one model, named one way beside Claude's mark.
    expect(modelLabel("claude", "claude-fable-5-1", probe)).toBe(modelLabel("claude", null, probe));
    expect(modelLabel("acp:cursor", "gpt-5.3-codex[reasoning=medium]", probe)).toBe("gpt-5.3-codex");
  });
  it("names an unpinned model as the CLI's own default where its list marks one", () => {
    const opus = [{ kind: "claude" as const, models: [{ id: "claude-fable-5-1", label: "Claude Fable 5.1" }, { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true }] }];
    expect(modelLabel("claude", null, opus)).toBe("Opus 5.5");
  });
});

describe("the row's words", () => {
  it("titles a task by the sub-agent's own title, and by the goal's first line only without one", () => {
    // THE MUTANT: the goal's first line first — every row reads "You are implementing a feature…"
    // when the lead opened its goal with a role, whatever the child was named.
    expect(taskTitle("Dark-mode toggle", "You are implementing a feature in Settings.\nAdd the toggle.", "x")).toBe("Dark-mode toggle");
    expect(taskTitle(null, "\n  Write the tests\nmore", "x")).toBe("Write the tests");
    expect(taskTitle("  ", null, "Sub-agent")).toBe("Sub-agent");
  });

  it("reads a markdown report as plain prose", () => {
    expect(reportSummary("## Done\n\n- Added **the toggle** in `App.tsx`\n- See [the PR](https://x.y)\n\n```ts\nconst a = 1;\n```\nAll 12 pass."))
      .toBe("Done Added the toggle in App.tsx See the PR All 12 pass.");
  });
});

describe("the orchestrator's words", () => {
  it("titles a card by its session's title, unless that is still an old build's 'Agent: …' clip of the goal", () => {
    // THE MUTANT: title from the goal's first line — a goal that opens with "You are a…" names nothing.
    expect(childTitle({ goal: "You are a builder.\nAdd it.", session: session("a", "s", { title: "Dark-mode toggle" }) })).toBe("Dark-mode toggle");
    expect(childTitle({ goal: "Write the tests\nmore", session: session("a", "s", { title: "Agent: Write the tests" }) })).toBe("Write the tests");
  });

  it("puts what needs you first, then what works, then what ended — each by when it started", () => {
    const kids = [{ id: "done", startedAt: 1 }, { id: "work", startedAt: 3 }, { id: "wait", startedAt: 4 }, { id: "work0", startedAt: 2 }];
    const st = { done: "done", work: "working", wait: "waiting", work0: "queued" } as const;
    expect(orchestratorOrder(kids, (k) => st[k.id as keyof typeof st]).map((k) => k.id)).toEqual(["wait", "work0", "work", "done"]);
  });

  it("puts what is in line for the Mac after what works and before what ended", () => {
    const kids = [{ id: "done", startedAt: 1 }, { id: "held", startedAt: 2 }, { id: "work", startedAt: 3 }];
    const st = { done: "done", held: "held", work: "working" } as const;
    expect(orchestratorOrder(kids, (k) => st[k.id as keyof typeof st]).map((k) => k.id)).toEqual(["work", "held", "done"]);
  });

  it("rolls the states up into words, most urgent first", () => {
    expect(rollup(["working", "waiting", "queued", "done", "timeout", "cancelled"])).toBe("1 needs you · 2 running · 1 done · 1 failed · 1 stopped");
    expect(rollup(["waiting", "waiting"])).toBe("2 need you");
    expect(rollup(["held", "done", "working", "held"])).toBe("1 running · 2 waiting for the Mac · 1 done");
  });

  it("holds the spent budget while the child waits on you, and carries it forward while it works", () => {
    // THE MUTANT: tick through a wait — the budget the engine does not charge would read as spent.
    const w = { working: { ms: 10_000, at: 100_000 } };
    expect(spentMs(w, "working", 105_000)).toBe(15_000);
    expect(spentMs(w, "waiting", 105_000)).toBe(10_000);
    expect(spentMs({ working: null }, "working", 105_000)).toBeNull();
  });
});
