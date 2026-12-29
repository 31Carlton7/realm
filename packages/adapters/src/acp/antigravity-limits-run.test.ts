import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readAntigravityLimits } from "./antigravity-limits";

/* Starts a stand-in agy, and in one case ends it: run on CI only, never on the owner's Mac. */
const FAKE_AGY = fileURLToPath(new URL("./fixtures/fake-agy.mjs", import.meta.url));
const env = (mode: string) => ({ ...process.env, FAKE_AGY: mode });

describe.skipIf(process.platform === "win32")("readAntigravityLimits", () => {
  it("reads the windows agy answers", async () => {
    const r = await readAntigravityLimits(FAKE_AGY, env("limits"));
    expect(r.unavailable).toBeNull();
    expect(r.windows.map((w) => [w.label, Math.round(w.utilization!)])).toEqual([["Weekly", 38], ["5-hour", 10]]);
  });

  it("says it could not read a signed-out agy, in agy's words", async () => {
    const r = await readAntigravityLimits(FAKE_AGY, env("signed-out"));
    expect(r).toMatchObject({ unavailable: "unreadable", detail: "Not signed in. Run agy to sign in.", windows: [] });
  });

  it("gives up on an agy that never answers", async () => {
    const t0 = Date.now();
    const r = await readAntigravityLimits(FAKE_AGY, env("hang"), 500);
    expect(r.unavailable).toBe("unreadable");
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("says it could not read when agy is not installed", async () => {
    const r = await readAntigravityLimits("/nonexistent/agy", env("limits"));
    expect(r.unavailable).toBe("unreadable");
  });
});
