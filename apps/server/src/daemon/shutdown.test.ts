import { AgentChildren } from "@realm/adapters";
import { FakeChild } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { exitOnSignals, onFatal } from "./shutdown";

/** The exit paths with every dependency faked: no signal reaches this process, and none leaves it. */
function signals() {
  const handlers = new Map<string, () => void>();
  return { on: (signal: string, handler: () => void) => { handlers.set(signal, handler); }, send: (signal: string) => handlers.get(signal)!() };
}

describe("exitOnSignals", () => {
  it("exits 0 only after close has ended every agent", async () => {
    // MUTANT: exit before awaiting close, or exit 1, and an agent is left or the launcher reads a crash.
    const children = new AgentChildren();
    const child = new FakeChild(7);
    children.keep(child);
    const steps: string[] = [];
    const sig = signals();
    exitOnSignals({
      on: sig.on, children, log: (line) => steps.push(line),
      release: () => steps.push("release"),
      close: async () => { await children.end({ termMs: 50, killMs: 10 }); steps.push(`closed, ${children.size} left`); },
      exit: (code) => steps.push(`exit(${code})`),
    });
    sig.send("SIGTERM");
    await new Promise((r) => setTimeout(r, 0));
    expect(child.signals).toEqual(["SIGTERM"]);
    expect(steps).toEqual(["shutdown begun: 1 agents", "release", "closed, 0 left", "exit 0", "exit(0)"]);
  });

  it("ignores a second signal while the first shutdown is still closing", async () => {
    // MUTANT: drop the guard and close, release and exit each run twice.
    let finish!: () => void;
    const calls: string[] = [];
    const sig = signals();
    exitOnSignals({
      on: sig.on, children: { size: 0, killNow: () => {} }, log: (line) => calls.push(line),
      release: () => calls.push("release"),
      close: () => { calls.push("close"); return new Promise<void>((r) => { finish = r; }); },
      exit: (code) => calls.push(`exit(${code})`),
    });
    sig.send("SIGINT");
    sig.send("SIGINT");
    sig.send("SIGTERM");
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(["shutdown begun: 0 agents", "release", "close", "shutdown already under way", "shutdown already under way", "exit 0", "exit(0)"]);
  });
});

describe("onFatal", () => {
  it("on an uncaught exception, SIGKILLs every agent it keeps and then exits 1", () => {
    // MUTANT: drop killNow and the agents run on with nobody reading them.
    const children = new AgentChildren();
    const a = new FakeChild(11, []);
    const b = new FakeChild(12, []);
    children.keep(a); children.keep(b);
    const steps: string[] = [];
    const fatal = onFatal("uncaughtException", { children, release: () => steps.push("release"), log: () => {}, exit: (code) => steps.push(`exit(${code}) after ${a.signals.join()}/${b.signals.join()}`) });
    fatal(new Error("boom"));
    expect(steps).toEqual(["release", "exit(1) after SIGKILL/SIGKILL"]);
  });

  it("still ends the agents and exits when the tidy-up throws", () => {
    const children = new AgentChildren();
    const a = new FakeChild(13, []);
    children.keep(a);
    const exits: number[] = [];
    onFatal("uncaughtException", { children, release: () => { throw new Error("no lock"); }, log: () => {}, exit: (code) => exits.push(code) })("x");
    expect({ signals: a.signals, exits }).toEqual({ signals: ["SIGKILL"], exits: [1] });
  });

  it("only logs an unhandled rejection: no agent is touched and nothing exits", () => {
    const children = new AgentChildren();
    const a = new FakeChild(14, []);
    children.keep(a);
    const lines: string[] = [];
    const exits: number[] = [];
    onFatal("unhandledRejection", { children, release: () => lines.push("release"), log: (l) => lines.push(l.split("\n")[0]!), exit: (code) => exits.push(code) })(new Error("late"));
    expect({ signals: a.signals, exits, lines }).toEqual({ signals: [], exits: [], lines: ["unhandledRejection: Error: late"] });
  });
});
