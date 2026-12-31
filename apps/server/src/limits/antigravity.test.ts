import { describe, expect, it } from "vitest";
import type { PlanLimits, SessionEventPayload } from "@realm/contracts";
import { ANTIGRAVITY_ASK_EVERY_MS, PlanLimitsService } from "./service";

type Reading = SessionEventPayload<"rate_limit">;
const good = (utilization: number): Reading => ({
  subscriptionType: null, organization: null, alert: "none", alertWindow: null, unavailable: null, detail: null,
  windows: [{ id: "gemini-weekly", label: "Weekly", utilization, resetsAt: null }],
});
const unreadable: Reading = { ...good(0), windows: [], unavailable: "unreadable", detail: "not signed in" };

function service(answers: (Reading | null)[]) {
  let now = 1_000_000;
  let asks = 0;
  const limits = new PlanLimitsService({
    rpc: { broadcast: () => {} } as never,
    antigravityLimits: async () => answers[Math.min(asks++, answers.length - 1)]!,
    now: () => now,
  });
  const row = () => limits.list().find((r) => r.agentKind === "acp:antigravity") as PlanLimits;
  /** Reads, then lets the answer nobody waits for be filed. */
  const read = async () => { await limits.readLocal(); await new Promise((r) => setImmediate(r)); };
  return { read, row, asks: () => asks, later: (ms: number) => { now += ms; } };
}

describe("Antigravity plan limits", () => {
  it("waits for a reading rather than calling the kind unsupported", () => {
    const { row } = service([good(10)]);
    expect(row().unavailable).toBe("not-yet-known");
  });

  it("files what agy answered under Antigravity", async () => {
    const { read, row } = service([good(10)]);
    await read();
    expect(row().windows).toEqual(good(10).windows);
    expect(row().unavailable).toBeNull();
    expect(row().ts).toBe(1_000_000);
  });

  it("asks at most once a minute", async () => {
    const s = service([good(10), good(20)]);
    await s.read();
    await s.read();
    expect(s.asks()).toBe(1);
    s.later(ANTIGRAVITY_ASK_EVERY_MS);
    await s.read();
    expect(s.asks()).toBe(2);
    expect(s.row().windows[0]!.utilization).toBe(20);
  });

  it("keeps the last good reading, with its time, when a later ask cannot be read", async () => {
    const s = service([good(10), unreadable]);
    await s.read();
    s.later(ANTIGRAVITY_ASK_EVERY_MS);
    await s.read();
    expect(s.row().windows[0]!.utilization).toBe(10);
    expect(s.row().ts).toBe(1_000_000);
  });

  it("says it could not ask when there was never a good reading", async () => {
    const s = service([unreadable]);
    await s.read();
    expect(s.row().unavailable).toBe("unreadable");
    expect(s.row().detail).toBe("not signed in");
  });

  it("leaves the row waiting when agy is not installed", async () => {
    const s = service([null]);
    await s.read();
    expect(s.row().unavailable).toBe("not-yet-known");
  });

  it("does not hold up the other plans while agy answers", async () => {
    const sent: PlanLimits[][] = [];
    let answer!: (r: Reading) => void;
    const limits = new PlanLimitsService({
      rpc: { broadcast: (_: string, p: { limits: PlanLimits[] }) => { sent.push(p.limits); } } as never,
      antigravityLimits: () => new Promise((r) => { answer = r; }),
    });
    await limits.readLocal();
    expect(sent).toEqual([]);
    answer(good(10));
    await new Promise((r) => setImmediate(r));
    expect(sent.at(-1)!.find((r) => r.agentKind === "acp:antigravity")!.windows).toEqual(good(10).windows);
  });

  it("is never asked without a way to ask", async () => {
    const limits = new PlanLimitsService({ rpc: { broadcast: () => {} } as never });
    await limits.readLocal();
    expect(limits.list().find((r) => r.agentKind === "acp:antigravity")!.unavailable).toBe("not-yet-known");
  });
});
