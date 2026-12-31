import type { CloudHostState, SshTarget } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { NO_SSH, waitForMachine, waitForSandbox, type MachineWaitDeps } from "./machine-wait";

const TARGET: SshTarget = { host: "203.0.113.7", port: 22, user: "realm" };
const GUEST_KEYS = ["ssh-ed25519 AAAAC3NzaHOSTED25519"];
const SCANNED = ["ssh-ed25519 AAAAC3NzaSCANNED"];

/**
 * A provider that answers each poll from a script, one answer a poll, the last one kept, and a clock that
 * moves 10 ms each time it is read, so the 90 ms for host keys and the 170 ms deadline pass in a few polls.
 */
function machine(script: { states?: (CloudHostState | null)[]; targets?: (SshTarget | null)[]; keys?: string[][]; scans?: string[][]; answers?: boolean[] }) {
  const next = <T>(list: T[], fallback: T) => (list.length > 1 ? list.shift()! : list.length === 1 ? list[0] as T : fallback);
  let t = 0;
  const asked: string[] = [];
  const deps: MachineWaitDeps = {
    provider: {
      state: async () => { asked.push("state"); return next(script.states ?? [], "running"); },
      target: async () => { asked.push("target"); return next(script.targets ?? [], TARGET); },
      hostKeys: async () => { asked.push("keys"); return next(script.keys ?? [], GUEST_KEYS); },
    },
    ref: "projects/p/zones/z/instances/realm-h1",
    signal: new AbortController().signal,
    scan: async () => { asked.push("scan"); return next(script.scans ?? [], SCANNED); },
    answers: async () => { asked.push("answers"); return next(script.answers ?? [], true); },
    pollMs: 0,
    keysWithinMs: 90,
    deadlineMs: 170,
    now: () => (t += 10),
  };
  return { deps, asked };
}

describe("waiting for a made machine", () => {
  it("pins the keys the provider shows once it runs and has an address, and ends when port 22 answers", async () => {
    const { deps, asked } = machine({ states: ["creating", "starting", "running"], targets: [null, TARGET], keys: [[], GUEST_KEYS], answers: [false, true] });
    expect(await waitForMachine(deps)).toEqual({ target: TARGET, hostKeys: GUEST_KEYS, scanned: false });
    expect(asked).not.toContain("scan");
    expect(asked.filter((a) => a === "answers")).toHaveLength(2);
  });

  it("trusts the keys SSH offers when the provider shows none in time, and says so", async () => {
    const { deps, asked } = machine({ keys: [[]], scans: [[], SCANNED] });
    expect(await waitForMachine(deps)).toEqual({ target: TARGET, hostKeys: SCANNED, scanned: true });
    expect(asked.filter((a) => a === "keys").length).toBeGreaterThan(1);
    expect(asked.indexOf("scan")).toBeGreaterThan(asked.lastIndexOf("keys"));
  });

  it("keeps the keys pinned by an earlier Wait when the provider shows none in time, never the ones SSH offers", async () => {
    const { deps, asked } = machine({ keys: [[]] });
    expect(await waitForMachine({ ...deps, pinned: true })).toEqual({ target: TARGET, hostKeys: null, scanned: false });
    expect(asked).not.toContain("scan");
    expect(asked).toContain("answers");
  });

  it("takes the provider's keys over the ones pinned before", async () => {
    const { deps } = machine({});
    expect(await waitForMachine({ ...deps, pinned: true })).toEqual({ target: TARGET, hostKeys: GUEST_KEYS, scanned: false });
  });

  it("says the firewall may be shutting out SSH when port 22 never answers", async () => {
    await expect(waitForMachine(machine({ answers: [false] }).deps)).rejects.toThrow(NO_SSH);
    await expect(waitForMachine(machine({ keys: [[]], scans: [[]] }).deps)).rejects.toThrow(NO_SSH);
  });

  it("stops at a machine the provider no longer has, one that never starts, and one with no address", async () => {
    await expect(waitForMachine(machine({ states: [null] }).deps)).rejects.toThrow(/no such machine/);
    await expect(waitForMachine(machine({ states: ["starting"] }).deps)).rejects.toThrow(/did not start: it is starting/);
    await expect(waitForMachine(machine({ targets: [null] }).deps)).rejects.toThrow(/no address/);
  });

  it("stops polling when the step is stopped", async () => {
    const ac = new AbortController();
    const { deps } = machine({ states: ["starting"] });
    const waiting = waitForMachine({ ...deps, signal: ac.signal, pollMs: 60_000, deadlineMs: Number.POSITIVE_INFINITY });
    ac.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
  });
});

describe("waitForSandbox", () => {
  function sandbox(states: (CloudHostState | null)[], answers: boolean[] = [true]) {
    const next = <T>(list: T[]) => (list.length > 1 ? list.shift()! : list[0]!);
    let t = 0;
    const asked: string[] = [];
    const provider = {
      state: async () => { asked.push("state"); return next(states); },
      answers: async () => { asked.push("answers"); return next(answers); },
    };
    return { asked, wait: () => waitForSandbox({ provider, ref: "realm-h1", signal: new AbortController().signal, pollMs: 0, deadlineMs: 170, now: () => (t += 10) }) };
  }

  it("ends once the sandbox is up and its own API answers, asking no SSH anything", async () => {
    const s = sandbox(["creating", "running"], [false, true]);
    await s.wait();
    expect(s.asked).toEqual(["state", "state", "answers", "state", "answers"]);
  });

  it("takes a sandbox on standby as up, since the next request wakes it", async () => {
    await sandbox(["paused"]).wait();
  });

  it("says the sandbox is gone, never started, or does not answer", async () => {
    await expect(sandbox([null]).wait()).rejects.toThrow(/no such sandbox/);
    await expect(sandbox(["creating"]).wait()).rejects.toThrow(/did not start: it is creating/);
    await expect(sandbox(["running"], [false]).wait()).rejects.toThrow(/own API does not answer/);
  });
});
