import { describe, expect, it } from "vitest";
import type { PlanLimits } from "@realm/contracts";
import { planStrain, strainWords } from "./strain";

const calm = { running: 1, treeRunning: 1, depth: 1, memory: "normal" as const, plan: null };

describe("strainWords — a warning, never a refusal", () => {
  it("says nothing when nothing is strained", () => {
    expect(strainWords(calm, 1)).toBeNull();
    expect(strainWords({ ...calm, memory: "unknown" }, 1)).toBeNull();
  });

  it("names tight and critical memory with the Mac's running count", () => {
    expect(strainWords({ ...calm, memory: "warn" }, 7)).toBe("Memory is tight (7 agents running). Start more only if they are needed.");
    expect(strainWords({ ...calm, memory: "critical" }, 1)).toContain("Memory is critical (1 agent running)");
  });

  it("warns at 80% of a plan window and not below", () => {
    expect(strainWords({ ...calm, plan: { label: "Claude plan is at 79% of its 5-hour window", percent: 79 } }, 1)).toBeNull();
    expect(strainWords({ ...calm, plan: { label: "Claude plan is at 80% of its 5-hour window", percent: 80 } }, 1))
      .toBe("Your Claude plan is at 80% of its 5-hour window; each sub-agent spends from it.");
  });

  it("warns from three levels down, and past ten running in the tree", () => {
    expect(strainWords({ ...calm, depth: 2 }, 1)).toBeNull();
    expect(strainWords({ ...calm, depth: 3 }, 1)).toBe("This agent is 3 levels below the session the user is in.");
    expect(strainWords({ ...calm, treeRunning: 10 }, 1)).toBeNull();
    expect(strainWords({ ...calm, treeRunning: 11 }, 1)).toBe("11 sub-agents are running in this tree.");
  });
});

describe("planStrain", () => {
  const row = (agentKind: string, windows: Array<[string, number | null]>): PlanLimits => ({
    agentKind, subscriptionType: null, organization: null, alert: "none", alertWindow: null, unavailable: null, detail: null, ts: 0,
    windows: windows.map(([label, utilization], i) => ({ id: `w${i}`, label, utilization, resetsAt: null })),
  });

  it("reads the fullest window of the child's own kind", () => {
    const plans = [row("codex", [["5-hour", 99]]), row("claude", [["5-hour", 40], ["weekly", 86.4], ["Fable", null]])];
    expect(planStrain("claude", plans)).toEqual({ label: "Claude plan is at 86% of its weekly window", percent: 86 });
  });

  it("is null for a kind with no reading", () => {
    expect(planStrain("claude", [row("claude", [["5-hour", null]])])).toBeNull();
    expect(planStrain("claude", [])).toBeNull();
  });
});
