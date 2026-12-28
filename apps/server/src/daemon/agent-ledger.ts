import { execFile, type ExecFileException } from "node:child_process";
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { AgentWatcher } from "@realm/adapters";

/**
 * `ps -o ppid=,lstart=,comm= -p <pid>`'s output, or null when there is no such process. Rejects when
 * ps itself cannot run. Never asks for args or command: an agent's command line can carry a token.
 */
export type PsRun = (pid: number) => Promise<string | null>;
export type PsEntry = { ppid: number; start: string; comm: string };

export type LedgerFs = {
  /** The file's text, or null when there is none. */
  read(file: string): Promise<string | null>;
  append(file: string, text: string): Promise<void>;
  /** Replace the file whole, so a reader never sees half of it. */
  replace(file: string, text: string): Promise<void>;
};

type Entry = { serverPid: number; serverStart: string; pid: number; start: string; comm: string };

export type LeftoverCounts = { records: number; candidates: number; gone: number; startDiffers: number; nameDiffers: number; serverRunning: number; unreadable: number };

export const agentLedgerFile = (home: string) => join(home, "state", "agents.jsonl");

export type PsExec = (
  file: string,
  args: string[],
  options: { encoding: "utf8"; env: NodeJS.ProcessEnv; timeout: number },
  done: (err: ExecFileException | null, stdout: string) => void,
) => void;

/** How long one ps may take. Past it, execFile signals that ps, the child it just started, and no other. */
export const PS_TIMEOUT_MS = 2000;

/** The same ps call for recording and for lookup, in the C locale and UTC so the start times compare. */
export const realPs = (exec: PsExec = execFile): PsRun => (pid) => new Promise((resolve, reject) => {
  exec("ps", ["-o", "ppid=,lstart=,comm=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, timeout: PS_TIMEOUT_MS }, (err, stdout) => {
    // ps exits 1 when it found no such process.
    if (err && err.code === 1) resolve(null);
    else if (err) reject(err);
    else resolve(stdout);
  });
});

export const realLedgerFs: LedgerFs = {
  read: async (file) => {
    try { return await readFile(file, "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  },
  // A crash can cut the last line short; starting on a new line keeps it from swallowing this one.
  append: async (file, text) => {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const handle = await open(file, "a+", 0o600);
    try {
      await handle.chmod(0o600);
      const { size } = await handle.stat();
      const last = Buffer.alloc(1);
      if (size > 0) await handle.read(last, 0, 1, size - 1);
      await handle.appendFile(size > 0 && last[0] !== 0x0a ? `\n${text}` : text);
    } finally {
      await handle.close();
    }
  },
  replace: async (file, text) => {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, text, { mode: 0o600 });
    await rename(tmp, file);
  },
};

const LSTART = /^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+?)\s*$/;

export function parsePs(out: string | null): PsEntry | null {
  const line = out?.split("\n").find((l) => l.trim());
  const m = line ? LSTART.exec(line) : null;
  return m ? { ppid: Number(m[1]), start: m[2]!.replace(/\s+/g, " "), comm: m[3]! } : null;
}

const isPid = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 1;

function parseEntry(line: string): Entry | null {
  try {
    const e = JSON.parse(line) as Partial<Entry>;
    // Above 1 only: to kill(), 0 is the caller's group, -1 is every process and 1 is init.
    const ok = isPid(e.serverPid) && isPid(e.pid) && typeof e.serverStart === "string" && typeof e.start === "string" && typeof e.comm === "string";
    return ok ? e as Entry : null;
  } catch { return null; }
}

const keyOf = (e: Entry) => `${e.serverPid} ${e.serverStart} ${e.pid} ${e.start}`;

/**
 * `<home>/state/agents.jsonl`: one line per agent this server started and has not seen exit, with
 * what ps said about the agent and about the server when it started. A server that is killed never
 * sees its agents exit, so the next launch finds their lines and looks each one up (`check`).
 *
 * It only reads: there is no signal anywhere in here. What it finds is logged, nothing more.
 */
export class AgentLedger implements AgentWatcher {
  private chain: Promise<void> = Promise.resolve();
  private self: Promise<PsEntry | null> | null = null;
  private readonly fs: LedgerFs;

  constructor(private readonly o: { file: string; serverPid: number; ps: PsRun; log: (line: string) => void; fs?: LedgerFs }) {
    this.fs = o.fs ?? realLedgerFs;
  }

  kept(pid: number): void {
    this.enqueue(async () => {
      const server = await this.server();
      const agent = parsePs(await this.o.ps(pid));
      if (!server || !agent) return;
      const entry: Entry = { serverPid: this.o.serverPid, serverStart: server.start, pid, start: agent.start, comm: agent.comm };
      await this.fs.append(this.o.file, `${JSON.stringify(entry)}\n`);
    });
  }

  exited(pid: number): void {
    this.enqueue(() => this.rewrite((e) => !(e.serverPid === this.o.serverPid && e.pid === pid)));
  }

  /** Resolves once every write asked for so far is done. */
  settled(): Promise<void> { return this.chain; }

  /**
   * For each line a server that is no longer running left behind, whether its agent is still running:
   * the same pid, start time and name. Logs each verdict and the counts, then drops the lines whose
   * agent is gone. Gives up after `timeoutMs` and never throws: it must not hold up or break a launch.
   */
  async check({ timeoutMs = 5000 }: { timeoutMs?: number } = {}): Promise<LeftoverCounts | null> {
    let timer: NodeJS.Timeout | undefined;
    // Set the moment the limit passes, so a sweep whose ps answers late neither logs nor rewrites.
    const run = { gaveUp: false };
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => { run.gaveUp = true; resolve("late"); }, timeoutMs);
      timer.unref?.();
    });
    try {
      const result = await Promise.race([this.sweep(run), late]);
      if (result === "late") { this.o.log(`leftover check: gave up after ${timeoutMs} ms`); return null; }
      return result;
    } catch (e) {
      this.o.log(`leftover check: skipped, ${(e as NodeJS.ErrnoException).code ?? "ps or the record file failed"}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async sweep(run: { gaveUp: boolean }): Promise<LeftoverCounts | null> {
    const counts: LeftoverCounts = { records: 0, candidates: 0, gone: 0, startDiffers: 0, nameDiffers: 0, serverRunning: 0, unreadable: 0 };
    const text = await this.fs.read(this.o.file);
    const entries: Entry[] = [];
    for (const line of (text ?? "").split("\n")) {
      if (!line.trim()) continue;
      const e = parseEntry(line);
      if (e) entries.push(e); else counts.unreadable += 1;
    }
    counts.records = entries.length;
    const servers = new Map<string, Promise<PsEntry | null>>();
    const drop = new Set<string>();
    for (const e of entries) {
      const serverKey = `${e.serverPid} ${e.serverStart}`;
      if (!servers.has(serverKey)) servers.set(serverKey, this.o.ps(e.serverPid).then(parsePs));
      const server = await servers.get(serverKey)!;
      if (run.gaveUp) return null;
      const name = basename(e.comm);
      if (server && server.start === e.serverStart) {
        counts.serverRunning += 1;
        this.o.log(`leftover check: left pid ${e.pid} (${name}) alone, its server pid ${e.serverPid} is still running`);
        continue;
      }
      const agent = parsePs(await this.o.ps(e.pid));
      if (run.gaveUp) return null;
      const reason = !agent ? "gone" : agent.start !== e.start ? "start differs" : agent.comm !== e.comm ? "name differs" : null;
      if (reason) {
        if (reason === "gone") counts.gone += 1; else if (reason === "start differs") counts.startDiffers += 1; else counts.nameDiffers += 1;
        drop.add(keyOf(e));
        this.o.log(`leftover check: left pid ${e.pid} (${name}) alone, ${reason}`);
        continue;
      }
      counts.candidates += 1;
      this.o.log(`leftover check: would end agent pid ${e.pid} (${name}), started ${e.start} UTC, ppid ${agent!.ppid}, server pid ${e.serverPid} gone`);
    }
    await this.enqueue(async () => { if (!run.gaveUp) await this.rewrite((e) => !drop.has(keyOf(e))); });
    if (run.gaveUp) return null;
    this.o.log(`leftover check: ${counts.records} records, ${counts.candidates} would end, ${counts.gone} gone, ${counts.startDiffers} start differs, ${counts.nameDiffers} name differs, ${counts.serverRunning} server still running, ${counts.unreadable} unreadable lines`);
    return counts;
  }

  /** Keeps the lines `keep` passes, and drops any that do not parse. */
  private async rewrite(keep: (e: Entry) => boolean): Promise<void> {
    const text = await this.fs.read(this.o.file);
    if (text === null) return;
    const kept = text.split("\n").map(parseEntry).filter((e): e is Entry => e !== null && keep(e));
    await this.fs.replace(this.o.file, kept.map((e) => `${JSON.stringify(e)}\n`).join(""));
  }

  private server(): Promise<PsEntry | null> {
    this.self ??= this.o.ps(this.o.serverPid).then(parsePs, () => null);
    return this.self;
  }

  /** One write at a time, in order; a failed one is dropped and the next still runs. */
  private enqueue(step: () => Promise<void>): Promise<void> {
    const run = this.chain.then(step).catch(() => {});
    this.chain = run;
    return run;
  }
}
