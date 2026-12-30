import * as pty from "node-pty";
import { defaultShell, newId, shellArgs } from "@realm/contracts";
import { NotFoundError } from "../store/rows";

/** `signal` is the number of the signal that ended the pty's process, or null when it exited on its own. */
export type TerminalCallbacks = { onData: (id: string, data: string) => void; onExit: (id: string, exitCode: number, signal: number | null) => void };
/** What a terminal runs: a pty here, or one on another computer relayed to this Mac (`HostRouter.signIn`),
 *  which has no process here to count or name. */
export type TerminalProcess = Pick<pty.IPty, "onData" | "onExit" | "write" | "resize" | "kill"> & { pid?: number; process?: string; ptsName?: string };
export const MAX_COLS = 500;
export const MAX_ROWS = 500;
/** How long a shell that has printed nothing since spawn may stay silent before it counts as quiet anyway. */
export const FIRST_OUTPUT_WAIT_MS = 5_000;

export class TerminalManager {
  private terms = new Map<string, TerminalProcess>();
  /** When each pty last produced output, so a prefill can wait for the shell to stop talking. */
  private lastDataAt = new Map<string, number>();
  /** The ptys that have printed anything yet. */
  private printed = new Set<string>();
  constructor(private cb: TerminalCallbacks, private now: () => number = Date.now, private platform: string = process.platform) {}

  create(opts: {
    id?: string; cwd: string; cols: number; rows: number; shell?: string; env?: Record<string, string>;
    /**
     * Last look at the argv before it becomes a process — the execution sandbox's hook (see
     * `TerminalService.wrapFor`). Given the shell and its arguments, it returns what to spawn
     * instead, which for a sandboxed space is `sandbox-exec` with the shell behind a `--`.
     *
     * It **may throw**, and a throw must reach the caller: that is the fail-closed gate, and
     * swallowing it here would spawn an unconfined shell in a space whose Settings say otherwise.
     * Absent means spawn exactly what this function has always spawned.
     */
    wrap?: (command: string, args: string[]) => { command: string; args: string[] };
    /** Run this one command line through the shell instead of an interactive session; the pty ends
     *  when it does. See `shellArgs`. */
    command?: string;
    /** Run this instead of spawning a shell: a terminal on another computer, already started there. */
    remote?: TerminalProcess;
  }): { id: string; shell: string } {
    const id = opts.id ?? newId();
    const shell = opts.shell ?? defaultShell(this.platform, process.env);
    // Login shell (`-l`) on a Mac and Linux, nothing a Windows shell would refuse (platform.ts).
    const args = shellArgs(this.platform, shell, opts.command);
    const spawned = opts.wrap ? opts.wrap(shell, args) : { command: shell, args };
    const p: TerminalProcess = opts.remote ?? pty.spawn(spawned.command, spawned.args, {
      name: "xterm-256color", cwd: opts.cwd, cols: clamp(opts.cols, 2, MAX_COLS), rows: clamp(opts.rows, 1, MAX_ROWS),
      env: { ...process.env, ...opts.env, TERM_PROGRAM: "Realm" } as Record<string, string>,
    });
    p.onData((d) => { this.lastDataAt.set(id, this.now()); this.printed.add(id); this.cb.onData(id, d); });
    p.onExit(({ exitCode, signal }) => {
      // Only spontaneous exits notify; after an explicit close() the id is already gone and callers
      // (and possibly the DB) have moved on.
      this.lastDataAt.delete(id);
      this.printed.delete(id);
      if (!this.terms.delete(id)) return;
      this.cb.onExit(id, exitCode, signal ? signal : null);
    });
    this.terms.set(id, p);
    // Seed from spawn, not from first output: a shell that has not printed *yet* is the one case a
    // prefill must wait for, and an unset timestamp would read as "quiet since the epoch".
    this.lastDataAt.set(id, this.now());
    // The LOGICAL shell, not `spawned.command`. The caller stores this in the terminals row, and a
    // row that said `/usr/bin/sandbox-exec` would come back from `restoreAll` doubly wrapped — and
    // would keep the old policy frozen into the DB after the user changed it.
    return { id, shell };
  }
  has(id: string): boolean { return this.terms.has(id); }
  /** The kernel's short name for the leader of this pty's foreground process group — node-pty's
   *  `process`, which is `tcgetpgrp` and one sysctl, so a timer may ask it. Null when the pty is gone
   *  or the leader has already exited. */
  foregroundName(id: string): string | null {
    const p = this.terms.get(id);
    if (!p) return null;
    try { return p.process || null; } catch { return null; }
  }
  /** The pty's device (`/dev/ttys012`), which is how `ps` finds the processes on it. node-pty keeps it
   *  as `ptsName` and its typings do not declare it. */
  ttyName(id: string): string | null {
    return this.terms.get(id)?.ptsName ?? null;
  }
  /** Every running shell's process and terminal device — what the resource report counts each
   *  terminal by: the shell, what runs under it, and what else sits on its tty. */
  processes(): { id: string; pid: number; tty: string | null }[] {
    return [...this.terms].flatMap(([id, p]) => p.pid === undefined ? [] : [{ id, pid: p.pid, tty: p.ptsName ?? null }]);
  }
  write(id: string, data: string): void { this.get(id).write(data); }
  /**
   * Write once the shell has stopped producing output for `quietMs` (or `timeoutMs` elapses).
   *
   * A freshly spawned shell is still printing its startup when a prefill arrives, and characters written
   * into that stream get mangled — the leading one especially. Waiting for quiet costs a moment and makes
   * the typed command land whole.
   *
   * It cannot help when the shell is *asking something* (an oh-my-zsh update prompt, say): a shell waiting
   * on an answer is indistinguishable from one waiting at its own prompt, and the first character answers
   * the question instead. Nothing here can tell those apart, which is why the command is only ever typed,
   * never run — a mangled line sits visible at the prompt rather than executing.
   */
  async writeWhenQuiet(id: string, data: string, quietMs = 250, timeoutMs = 4000): Promise<void> {
    this.get(id); // reject an unknown id up front, not after the wait
    if (!(await this.quietFor(id, quietMs, timeoutMs))) return; // the shell died while we waited
    if (this.terms.has(id)) this.write(id, data);
  }

  /**
   * Resolve once the shell has produced nothing for `quietMs`, or `timeoutMs` elapses. A shell that
   * has printed nothing at all is not quiet but still starting — a slow rc file can hold its first
   * prompt for seconds — so it counts only after `FIRST_OUTPUT_WAIT_MS` of silence since spawn.
   *
   * The waiting half of `writeWhenQuiet`, extracted because an agent needs it on its own: having
   * typed something, the useful next move is "wait for the program to finish reacting, then read the
   * screen", and that is this without a write on the end of it.
   *
   * False means the pty is gone — the caller's terminal exited while it waited, which is a different
   * outcome from "it went quiet" and must not be reported as one. Reaching the timeout is still
   * true: a shell that is still talking after `timeoutMs` has told the caller something real, and
   * the screen is worth reading either way.
   */
  async quietFor(id: string, quietMs = 250, timeoutMs = 4000): Promise<boolean> {
    const deadline = this.now() + timeoutMs;
    for (;;) {
      if (!this.terms.has(id)) return false;
      const since = this.now() - (this.lastDataAt.get(id) ?? 0);
      const needed = this.printed.has(id) ? quietMs : Math.max(quietMs, FIRST_OUTPUT_WAIT_MS);
      if (since >= needed || this.now() >= deadline) return true;
      await new Promise((r) => setTimeout(r, Math.min(needed - since, 50)));
    }
  }
  resize(id: string, cols: number, rows: number): void { this.get(id).resize(clamp(cols, 2, MAX_COLS), clamp(rows, 1, MAX_ROWS)); }
  close(id: string): void { const p = this.get(id); p.kill(); this.terms.delete(id); this.lastDataAt.delete(id); this.printed.delete(id); }
  closeAll(): void { for (const id of [...this.terms.keys()]) this.close(id); }
  private get(id: string): TerminalProcess { const p = this.terms.get(id); if (!p) throw new NotFoundError("terminal", id); return p; }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(n)));
