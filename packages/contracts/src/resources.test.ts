import { describe, expect, it } from "vitest";
import { LAYA_PRESSURE_IDLE_MINUTES, PRESSURE_IDLE_MINUTES, WINDOW_IDLE_MINUTES_DEFAULT, WINDOW_PRESSURE_IDLE_MINUTES, adaptIdleMinutes, agentsAtOnce } from "./resources";

describe("an idle window under memory pressure", () => {
  it("shrinks to ten minutes when memory is short and five when it is critical, and never grows", () => {
    expect(adaptIdleMinutes(30, "normal", true)).toBe(30);
    expect(adaptIdleMinutes(30, "unknown", true)).toBe(30);
    expect(adaptIdleMinutes(30, "warn", true)).toBe(10);
    expect(adaptIdleMinutes(30, "critical", true)).toBe(5);
    // A window already shorter stays as it was set.
    expect(adaptIdleMinutes(3, "warn", true)).toBe(3);
  });

  it("leaves never as never, and the settings' own windows when switched off", () => {
    expect(adaptIdleMinutes(0, "critical", true)).toBe(0);
    expect(adaptIdleMinutes(30, "critical", false)).toBe(30);
  });
});

describe("Laya's idle window under memory pressure", () => {
  it("is three minutes when memory is short and one when it is critical, and leaves everything else's windows alone", () => {
    expect(adaptIdleMinutes(10, "warn", true, LAYA_PRESSURE_IDLE_MINUTES)).toBe(3);
    expect(adaptIdleMinutes(10, "critical", true, LAYA_PRESSURE_IDLE_MINUTES)).toBe(1);
    expect(adaptIdleMinutes(10, "normal", true, LAYA_PRESSURE_IDLE_MINUTES)).toBe(10);
    expect(adaptIdleMinutes(30, "warn", true)).toBe(10);
    expect(adaptIdleMinutes(30, "critical", true)).toBe(5);
  });
});

describe("a Realm window's idle window under memory pressure", () => {
  it("is four hours as set, half an hour when memory is short and ten minutes when it is critical", () => {
    expect(WINDOW_IDLE_MINUTES_DEFAULT).toBe(240);
    expect(adaptIdleMinutes(WINDOW_IDLE_MINUTES_DEFAULT, "normal", true, WINDOW_PRESSURE_IDLE_MINUTES)).toBe(240);
    expect(adaptIdleMinutes(WINDOW_IDLE_MINUTES_DEFAULT, "warn", true, WINDOW_PRESSURE_IDLE_MINUTES)).toBe(30);
    expect(adaptIdleMinutes(WINDOW_IDLE_MINUTES_DEFAULT, "critical", true, WINDOW_PRESSURE_IDLE_MINUTES)).toBe(10);
    expect(adaptIdleMinutes(WINDOW_IDLE_MINUTES_DEFAULT, "critical", false, WINDOW_PRESSURE_IDLE_MINUTES)).toBe(240);
  });
});

describe("the windows under memory pressure", () => {
  it("are never longer when memory is critical than when it is short", () => {
    expect(PRESSURE_IDLE_MINUTES.critical).toBeLessThanOrEqual(PRESSURE_IDLE_MINUTES.warn);
    expect(LAYA_PRESSURE_IDLE_MINUTES.critical).toBeLessThanOrEqual(LAYA_PRESSURE_IDLE_MINUTES.warn);
    expect(WINDOW_PRESSURE_IDLE_MINUTES.critical).toBeLessThanOrEqual(WINDOW_PRESSURE_IDLE_MINUTES.warn);
  });
});

describe("how many sub-agents Automatic runs at once", () => {
  const mac = (gb: number, cpus = 14) => ({ totalBytes: gb * 1024 ** 3, cpus });
  it("is two gigabytes each past the first eight, and never more than a core each", () => {
    expect([8, 16, 24, 32, 64].map((gb) => agentsAtOnce(mac(gb), "normal"))).toEqual([2, 4, 8, 12, 14]);
    expect(agentsAtOnce(mac(64, 8), "normal")).toBe(8);
  });

  it("halves while memory is short and is two while it is critical, never fewer", () => {
    expect(agentsAtOnce(mac(24), "warn")).toBe(4);
    expect(agentsAtOnce(mac(24), "critical")).toBe(2);
    expect(agentsAtOnce(mac(8), "warn")).toBe(2);
  });

  it("is six where the machine has not been read", () => {
    expect(agentsAtOnce(null, "unknown")).toBe(6);
    expect(agentsAtOnce(mac(0), "unknown")).toBe(6);
  });
});
