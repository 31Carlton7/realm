import { chmodSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentLedger, PS_TIMEOUT_MS, parsePs, realLedgerFs, realPs, type LedgerFs, type PsExec, type PsRun } from "./agent-ledger";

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

describe("realPs", () => {
  /** An execFile that records what it was asked and answers as told; it starts nothing. */
  function fakeExec(answer: { err?: Error & { code?: number | string | null; killed?: boolean }; stdout?: string }) {
    const calls: { file: string; args: string[]; options: Parameters<PsExec>[2] }[] = [];
    const exec: PsExec = (file, args, options, done) => {
      calls.push({ file, args, options });
      done(answer.err ?? null, answer.stdout ?? "");
    };
    return { exec, calls };
  }

  it("asks ps for one pid in the C locale and UTC, with a time limit", async () => {
    // MUTANT: drop LC_ALL or TZ and the start times a server records stop matching another's.
    const { exec, calls } = fakeExec({ stdout: "  1 Fri Dec 25 10:00:00 2026 /app/Realm\n" });
    expect(await realPs(exec)(4242)).toBe("  1 Fri Dec 25 10:00:00 2026 /app/Realm\n");
    expect(calls).toHaveLength(1);
    const [{ file, args, options }] = calls as [typeof calls[number]];
    expect({ file, args, LC_ALL: options.env.LC_ALL, TZ: options.env.TZ, timeout: options.timeout, encoding: options.encoding })
      .toEqual({ file: "ps", args: ["-o", "ppid=,lstart=,comm=", "-p", "4242"], LC_ALL: "C", TZ: "UTC", timeout: PS_TIMEOUT_MS, encoding: "utf8" });
  });

  it("reads exit 1 as no such process, and rejects when ps was stopped at its time limit", async () => {
    expect(await realPs(fakeExec({ err: Object.assign(new Error("exit 1"), { code: 1 }) }).exec)(4242)).toBeNull();
    const timedOut = Object.assign(new Error("ps timed out"), { code: null, killed: true });
    await expect(realPs(fakeExec({ err: timedOut }).exec)(4242)).rejects.toBe(timedOut);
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

  it("replaces the file through a new file renamed over it, leaving no temp file", async () => {
    // MUTANT: write the file in place and a crash mid-write leaves half a ledger.
    const dir = join(tempDir("realm-ledger-"), "state");
    const file = join(dir, "agents.jsonl");
    await realLedgerFs.append(file, "a\n");
    const before = statSync(file).ino;
    await realLedgerFs.replace(file, "b\n");
    expect(statSync(file).ino).not.toBe(before);
    expect(readdirSync(dir)).toEqual(["agents.jsonl"]);
  });

  it("starts an append on a new line after a line a crash cut short", async () => {
    const file = join(tempDir("realm-ledger-"), "state", "agents.jsonl");
    await realLedgerFs.append(file, '{"serverPid":90,"serverSt');
    await realLedgerFs.append(file, "a\n");
    await realLedgerFs.append(file, "b\n");
    expect(await realLedgerFs.read(file)).toBe('{"serverPid":90,"serverSt\na\nb\n');
  });

  it("makes an existing file readable by its owner alone when it appends", async () => {
    const file = join(tempDir("realm-ledger-"), "agents.jsonl");
    writeFileSync(file, "a\n");
    chmodSync(file, 0o644);
    await realLedgerFs.append(file, "b\n");
    expect({ mode: statSync(file).mode & 0o777, text: await realLedgerFs.read(file) }).toEqual({ mode: 0o600, text: "a\nb\n" });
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

  it("names an agent whose server pid now belongs to a process that started later", async () => {
    // MUTANT: drop the server start-time match and a reused server pid hides every leftover.
    const { ps } = fakePs({
      ...now,
      90: { ppid: 1, start: "Fri Dec 25 09:30:00 2026", comm: "/usr/sbin/cron" },
      301: { ppid: 1, start: "Thu Dec 24 09:05:00 2026", comm: "/opt/bin/claude" },
    });
    const file = fakeFs(record({ pid: 301 }));
    const lines: string[] = [];
    const counts = await new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: (l) => lines.push(l) }).check();
    expect(counts).toMatchObject({ records: 1, candidates: 1, serverRunning: 0 });
    expect(lines[0]).toBe("leftover check: would end agent pid 301 (claude), started Thu Dec 24 09:05:00 2026 UTC, ppid 1, server pid 90 gone");
  });

  it("reads a pid that is not an integer above 1 as an unreadable line, and never asks ps about it", async () => {
    // MUTANT: accept a string pid, or pid 1, 0 or -1, and ps is asked about init, a group or everything.
    const { ps, asked } = fakePs({ ...now, 1: { ppid: 0, start: "Thu Dec 24 09:05:00 2026", comm: "/opt/bin/claude" } });
    const raw = (o: Record<string, unknown>) => JSON.stringify({ serverPid: 90, serverStart: "Thu Dec 24 09:00:00 2026", start: "Thu Dec 24 09:05:00 2026", comm: "/opt/bin/claude", ...o });
    const file = fakeFs([
      raw({ pid: "301" }),
      raw({ pid: 1 }),
      raw({ pid: 0 }),
      raw({ pid: -1 }),
      raw({ pid: 301.5 }),
      raw({ pid: 301, serverPid: "90" }),
      raw({ pid: 301, serverPid: 1 }),
      raw({ pid: 301, serverPid: 0 }),
      raw({ pid: 301, serverPid: -1 }),
    ].join("\n"));
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: () => {} });
    expect(await ledger.check()).toMatchObject({ records: 0, candidates: 0, unreadable: 9 });
    expect(asked).toEqual([]);
    expect(file.text()).toBe("");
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

  it("neither logs nor rewrites when ps answers after the time limit", async () => {
    // MUTANT: drop the gave-up check and a late ps rewrites the file and logs verdicts after "gave up".
    vi.useFakeTimers();
    const { ps: answer } = fakePs(now);
    const ps: PsRun = (pid) => new Promise((resolve) => { setTimeout(() => resolve(answer(pid)), 4000); });
    const file = fakeFs(record({ pid: 301 }));
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: (l) => lines.push(l) });
    const checking = ledger.check({ timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await checking).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    await ledger.settled();
    expect({ lines, writes: file.writes }).toEqual({ lines: ["leftover check: gave up after 3000 ms"], writes: [] });
  });

  it("drops its rewrite and its counts when the limit passes while the rewrite waits its turn", async () => {
    // MUTANT: check only inside the loop and a rewrite queued behind a slow write still runs late.
    vi.useFakeTimers();
    const { ps: answer } = fakePs({ ...now, 500: { ppid: SERVER, start: "Fri Dec 25 10:01:00 2026", comm: "/opt/bin/claude" } });
    const ps: PsRun = (pid) => pid === 500 ? new Promise((resolve) => { setTimeout(() => resolve(answer(pid)), 4000); }) : answer(pid);
    const file = fakeFs(record({ pid: 301 }));
    const lines: string[] = [];
    const ledger = new AgentLedger({ file: FILE, serverPid: SERVER, ps, fs: file.fs, log: (l) => lines.push(l) });
    ledger.kept(500);
    const checking = ledger.check({ timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await checking).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    await ledger.settled();
    expect({ lines, writes: file.writes }).toEqual({ lines: ["leftover check: left pid 301 (claude) alone, gone", "leftover check: gave up after 3000 ms"], writes: ["append"] });
  });

  it("finds nothing to do when there is no file", async () => {
    const file = fakeFs(null);
    const lines: string[] = [];
    expect(await new AgentLedger({ file: FILE, serverPid: SERVER, ps: fakePs(now).ps, fs: file.fs, log: (l) => lines.push(l) }).check()).toMatchObject({ records: 0 });
    expect({ writes: file.writes, text: file.text() }).toEqual({ writes: [], text: null });
  });
});
