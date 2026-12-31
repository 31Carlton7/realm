import { describe, expect, it } from "vitest";
import { antigravityLimitsReading } from "./antigravity-limits";

/** The shape of `agy -p "/usage" --output-format json` on agy 1.5.30, with made-up figures. */
const answer = (groups: unknown[]) => JSON.stringify({
  conversation_id: "", status: "SUCCESS", num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: { name: "usage", data: { groups } },
});
const bucket = (id: string, window: string, remaining: number, reset = "2027-01-02T03:04:05Z") =>
  ({ id, name: `${window} Limit Remaining`, window, remaining_fraction: remaining, reset_time: reset });

describe("antigravityLimitsReading", () => {
  it("turns what is left into what is used, with the window's own length and reset", () => {
    const r = antigravityLimitsReading(answer([{ name: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.75), bucket("gemini-5h", "5h", 1)] }]));
    expect(r?.windows).toEqual([
      { id: "gemini-weekly", label: "Weekly", utilization: 25, resetsAt: Date.parse("2027-01-02T03:04:05Z") },
      { id: "gemini-5h", label: "5-hour", utilization: 0, resetsAt: Date.parse("2027-01-02T03:04:05Z") },
    ]);
    expect(r?.alert).toBe("none");
    expect(r?.unavailable).toBeNull();
  });

  it("names the group when there is more than one", () => {
    const r = antigravityLimitsReading(answer([
      { name: "Gemini Models", buckets: [bucket("g-weekly", "weekly", 0.5)] },
      { name: "Claude Models", buckets: [bucket("c-weekly", "weekly", 0.5)] },
    ]));
    expect(r?.windows.map((w) => w.label)).toEqual(["Gemini Models weekly", "Claude Models weekly"]);
  });

  it("reports a spent window as the limit reached, on that window", () => {
    const r = antigravityLimitsReading(answer([{ name: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.4), bucket("gemini-5h", "5h", 0)] }]));
    expect(r?.alert).toBe("exceeded");
    expect(r?.alertWindow).toBe("gemini-5h");
  });

  it("leaves out a bucket with no figure rather than drawing it empty", () => {
    const r = antigravityLimitsReading(answer([{ name: "Gemini Models", buckets: [{ id: "x", window: "weekly" }, bucket("gemini-5h", "5h", 0.9)] }]));
    expect(r?.windows.map((w) => w.id)).toEqual(["gemini-5h"]);
  });

  it.each([
    ["not JSON", "Please sign in to continue"],
    ["an agy without the command", JSON.stringify({ status: "SUCCESS", response: "unknown command /usage" })],
    ["no buckets", answer([])],
  ])("answers nothing for %s", (_what, out) => {
    expect(antigravityLimitsReading(out)).toBeNull();
  });
});
