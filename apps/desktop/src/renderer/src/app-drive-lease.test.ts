import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_DRIVE_ACT_MAX_MS, APP_DRIVE_GLOBAL } from "@realm/contracts";

/**
 * The renderer's half of who drives Realm's window. What it guards: a message the window sends is the
 * person's only when the person's own input came after the last agent act.
 *
 * The window is a stand-in that keeps the capture listeners the lease installs, so a test can hand
 * them an event with `isTrusted: true` — the one thing a real page cannot make, and the thing the
 * lease keys on. The lease's state is module-level, so every test loads a fresh copy.
 */

type Lease = typeof import("./app-drive-lease");
type Drive = { begin(sessionId: unknown, token: unknown): boolean; end(token: unknown): void };

let lease: Lease;
let win: Window;
let listeners: Map<string, (e: Event) => void>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  lease = await import("./app-drive-lease");
  listeners = new Map();
  win = { addEventListener: (type: string, fn: (e: Event) => void) => { listeners.set(type, fn); } } as unknown as Window;
  lease.installAppDriveLease(win);
});
afterEach(() => { vi.useRealTimers(); });

const drive = () => (win as unknown as Record<string, Drive>)[APP_DRIVE_GLOBAL]!;
const press = (type = "keydown", isTrusted = true) => listeners.get(type)!({ isTrusted } as Event);

describe("who is driving Realm's window", () => {
  it("is no one until an agent acts", () => {
    press();
    expect(lease.appDriver()).toBeUndefined();
  });

  it("is the acting session from begin, and still after end, until the person's own input", () => {
    // THE MUTANT this guards: `appDriver()` always undefined, so every agent's send is the person's.
    expect(drive().begin("agent-1", "t1")).toBe(true);
    expect(lease.appDriver()).toBe("agent-1");
    drive().end("t1");
    // The act's Enter may reach the server only after an await (⌘⇧↩ makes the session first).
    expect(lease.appDriver()).toBe("agent-1");
    press("keydown");
    expect(lease.appDriver()).toBeUndefined();
  });

  for (const type of ["keydown", "pointerdown", "mousedown", "touchstart"]) {
    it(`ends the lease on the person's ${type} after an act`, () => {
      drive().begin("agent-1", "t1");
      drive().end("t1");
      press(type);
      expect(lease.appDriver()).toBeUndefined();
    });
  }

  it("does not end the lease on input a script made", () => {
    drive().begin("agent-1", "t1");
    drive().end("t1");
    press("keydown", false);
    press("pointerdown", false);
    expect(lease.appDriver()).toBe("agent-1");
  });

  it("ignores trusted input while an act runs: that input is the agent's own, over CDP", () => {
    // THE MUTANT: letting input clear the lease mid-act. The agent's own Enter is trusted input, so the
    // message it sends would go out as the person's.
    drive().begin("agent-1", "t1");
    press("keydown");
    press("pointerdown");
    expect(lease.appDriver()).toBe("agent-1");
    drive().end("t1");
    expect(lease.appDriver()).toBe("agent-1");
  });

  it("ends an act only with its own token", () => {
    drive().begin("agent-1", "t1");
    drive().begin("agent-2", "t2");
    // A late end from the first act must not unmark the second, which is still running.
    drive().end("t1");
    press("keydown");
    expect(lease.appDriver()).toBe("agent-2");
    drive().end("t2");
    press("keydown");
    expect(lease.appDriver()).toBeUndefined();
  });

  it("marks one act for at most APP_DRIVE_ACT_MAX_MS when main never says it ended", () => {
    drive().begin("agent-1", "t1");
    vi.advanceTimersByTime(APP_DRIVE_ACT_MAX_MS - 1_000);
    press("keydown");
    expect(lease.appDriver()).toBe("agent-1");
    vi.advanceTimersByTime(2_000);
    // Past the cap the act is over, so the person's key is the person's again.
    press("keydown");
    expect(lease.appDriver()).toBeUndefined();
  });

  it("credits a send to the agent, however long after its act, when no key or pointer press of the person's came first", () => {
    // Known behaviour, on the safe side: a send the person starts without a keydown or pointer press in
    // this window (a flow begun by a global hotkey while another app had focus, say) still counts as the
    // last driving agent's. It can only take a message away from the person, never give one to them.
    drive().begin("agent-1", "t1");
    drive().end("t1");
    vi.advanceTimersByTime(60 * 60_000);
    expect(lease.appDriver()).toBe("agent-1");
  });

  it("refuses a begin that names no session, and cannot be replaced", () => {
    expect(drive().begin(undefined, "t1")).toBe(false);
    expect(drive().begin("agent-1", 7)).toBe(false);
    expect(lease.appDriver()).toBeUndefined();
    const before = drive();
    lease.installAppDriveLease(win);
    expect(drive()).toBe(before);
    expect(() => { (win as unknown as Record<string, unknown>)[APP_DRIVE_GLOBAL] = { begin: () => true, end: () => {} }; }).toThrow();
    expect(drive()).toBe(before);
  });
});
