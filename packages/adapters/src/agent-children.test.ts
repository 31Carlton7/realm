import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeChild } from "@realm/test-utils";
import { AgentChildren } from "./agent-children";

afterEach(() => { vi.useRealTimers(); });

describe("AgentChildren", () => {
  it("ends with SIGTERM those that obey it, and SIGKILLs only those still running after the wait", async () => {
    // MUTANT: skip the SIGKILL step and the stubborn child is left running.
    vi.useFakeTimers();
    const reg = new AgentChildren();
    const polite = new FakeChild(1);
    const stubborn = new FakeChild(2, ["SIGKILL"]);
    reg.keep(polite); reg.keep(stubborn);
    const ending = reg.end({ termMs: 2000, killMs: 500 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(stubborn.signals).toEqual(["SIGTERM"]);
    await vi.advanceTimersByTimeAsync(1);
    const ended = await ending;
    expect({ polite: polite.signals, stubborn: stubborn.signals, left: reg.size }).toEqual({ polite: ["SIGTERM"], stubborn: ["SIGTERM", "SIGKILL"], left: 0 });
    expect(ended).toMatchObject({ total: 2, onTerm: 1, onKill: 1 });
  });

  it("stops waiting as soon as the last child has exited", async () => {
    // MUTANT: always wait the whole termMs and shutdown spends 2 s for nothing on every quit.
    vi.useFakeTimers();
    const reg = new AgentChildren();
    reg.keep(new FakeChild());
    let done = false;
    void reg.end({ termMs: 2000 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it("gives up on a child that ignores even SIGKILL after killMs", async () => {
    vi.useFakeTimers();
    const reg = new AgentChildren();
    reg.keep(new FakeChild(1, []));
    let ended: unknown = null;
    void reg.end({ termMs: 2000, killMs: 500 }).then((e) => { ended = e; });
    await vi.advanceTimersByTimeAsync(2499);
    expect(ended).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toMatchObject({ total: 1, onTerm: 0, onKill: 1 });
  });

  it("never signals a child Node has seen exit, nor keeps one that never started", async () => {
    // MUTANT: drop the exitCode/signalCode check and an exited child's pid, perhaps reused, is signalled.
    const reg = new AgentChildren();
    const exited = new FakeChild(1);
    reg.keep(exited);
    exited.exit(0);
    const gone = new FakeChild(2);
    gone.exit(1);
    reg.keep(gone);
    const unstarted = Object.assign(new FakeChild(), { pid: undefined });
    reg.keep(unstarted);
    expect(reg.size).toBe(0);
    await reg.end({ termMs: 10, killMs: 10 });
    reg.killNow();
    expect([exited.signals, gone.signals, unstarted.signals]).toEqual([[], [], []]);
  });

  it("forgets a child once it exits", () => {
    const reg = new AgentChildren();
    const child = new FakeChild();
    reg.keep(child);
    expect(reg.size).toBe(1);
    child.exit(0);
    expect(reg.size).toBe(0);
  });

  it("ends a child spawned while shutdown is already waiting, and waits for it too", async () => {
    // The race: a spawn in flight when shutdown began registers during the SIGTERM wait.
    // MUTANT: keep it without signalling and it outlives the server.
    vi.useFakeTimers();
    const reg = new AgentChildren();
    const first = new FakeChild(1, ["SIGKILL"]);
    reg.keep(first);
    const ending = reg.end({ termMs: 2000, killMs: 500 });
    await vi.advanceTimersByTimeAsync(100);
    const late = new FakeChild(2, ["SIGKILL"]);
    reg.keep(late);
    expect(late.signals).toEqual(["SIGTERM"]);
    await vi.advanceTimersByTimeAsync(1900);
    const ended = await ending;
    expect(late.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(ended).toMatchObject({ total: 2, onTerm: 0, onKill: 2 });
    expect(reg.size).toBe(0);
  });

  it("SIGKILLs at once a child spawned after the SIGTERM wait is over", async () => {
    vi.useFakeTimers();
    const reg = new AgentChildren();
    const ending = reg.end({ termMs: 2000, killMs: 500 });
    await vi.advanceTimersByTimeAsync(0);
    await ending;
    const late = new FakeChild();
    reg.keep(late);
    expect(late.signals).toEqual(["SIGKILL"]);
  });

  it("keeps a child without ending it once reopened, for the next server in the same process", async () => {
    // MUTANT: no `open`, and a test that boots a second app has its agents SIGKILLed as they start.
    const reg = new AgentChildren();
    await reg.end({ termMs: 1, killMs: 1 });
    reg.open();
    const next = new FakeChild();
    reg.keep(next);
    expect(next.signals).toEqual([]);
    expect(reg.size).toBe(1);
  });

  it("killNow SIGKILLs every running child synchronously, for a crash on the way out", () => {
    const reg = new AgentChildren();
    const a = new FakeChild(1, []);
    const b = new FakeChild(2, []);
    reg.keep(a); reg.keep(b);
    reg.killNow();
    expect([a.signals, b.signals]).toEqual([["SIGKILL"], ["SIGKILL"]]);
  });

  it("waits on a timer that keeps the process alive", async () => {
    // MUTANT: unref the timer, and a server whose event loop is otherwise empty exits mid-wait with
    // the agent still running, the very leak this is for.
    const reg = new AgentChildren();
    reg.keep(new FakeChild(1, []));
    const timers: NodeJS.Timeout[] = [];
    const real = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms: number) => { const t = real(fn, ms); timers.push(t); return t; }) as typeof setTimeout);
    try {
      await reg.end({ termMs: 5, killMs: 5 });
    } finally { spy.mockRestore(); }
    expect(timers.length).toBe(2);
    expect(timers.every((t) => t.hasRef())).toBe(true);
  });
});

describe("AgentChildren's watcher", () => {
  it("is told each pid as it is kept and as it exits, and never of a child that had already exited", () => {
    // MUTANT: skip `exited` and the ledger keeps a line for every agent that ended normally.
    const reg = new AgentChildren();
    const told: string[] = [];
    reg.watch({ kept: (pid) => told.push(`kept ${pid}`), exited: (pid) => told.push(`exited ${pid}`) });
    const child = new FakeChild(21);
    reg.keep(child);
    const done = new FakeChild(23);
    done.exit(0);
    reg.keep(done);
    child.exit(0);
    expect(told).toEqual(["kept 21", "exited 21"]);
  });

  it("keeps and ends a child when the watcher throws", async () => {
    const reg = new AgentChildren();
    reg.watch({ kept: () => { throw new Error("disk full"); }, exited: () => { throw new Error("disk full"); } });
    const child = new FakeChild(22);
    reg.keep(child);
    expect(reg.size).toBe(1);
    await reg.end({ termMs: 50 });
    expect({ signals: child.signals, size: reg.size }).toEqual({ signals: ["SIGTERM"], size: 0 });
  });
});
