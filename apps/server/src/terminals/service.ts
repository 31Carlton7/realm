import { TERMINALS_HISTORY_DEFAULT, TERMINALS_HISTORY_KEY, defaultShell, newId, type TerminalProgram, type TerminalStatus } from "@realm/contracts";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import type { Db } from "../db/database";
import type { RpcServer } from "../rpc/server";
import type { EnvironmentsStore } from "../store/environments";
import type { ItemsStore } from "../store/items";
import type { SpacesStore } from "../store/spaces";
import type { TerminalHistoryStore, TerminalsStore } from "../store/terminals";
import type { SettingsStore } from "../store/settings";
import { Scrollback, type ScrollbackCursor, type ScrollbackRead } from "./scrollback";
import { renderScreen, type TerminalScreen } from "./screen";
import { NotFoundError, RpcError } from "../store/rows";
import { portEnv } from "../workspace/ports";
import type { ExecutionSandboxService } from "../sandbox/service";
import { sandboxWrapFor, type SpawnWrap } from "../sandbox/spawn-wrap";
import { FIRST_OUTPUT_WAIT_MS, TerminalManager, type TerminalProcess } from "./manager";
import { ForegroundWatcher, readForegroundArgv } from "./foreground";

/** How often the in-memory buffer is written to disk, when the setting is on. A SIGKILL loses at most
 *  this much; anything shorter would be paying SQLite for output nobody has asked for yet. */
export const HISTORY_FLUSH_MS = 5_000;

/**
 * Did the execution sandbox refuse this spawn?
 *
 * Matched on the `SANDBOX_` code prefix rather than on an error class, because the codes are the
 * contract (`EXECUTION_SANDBOX_ERROR_CODES`) and a new one added there must be covered here without
 * anyone remembering to come back. `instanceof RpcError` as well as the prefix, so an ordinary Error
 * whose message merely mentions a sandbox is not mistaken for one.
 */
export const isSandboxRefusal = (e: unknown): boolean => e instanceof RpcError && e.code.startsWith("SANDBOX_");

/**
 * Owns the terminal trio: DB row + sidebar item + pty. Nothing else should
 * touch the `terminals` table or spawn ptys directly.
 */
/** A woken shell's first screen is read once it has been this quiet, or after `WOKEN_WAIT_MS` at most. */
export const WOKEN_QUIET_MS = 300;
export const WOKEN_WAIT_MS = FIRST_OUTPUT_WAIT_MS;

export class TerminalService {
  readonly manager: TerminalManager;
  /** Always on, and NOT what the `terminals.history` setting gates. It holds bytes that were
   *  broadcast to every connected client anyway, and it is what makes a reattach show the output that
   *  arrived while the socket was down. The setting gates only whether it reaches disk. */
  private readonly scrollback = new Scrollback();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  /** Each terminal's `Scrollback.version` as of its last write to disk. */
  private flushed = new Map<string, string>();
  /** What each terminal is running — the program its tab names (foreground.ts). */
  private readonly foreground: ForegroundWatcher;
  /** Every terminal started or restored this boot, and how each ended — `list`'s answer. Kept past a
   *  pty's exit, because the row goes then and "how did it end" is asked afterwards; dropped on
   *  `close`, which is the caller saying it has read the answer. In memory only: after a restart the
   *  only terminals worth reporting are the ones running again. */
  private readonly status = new Map<string, TerminalStatus>();
  /**
   * Terminals restored at boot whose shell has not been started yet — everything needed to start it.
   * A restored terminal is an interactive shell whatever it was started as, so until somebody looks at
   * it or types into it, a running shell does nothing for anyone; measured on the owner's Mac, booting
   * started 29 login shells (17 of them sessions' terminals, 5 of those for sessions archived weeks
   * ago), and each powerlevel10k prompt forked three more processes onto its tty: 116 processes from
   * boot to quit for panes nobody opened. Started by `wake` on first use.
   */
  private readonly dormant = new Map<string, { spaceId: string; cwd: string; shell: string; cols: number; rows: number }>();
  private closed = false;
  constructor(private d: {
    db: Db; rpc: RpcServer; spaces: SpacesStore; items: ItemsStore; terminals: TerminalsStore;
    environments: EnvironmentsStore; history?: TerminalHistoryStore; settings?: SettingsStore;
    /** The space's Seatbelt policy, applied at `pty.spawn`. Optional so a harness built without it
     *  spawns exactly what Realm spawned before this feature existed. */
    sandbox?: ExecutionSandboxService;
    /** Injected so a test can drive the flush rather than wait for it. */
    setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  }) {
    this.manager = new TerminalManager({
      onData: (terminalId, data) => {
        this.foreground.poke(terminalId);
        const at = this.scrollback.append(terminalId, data);
        // A chunk with no ring is a chunk from a pty this service did not start — impossible through
        // `open`/`restoreAll`, which both call `newRun` first, and not worth inventing a seq for.
        if (at) d.rpc.broadcast("terminal.data", { terminalId, data, runId: at.runId, seq: at.seq });
      },
      onExit: (terminalId, exitCode, signal) => {
        this.scrollback.endRun(terminalId);
        const st = this.status.get(terminalId);
        if (st) this.status.set(terminalId, { ...st, running: false, exitCode, signal, exitedAt: Date.now() });
        this.foreground.forget(terminalId);
        if (this.closed) return; // shutting down: DB may already be closed
        // Row goes; item stays so the UI can show the pane as exited until the user removes it.
        // The row going takes its scrollback with it, by the cascade — which is why a shell that
        // exited before a restart restores exactly as it always has, as a pane that is not running.
        try { d.terminals.delete(terminalId); } catch (e) {
          if ((e as { code?: string }).code !== "ERR_INVALID_STATE") throw e;
        }
        d.rpc.broadcast("terminal.exit", { terminalId, exitCode, signal });
      },
    });
    const every = d.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.foreground = new ForegroundWatcher({
      source: {
        name: (id) => this.manager.foregroundName(id),
        argv: (id) => { const tty = this.manager.ttyName(id); return tty ? readForegroundArgv(tty) : Promise.resolve(null); },
      },
      onChange: (terminalId, program) => { if (!this.closed) d.rpc.broadcast("terminal.program", { terminalId, program }); },
      setInterval: every,
    });
    this.flushTimer = every(() => this.flushHistory(), HISTORY_FLUSH_MS);
    // Node keeps the process alive for a pending interval; this one must not be the reason a daemon
    // with nothing to do refuses to exit.
    this.flushTimer.unref?.();
  }

  /** Whether scrollback reaches disk. Read at use rather than cached: a switch flipped in Settings
   *  takes effect on the next flush, with nothing to restart. */
  private get historyEnabled(): boolean {
    const raw = this.d.settings?.get(TERMINALS_HISTORY_KEY);
    return raw === undefined || raw === null ? TERMINALS_HISTORY_DEFAULT : raw === true;
  }

  /** Write every terminal whose buffer changed since its last write to disk, in one transaction. An
   *  idle Realm writes nothing: rewriting every buffer each tick was ~92 KB/s of SSD writes with
   *  nothing happening. A no-op — and a purge is NOT done here — when the setting is off;
   *  `settings.set` owns the purge, because turning it off should not wait for a tick. */
  flushHistory(): void {
    if (this.closed || !this.d.history || !this.historyEnabled) return;
    const ids = this.scrollback.ids();
    for (const id of this.flushed.keys()) if (!ids.includes(id)) this.flushed.delete(id);
    const dirty = ids.filter((id) => this.scrollback.version(id) !== this.flushed.get(id));
    if (dirty.length === 0) return;
    // One commit for the lot. A BEGIN that cannot start (a closed database, another transaction
    // open) must not take the timer down with it: the rows are written one by one, as they were.
    let began = false;
    try { this.d.db.exec("BEGIN"); began = true; } catch { /* written without one */ }
    try {
      for (const id of dirty) {
        const version = this.scrollback.version(id)!;
        const snap = this.scrollback.snapshot(id);
        if (!snap || snap.data === "") { this.flushed.set(id, version); continue; }
        // A terminal whose row is gone has no history row to own: the foreign key would refuse it, and
        // the pane it belonged to is already showing as not running.
        if (!this.d.terminals.get(id)) continue;
        try { this.d.history.put({ terminalId: id, ...snap }); this.flushed.set(id, version); } catch (e) {
          console.error(`[terminals] could not write scrollback for ${id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      if (began) this.d.db.exec("COMMIT");
    }
  }

  /** Turning the setting off. The in-memory buffers stay — they are not what the switch gates — and
   *  everything on disk goes, so the next flush after it is turned back on writes every buffer. */
  purgeHistory(): void {
    this.d.history?.deleteAll();
    this.flushed.clear();
  }

  /** What this client is missing, plus the screen that came before it. See `Scrollback.read`. A pane
   *  reading a terminal is somebody looking at it: a terminal restored but not yet started starts now,
   *  unless the read is a `peek` — a phone following it, which only reads what is there. */
  read(terminalId: string, cursor: ScrollbackCursor | null, o: { peek?: boolean } = {}): ScrollbackRead {
    if (!o.peek) this.wake(terminalId);
    const r = this.scrollback.read(terminalId, cursor);
    if (r) return r;
    // A terminal this service knows nothing about — closed, or never restored. Answering rather than
    // throwing keeps the renderer on one path: a pane that is not running looks the same either way.
    return { runId: "", seq: 0, live: "", truncated: false, running: false, history: null };
  }

  /** The terminal exists and can be used: running, or restored and started on first use. */
  has(terminalId: string): boolean { return this.manager.has(terminalId) || this.dormant.has(terminalId); }

  /** How many restored terminals are waiting to be opened before their shell starts. */
  dormantCount(): number { return this.dormant.size; }

  /**
   * Start a restored terminal's shell, if it has not been started: the first read, keystroke, resize or
   * screen asked of it. Failing to start reads as a terminal that is not running — as a restore that
   * failed at boot always has — and a sandbox refusal leaves the row for the next try. Answers whether
   * it started one now.
   */
  private wake(terminalId: string): boolean {
    const d = this.dormant.get(terminalId);
    if (!d || this.closed) return false;
    this.dormant.delete(terminalId);
    try {
      this.manager.create({ id: terminalId, cwd: d.cwd, shell: d.shell, cols: d.cols, rows: d.rows, env: this.envFor(d.spaceId, d.cwd), wrap: this.wrapFor(d.spaceId) });
      this.foreground.watch(terminalId);
      return true;
    } catch (e) {
      console.error(`[terminals] could not start ${terminalId}: ${e instanceof Error ? e.message : String(e)}`);
      this.scrollback.endRun(terminalId);
      const st = this.status.get(terminalId);
      if (st) this.status.set(terminalId, { ...st, running: false, exitedAt: Date.now() });
      if (!isSandboxRefusal(e)) this.d.terminals.delete(terminalId);
      return false;
    }
  }

  /** Every running terminal's shell, named as its pane is (`resources/attribute.ts`). */
  processes(): { terminalId: string; title: string; pid: number; tty: string | null }[] {
    return this.manager.processes().map((p) => ({ terminalId: p.id, title: this.d.items.findByRefId(p.id)?.title ?? "Terminal", pid: p.pid, tty: p.tty }));
  }

  /** Every terminal started or restored since boot, oldest first, optionally one space's. */
  list(spaceId?: string): TerminalStatus[] {
    const all = [...this.status.values()];
    return spaceId ? all.filter((t) => t.spaceId === spaceId) : all;
  }

  /** What every live terminal is running, for a client that has just connected. */
  programs(): Record<string, TerminalProgram> { return this.foreground.programs(); }

  /**
   * What this terminal is SHOWING — its bytes run through a terminal emulator — rather than the
   * bytes themselves.
   *
   * Null for a terminal with no live ring, which is the same "there is nothing here to read" that
   * `read` answers with a null. Everything about why this is a separate call from `read`, and why
   * it parses on demand rather than on the way in, is in `screen.ts`.
   */
  async screen(terminalId: string, scrollback = 0): Promise<TerminalScreen | null> {
    // A shell started this moment has drawn nothing yet: what the screen shows is its first prompt,
    // once it has gone quiet — not the blank before it.
    if (this.wake(terminalId)) await this.manager.quietFor(terminalId, WOKEN_QUIET_MS, WOKEN_WAIT_MS);
    const read = this.scrollback.read(terminalId, null);
    const size = this.scrollback.size(terminalId);
    if (!read || !size) return null;
    return renderScreen(read.live, { ...size, scrollback });
  }

  /** Resolve once this terminal has been quiet for `quietMs`; false if its pty died first. */
  quiet(terminalId: string, quietMs?: number, timeoutMs?: number): Promise<boolean> {
    this.wake(terminalId);
    return this.manager.quietFor(terminalId, quietMs, timeoutMs);
  }

  /**
   * The environment variables a shell in this cwd is spawned with: its environment's port block
   * (W2), so `pnpm dev` typed into a worktree's terminal lands on that worktree's ports rather than
   * on :3000 alongside two other agents.
   *
   * Looked up by path rather than passed in, so `restoreAll` gives a respawned pty the same block it
   * had before the restart — the block is a column, and nothing here reallocates it. A cwd with no
   * environment (a terminal opened somewhere ad hoc) simply gets nothing extra.
   */
  private envFor(spaceId: string, cwd: string): Record<string, string> {
    const env = this.d.environments.findByPath(spaceId, cwd);
    // `REALM_SANDBOX`/`REALM_SANDBOX_NETWORK` ride along beside the port block. They are a
    // STATEMENT, not a control — nothing reads them back — so that "why did this write fail" has a
    // visible cause in the shell it failed in rather than only in Settings.
    return { ...(env ? portEnv(env) : {}), ...this.d.sandbox?.env(spaceId) };
  }

  /** The Seatbelt wrapper a shell in this space is spawned through, or `undefined` when it has no
   *  sandbox. No `extraWritableRoots`: a terminal's cwd is a directory of the space, and the space's
   *  checkouts are already writable — unlike a session, which can be pointed at a folder Realm has
   *  not catalogued. See `sandboxWrapFor` for why `undefined` and not an identity function. */
  private wrapFor(spaceId: string): SpawnWrap | undefined {
    return sandboxWrapFor(this.d.sandbox, { spaceId });
  }

  /** Boot: bring back every persisted terminal row — its scrollback now, its shell when somebody first
   *  uses it (`wake`). Rows whose cwd vanished are deleted (the item stays, so the UI can show the pane
   *  as not running). Returns ids restored. */
  restoreAll(): string[] {
    const restored: string[] = [];
    for (const row of this.d.terminals.listAll()) {
      if (this.manager.has(row.id) || this.dormant.has(row.id)) continue;
      try {
        if (!existsSync(row.cwd)) throw new Error(`cwd missing: ${row.cwd}`);
        const kept = this.d.history?.get(row.id) ?? null;
        // The size the output was PRINTED at, not a default. A replayed 120-column screen above a
        // fresh 80-column shell is a ragged seam nobody would blame on the pty's default width.
        const cols = kept?.cols ?? 80, rows = kept?.rows ?? 24;
        // Before the shell starts, always: a shell can print its prompt before `create` returns, and a
        // chunk appended to no ring is a chunk that never happened.
        this.scrollback.newRun(row.id, newId(), { cols, rows }, kept ? { data: kept.data, cols: kept.cols, rows: kept.rows } : null);
        this.dormant.set(row.id, { spaceId: row.spaceId, cwd: row.cwd, shell: row.shell, cols, rows });
        // A restored row is an interactive shell whatever it was started as: the command it ran is not
        // stored, and re-running an agent's command because the server restarted would do its work twice.
        this.status.set(row.id, { terminalId: row.id, spaceId: row.spaceId, cwd: row.cwd, command: null, running: true, exitCode: null, signal: null, startedAt: Date.now(), exitedAt: null });
        restored.push(row.id);
      } catch (e) {
        console.error(`[terminals] not restoring ${row.id}: ${e instanceof Error ? e.message : String(e)}`);
        this.scrollback.forget(row.id);
        // A sandbox refusal is TEMPORARY and it is not about this row. `sandbox-exec` gone on this
        // boot, or a posture the user is about to change, would otherwise reach the delete below
        // and take EVERY persisted terminal in every space with it — the whole feature's worst
        // failure mode, and one that looks like data loss rather than like a refusal. So the row
        // stays, un-restored: the pane draws as not running, and the next boot (or the next
        // `terminals.create`) tries again.
        //
        // Narrow on purpose. Everything else — a cwd that no longer exists, a shell that will not
        // start — is a fact about THIS row that will not change by waiting, and keeps the pruning
        // behaviour it has always had.
        if (isSandboxRefusal(e)) continue;
        this.d.terminals.delete(row.id);
      }
    }
    return restored;
  }

  open(p: { spaceId: string; cwd?: string; cols: number; rows: number; command?: string }): { terminalId: string; itemId: string } {
    const space = this.d.spaces.get(p.spaceId); if (!space) throw new NotFoundError("space", p.spaceId);
    const cwd = p.cwd ?? space.folderPath;
    const shell = defaultShell(process.platform, process.env);
    const terminalId = newId();
    this.d.db.exec("BEGIN");
    let itemId: string;
    try {
      this.d.terminals.insert({ id: terminalId, spaceId: p.spaceId, cwd, shell });
      // Auto-title from the cwd basename (U-M1) so several terminals stay tellable-apart; "/" has no
      // basename, so it falls back to the generic label.
      itemId = this.d.items.create({ spaceId: p.spaceId, kind: "terminal", title: basename(cwd) || "Terminal", refId: terminalId }).id;
      // Before `create`, for `restoreAll`'s reason: the shell can print before the call returns.
      this.scrollback.newRun(terminalId, newId(), { cols: p.cols, rows: p.rows }, null);
      // Recorded before the spawn: a command that fails at once exits inside `create`'s first tick, and
      // its exit must find a status to land on.
      this.status.set(terminalId, { terminalId, spaceId: p.spaceId, cwd, command: p.command ?? null, running: true, exitCode: null, signal: null, startedAt: Date.now(), exitedAt: null });
      this.manager.create({ id: terminalId, cwd, cols: p.cols, rows: p.rows, shell, env: this.envFor(p.spaceId, cwd), wrap: this.wrapFor(p.spaceId), command: p.command });
      this.foreground.watch(terminalId);
      this.d.db.exec("COMMIT");
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      this.status.delete(terminalId);
      this.scrollback.forget(terminalId);
      this.foreground.forget(terminalId);
      if (this.manager.has(terminalId)) { try { this.manager.close(terminalId); } catch { /* best effort */ } }
      throw e;
    }
    this.d.rpc.broadcast("items.changed", { spaceId: p.spaceId });
    return { terminalId, itemId };
  }

  /**
   * A pane in the space for a terminal running on another computer (`HostRouter.signIn`). It has an
   * item and no row: there is nothing here to start again after a restart, so it comes back as a pane
   * that is not running, and with no row its output never reaches the history on disk.
   */
  openRemote(p: { spaceId: string; title: string; cols: number; rows: number; command: string; remote: TerminalProcess }): { terminalId: string; itemId: string } {
    if (!this.d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    const terminalId = newId();
    this.scrollback.newRun(terminalId, newId(), { cols: p.cols, rows: p.rows }, null);
    this.status.set(terminalId, { terminalId, spaceId: p.spaceId, cwd: "", command: p.command, running: true, exitCode: null, signal: null, startedAt: Date.now(), exitedAt: null });
    this.manager.create({ id: terminalId, cwd: "", cols: p.cols, rows: p.rows, remote: p.remote });
    const itemId = this.d.items.create({ spaceId: p.spaceId, kind: "terminal", title: p.title, refId: terminalId }).id;
    this.d.rpc.broadcast("items.changed", { spaceId: p.spaceId });
    return { terminalId, itemId };
  }

  /**
   * A terminal that runs one program for its owner and is otherwise nobody's: no row, so a restart
   * does not bring it back as a shell, and no item, so no tab or listing shows it. A session's
   * Native terminal is one — the agent's TUI, which ends with the view. Its owner closes it by id.
   */
  openUnlisted(p: { spaceId: string; cwd: string; cols: number; rows: number; command: string; env: Record<string, string> }): { terminalId: string } {
    const terminalId = newId();
    this.scrollback.newRun(terminalId, newId(), { cols: p.cols, rows: p.rows }, null);
    this.status.set(terminalId, { terminalId, spaceId: p.spaceId, cwd: p.cwd, command: p.command, running: true, exitCode: null, signal: null, startedAt: Date.now(), exitedAt: null });
    try {
      this.manager.create({ id: terminalId, cwd: p.cwd, cols: p.cols, rows: p.rows, env: { ...this.envFor(p.spaceId, p.cwd), ...p.env }, wrap: this.wrapFor(p.spaceId), command: p.command });
    } catch (e) {
      this.status.delete(terminalId);
      this.scrollback.forget(terminalId);
      throw e;
    }
    this.foreground.watch(terminalId);
    return { terminalId };
  }

  write(terminalId: string, data: string): void { this.wake(terminalId); this.manager.write(terminalId, data); }
  /** Type `command` into the terminal once its shell settles. No trailing newline — the user presses Return. */
  prefill(terminalId: string, command: string): Promise<void> { this.wake(terminalId); return this.manager.writeWhenQuiet(terminalId, command); }
  resize(terminalId: string, cols: number, rows: number): void {
    // Not started yet: it starts at this size, rather than at the one it last printed at and resized.
    const d = this.dormant.get(terminalId);
    if (d) { d.cols = cols; d.rows = rows; }
    this.wake(terminalId);
    this.manager.resize(terminalId, cols, rows);
    this.scrollback.resize(terminalId, cols, rows);
  }

  /** Kill the pty (if still alive), delete the row and the item. Throws NOT_FOUND if none of the three exist. */
  close(terminalId: string): void {
    const row = this.d.terminals.get(terminalId);
    const item = this.d.items.findByRefId(terminalId);
    const alive = this.manager.has(terminalId);
    const waiting = this.dormant.delete(terminalId);
    if (!row && !item && !alive && !waiting && !this.status.has(terminalId)) throw new NotFoundError("terminal", terminalId);
    if (alive) this.manager.close(terminalId);
    this.status.delete(terminalId);
    this.scrollback.forget(terminalId);
    this.foreground.forget(terminalId);
    // The cascade takes the history row with the terminals row; this is for the case where the row
    // was already gone (pty exit) and the scrollback outlived it in memory.
    this.d.history?.delete(terminalId);
    this.d.terminals.delete(terminalId);
    if (item) {
      this.d.items.delete(item.id);
      this.d.rpc.broadcast("items.changed", { spaceId: item.spaceId });
    }
  }

  /** Re-home the row when a session terminal rides along with `sessions.moveToSpace`. Row only: the
   *  pty stays exactly as it is, because the session carried its checkout across and the cwd the
   *  shell was spawned at is unchanged. The item half is moved by the caller, inside its transaction. */
  moveToSpace(terminalId: string, spaceId: string): void {
    this.d.terminals.moveToSpace(terminalId, spaceId);
    const d = this.dormant.get(terminalId);
    if (d) d.spaceId = spaceId;
  }

  /** Close every terminal whose row or item belongs to the space (used before space deletion). */
  closeAllInSpace(spaceId: string): void {
    const ids = new Set<string>();
    for (const r of this.d.terminals.listBySpace(spaceId)) ids.add(r.id);
    // Hidden (session-owned) terminals count too — hence listIncludingHidden, not list. Belt and
    // braces today: every LIVE session terminal is already reached through the rows above, and the only
    // caller (spaces.delete) cascades the items anyway. It keeps this method honest to its name.
    for (const it of this.d.items.listIncludingHidden(spaceId)) if (it.kind === "terminal") ids.add(it.refId);
    for (const id of ids) { try { this.close(id); } catch (e) { if (!(e instanceof NotFoundError)) throw e; } }
  }

  /** Shutdown: kill ptys but intentionally keep rows/items (unlike close(), which removes them).
   *  The synchronous flush FIRST — this is the write that makes a clean quit lose nothing, and after
   *  `closed` is set the periodic one refuses. */
  closeAll(): void {
    this.flushHistory();
    this.closed = true;
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    this.foreground.stop();
    this.dormant.clear();
    this.manager.closeAll();
  }
}
