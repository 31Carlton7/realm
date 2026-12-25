import { statSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentLedger, parsePs, realLedgerFs, type LedgerFs, type PsRun } from "./agent-ledger";

/** ps and the file are both fakes here: nothing in this file starts, reads or signals a process. */
const FILE = "/home/state/agents.jsonl";
const SERVER = 100;

function fakeFs(initial: string | null = null) {
  let text = initial;
  const writes: string[] = [];
  const fs: LedgerFs = {
    read: async () => text,
    append: async (_f, t) => { text = (text ?? "") + t; writes.push("append"); },
    replace: async (_f, t) => { text = t; writes.push("replace"); },
  };
  return { fs, writes, text: () => text, lines: () => (text ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

/** A ps that knows only the processes in `table`, printing them as `ps -o ppid=,lstart=,comm=` does. */
function fakePs(table: Record<number, { ppid: number; start: string; comm: string }>) {
  const asked: number[] = [];
  const ps: PsRun = async (pid) => {
    asked.push(pid);
    const p = table[pid];
    return p ? `  ${p.ppid} ${p.start}     ${p.comm}\n` : null;
  };
  return { ps, asked, table };
}

const record = (o: { serverPid?: number; serverStart?: string; pid: number; start?: string; comm?: string }) =>
  JSON.stringify({ serverPid: o.serverPid ?? 90, serverStart: o.serverStart ?? "Thu Dec 24 09:00:00 2026", pid: o.pid, start: o.start ?? "Thu Dec 24 09:05:00 2026", comm: o.comm ?? "/opt/bin/claude" });

afterEach(() => { vi.useRealTimers(); });

describe("parsePs", () => {
  it("reads ppid, start time and name, with the C locale's space-padded day", () => {
    expect(parsePs("    1 Sat Dec  5 07:01:02 2026 /usr/local/bin/codex app\n")).toEqual({ ppid: 1, start: "Sat Dec 5 07:01:02 2026", comm: "/usr/local/bin/codex app" });
    expect(parsePs("")).toBeNull();
    expect(parsePs(null)).toBeNull();
    expect(parsePs("garbage")).toBeNull();
  });
});

describe("AgentLedger, while the server runs", () => {
  it("writes a line for each agent kept, and drops it when the agent exits", async () => {
    // MUTANT: let `exited` keep the line and every normal quit leaves a record behind.
    const { ps } = fakePs({ [SERVER]: { ppid: 1, start: "Fri Dec 25 10:00:00 2026", comm: "/app/Realm" }, 201: { ppid: SERVER, start: "Fri Dec 25 10:01:00 2026", comm: "/opt/bin/claude" }, 202: { ppid: SERVER, start: "Fri Dec 25 10:02:00 2026", comm: "/opt/bin/codex" } });
    const file = fakeFs();
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: () => {} });
    ledger.kept(201); ledger.kept(202);
    await ledger.settled();
    expect(file.lines()).toEqual([
      { serverPid: SERVER, serverStart: "Fri Dec 25 10:00:00 2026", pid: 201, start: "Fri Dec 25 10:01:00 2026", comm: "/opt/bin/claude" },
      { serverPid: SERVER, serverStart: "Fri Dec 25 10:00:00 2026", pid: 202, start: "Fri Dec 25 10:02:00 2026", comm: "/opt/bin/codex" },
    ]);
    ledger.exited(201);
    await ledger.settled();
    expect(file.lines().map((e) => e.pid)).toEqual([202]);
  });

  it("writes nothing when ps cannot run, and keeps going", async () => {
    const file = fakeFs();
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps: async () => { throw Object.assign(new Error("spawn ps ENOENT"), { code: "ENOENT" }); }, fs: file.fs, log: () => {} });
    ledger.kept(201);
    ledger.exited(201);
    await ledger.settled();
    expect(file.text()).toBeNull();
  });

  it("creates the file readable by its owner alone, and replaces it whole", async () => {
    const file = join(tempDir("realm-ledger-"), "state", "agents.jsonl");
    await realLedgerFs.append(file, "a\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    await realLedgerFs.replace(file, "b\n");
    expect({ mode: statSync(file).mode & 0o777, text: await realLedgerFs.read(file) }).toEqual({ mode: 0o600, text: "b\n" });
    expect(await realLedgerFs.read(join(file, "..", "none.jsonl"))).toBeNull();
  });
});

describe("AgentLedger's check at launch", () => {
  const now = { [SERVER]: { ppid: 1, start: "Fri Dec 25 10:00:00 2026", comm: "/app/Realm" } };

  it("names an agent still running from a server that is gone, and leaves every mismatch alone", async () => {
    // MUTANT: drop the start or the name comparison and a reused pid is named as a leftover.
    const { ps } = fakePs({
      ...now,
      301: { ppid: 1, start: "Thu Dec 24 09:05:00 2026", comm: "/opt/bin/claude" },
      302: { ppid: 1, start: "Fri Dec 25 09:59:00 2026", comm: "/opt/bin/claude" },
      303: { ppid: 1, start: "Thu Dec 24 09:05:00 2026", comm: "/usr/bin/vim" },
      // A server still running, with its own agent.
      400: { ppid: 1, start: "Thu Dec 24 08:00:00 2026", comm: "/app/Realm" },
      401: { ppid: 400, start: "Thu Dec 24 08:01:00 2026", comm: "/opt/bin/codex" },
    });
    const file = fakeFs([
      record({ pid: 301 }),
      record({ pid: 302 }),
      record({ pid: 303 }),
      record({ pid: 304 }),
      record({ serverPid: 400, serverStart: "Thu Dec 24 08:00:00 2026", pid: 401, start: "Thu Dec 24 08:01:00 2026", comm: "/opt/bin/codex" }),
      '{"serverPid":90,"serverStart":"Thu',
      "not json at all",
      "",
    ].join("\n"));
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: (l) => lines.push(l) });
    const counts = await ledger.check();
    expect(counts).toEqual({ records: 5, candidates: 1, gone: 1, startDiffers: 1, nameDiffers: 1, serverRunning: 1, unreadable: 2 });
    expect(lines).toEqual([
      "leftover check: would end agent pid 301 (claude), started Thu Dec 24 09:05:00 2026 UTC, ppid 1, server pid 90 gone",
      "leftover check: left pid 302 (claude) alone, start differs",
      "leftover check: left pid 303 (claude) alone, name differs",
      "leftover check: left pid 304 (claude) alone, gone",
      "leftover check: left pid 401 (codex) alone, its server pid 400 is still running",
      "leftover check: 5 records, 1 would end, 1 gone, 1 start differs, 1 name differs, 1 server still running, 2 unreadable lines",
    ]);
    // What stays: the leftover and the running server's agent. Gone, reused and unreadable lines go.
    expect(file.lines().map((e) => e.pid)).toEqual([301, 401]);
    expect(file.writes).toEqual(["replace"]);
  });

  it("treats this server's own lines as a running server's", async () => {
    const { ps } = fakePs({ ...now, 201: { ppid: SERVER, start: "Fri Dec 25 10:01:00 2026", comm: "/opt/bin/claude" } });
    const file = fakeFs();
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: (l) => lines.push(l) });
    ledger.kept(201);
    await ledger.settled();
    expect(await ledger.check()).toMatchObject({ records: 1, serverRunning: 1, candidates: 0 });
    expect(file.lines().map((e) => e.pid)).toEqual([201]);
  });

  it("asks ps about a gone server once, however many agents it left", async () => {
    const { ps, asked } = fakePs(now);
    const file = fakeFs([record({ pid: 301 }), record({ pid: 302 }), record({ pid: 303 })].join("\n"));
    await new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: () => {} }).check();
    expect(asked).toEqual([90, 301, 302, 303]);
  });

  it("logs and gives up when ps is unavailable, leaving the file as it was", async () => {
    const before = record({ pid: 301 });
    const file = fakeFs(before);
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps: async () => { throw Object.assign(new Error("spawn ps ENOENT"), { code: "ENOENT" }); }, fs: file.fs, log: (l) => lines.push(l) });
    expect(await ledger.check()).toBeNull();
    expect({ lines, text: file.text(), writes: file.writes }).toEqual({ lines: ["leftover check: skipped, ENOENT"], text: before, writes: [] });
  });

  it("gives up after its time limit without touching the file", async () => {
    // MUTANT: drop the time limit and a hung ps holds the check, and the file, forever.
    vi.useFakeTimers();
    const file = fakeFs(record({ pid: 301 }));
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps: () => new Promise(() => {}), fs: file.fs, log: (l) => lines.push(l) });
    const checking = ledger.check({ timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await checking).toBeNull();
    expect({ lines, writes: file.writes }).toEqual({ lines: ["leftover check: gave up after 3000 ms"], writes: [] });
  });

  it("finds nothing to do when there is no file", async () => {
    const file = fakeFs(null);
    const lines: string[] = [];
    expect(await new AgentLedger({ file: FILE, serverPid: SERVER, ps: fakePs(now).ps, fs: file.fs, log: (l) => lines.push(l) }).check()).toMatchObject({ records: 0 });
    expect({ writes: file.writes, text: file.text() }).toEqual({ writes: [], text: null });
  });
});
