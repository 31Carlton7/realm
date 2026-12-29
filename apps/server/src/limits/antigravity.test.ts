import { describe, expect, it } from "vitest";
import type { PlanLimits, SessionEventPayload } from "@realm/contracts";
import { ANTIGRAVITY_ASK_EVERY_MS, PlanLimitsService } from "./service";

type Reading = SessionEventPayload<"rate_limit">;
const good = (utilization: number): Reading => ({
  subscriptionType: null, organization: null, alert: "none", alertWindow: null, unavailable: null, detail: null,
  windows: [{ id: "gemini-weekly", label: "Weekly", utilization, resetsAt: null }],
});
const unreadable: Reading = { ...good(0), windows: [], unavailable: "unreadable", detail: "not signed in" };

function service(answers: Reading[]) {
  let now = 1_000_000;
  let asks = 0;
  const limits = new PlanLimitsService({
    rpc: { broadcast: () => {} } as never,
    antigravityLimits: async () => answers[Math.min(asks++, answers.length - 1)]!,
    now: () => now,
  });
  const row = () => limits.list().find((r) => r.agentKind === "acp:antigravity") as PlanLimits;
  return { limits, row, asks: () => asks, later: (ms: number) => { now += ms; } };
}

describe("Antigravity plan limits", () => {
  it("waits for a reading rather than calling the kind unsupported", () => {
    const { row } = service([good(10)]);
    expect(row().unavailable).toBe("not-yet-known");
  });

  it("files what agy answered under Antigravity", async () => {
    const { limits, row } = service([good(10)]);
    await limits.readLocal();
    expect(row().windows).toEqual(good(10).windows);
    expect(row().unavailable).toBeNull();
    expect(row().ts).toBe(1_000_000);
  });

  it("asks at most once a minute", async () => {
    const s = service([good(10), good(20)]);
    await s.limits.readLocal();
    await s.limits.readLocal();
    expect(s.asks()).toBe(1);
    s.later(ANTIGRAVITY_ASK_EVERY_MS);
    await s.limits.readLocal();
    expect(s.asks()).toBe(2);
    expect(s.row().windows[0]!.utilization).toBe(20);
  });

  it("keeps the last good reading, with its time, when a later ask cannot be read", async () => {
    const s = service([good(10), unreadable]);
    await s.limits.readLocal();
    s.later(ANTIGRAVITY_ASK_EVERY_MS);
    await s.limits.readLocal();
    expect(s.row().windows[0]!.utilization).toBe(10);
    expect(s.row().ts).toBe(1_000_000);
  });

  it("says it could not ask when there was never a good reading", async () => {
    const s = service([unreadable]);
    await s.limits.readLocal();
    expect(s.row().unavailable).toBe("unreadable");
    expect(s.row().detail).toBe("not signed in");
  });

  it("is never asked without a way to ask", async () => {
    const limits = new PlanLimitsService({ rpc: { broadcast: () => {} } as never });
    await limits.readLocal();
    expect(limits.list().find((r) => r.agentKind === "acp:antigravity")!.unavailable).toBe("not-yet-known");
  });
});
