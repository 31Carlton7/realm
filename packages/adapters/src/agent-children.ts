/** The part of a `ChildProcess` shutdown touches. Its `kill` only ever reaches that one child. */
export type AgentChild = {
  readonly pid?: number;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal: NodeJS.Signals): boolean;
  once(event: "exit", listener: () => void): unknown;
};

export type AgentsEnded = { total: number; onTerm: number; onKill: number; ms: number };

/** Told of each child as it is kept and as Node sees it exit. It only reads pids: it cannot signal. */
export type AgentWatcher = { kept(pid: number): void; exited(pid: number): void };

const running = (c: AgentChild): boolean => c.exitCode === null && c.signalCode === null;

/**
 * Every agent CLI the server has started and Node has not yet seen exit, so shutdown can end them
 * before the server exits. Without this, a CLI that ignores the SDK's SIGTERM mid-turn outlives the
 * server: the SDK's SIGKILL is on an unref'd timer, which never fires once the server is gone.
 *
 * It signals only through `ChildProcess.kill`, and only a child it holds that has not exited.
 */
export class AgentChildren {
  private readonly kept = new Set<AgentChild>();
  private readonly waiters = new Set<() => void>();
  /** Set once shutdown starts: a child that arrives after that is sent this signal as it is kept. */
  private ending: NodeJS.Signals | null = null;
  private seen = 0;
  private watcher: AgentWatcher | null = null;

  keep(child: AgentChild): void {
    // A spawn that failed has no pid and never exits: there is nothing to end or wait for.
    if (child.pid === undefined || !running(child)) return;
    this.kept.add(child);
    this.seen += 1;
    const pid = child.pid;
    child.once("exit", () => {
      this.kept.delete(child);
      if (this.kept.size === 0) for (const done of this.waiters) done();
      this.tell((w) => w.exited(pid));
    });
    this.tell((w) => w.kept(pid));
    if (this.ending) child.kill(this.ending);
  }

  get size(): number { return this.kept.size; }

  watch(watcher: AgentWatcher): void { this.watcher = watcher; }

  /** A watcher that throws must not break a spawn or an exit. */
  private tell(call: (w: AgentWatcher) => void): void {
    if (!this.watcher) return;
    try { call(this.watcher); } catch { /* the watcher's own problem */ }
  }

  /** A server starting on this registry: what arrives from here on is kept, not ended. */
  open(): void { this.ending = null; }

  /**
   * SIGTERM to every child, a wait for them to exit, then SIGKILL to those still running and a short
   * wait for those. The timers are not unref'd: the server must not exit before they run.
   */
  async end({ termMs = 2000, killMs = 500 }: { termMs?: number; killMs?: number } = {}): Promise<AgentsEnded> {
    const startedAt = Date.now();
    this.seen = this.kept.size;
    this.signal("SIGTERM");
    await this.exited(termMs);
    const onKill = this.kept.size;
    this.signal("SIGKILL");
    await this.exited(killMs);
    return { total: this.seen, onTerm: this.seen - onKill, onKill, ms: Date.now() - startedAt };
  }

  /** For a crash on the way out: SIGKILL now, with no wait. */
  killNow(): void { this.signal("SIGKILL"); }

  private signal(signal: NodeJS.Signals): void {
    this.ending = signal;
    for (const child of this.kept) if (running(child)) child.kill(signal);
  }

  private exited(ms: number): Promise<void> {
    if (this.kept.size === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }
}

/** The server's one registry: what every agent spawn keeps its child in. */
export const agentChildren = new AgentChildren();
