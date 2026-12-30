import { watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isTempArtifact, readIfExists } from "./files";

/** Coalescing window for the burst of events a single save produces. */
const DEBOUNCE_MS = 40;
/** How long after a directory watch opens or closes to look again at the files still open. */
const RESCAN_MS = 100;

/** What a file's stat says about it, or null when it cannot be stat'ed. Any write changes ctime. */
const statOf = (abs: string): Promise<string | null> =>
  stat(abs, { bigint: true }).then((s) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`, () => null);

/**
 * Watches the documents a pane has open and reports real content changes.
 *
 * **Directories, not files.** Every watch is bound to a file's parent directory and filtered by name.
 * Watching the file itself is the obvious implementation, and on macOS it survives more than you would
 * expect — `fs.watch` is path-based here, so even an atomic temp-file-plus-rename save still reports
 * (measured, 2026-09-01; the first version of this comment claimed otherwise and was wrong).
 *
 * What a file-bound watcher does NOT survive is the path going away and coming back: after a delete,
 * it reports the deletion and then stays permanently silent, including for every edit made after the
 * file is recreated. That is not an exotic case here. `git checkout` of a branch without the file,
 * `git stash`, an agent that removes and rewrites rather than edits in place, and the pane's own
 * stale-tab rescue save all produce exactly that sequence — and the failure is silent: the pane keeps
 * showing a document it will never again hear about. A directory-bound watch keeps reporting across
 * the whole cycle, which is the reason this one is written the way it is.
 *
 * **Content hashes, not mtimes.** An event only becomes a change if the file's hash differs from the
 * last hash this watcher knows about. mtime comparison is the tempting alternative and is wrong twice
 * over: HFS+/APFS timestamps and a fast agent write can land in the same tick (so a real change is
 * swallowed), and touching a file without editing it reports a change that never happened.
 *
 * **The known-hash rule.** `known` tracks the last content this watcher has OBSERVED OR WRITTEN, and is
 * updated on both. Tracking only the last *write* would be the subtle bug: after Realm saves H, an
 * agent writes X, and then the agent writes H back, a write-only filter still holds H, suppresses the
 * final event, and leaves the pane displaying X over a file that says H. That divergence is silent and
 * permanent, and `documents.write`'s baseHash guard would then reject the user's next save with a
 * conflict they cannot explain.
 */
export class DocumentWatcher {
  private dirs = new Map<string, { w: FSWatcher; files: Set<string> }>();
  private known = new Map<string, string | null>();
  private timers = new Map<string, NodeJS.Timeout>();
  /** The stat each open file had when last looked at, so `rescan` reads only files whose stat moved. */
  private stats = new Map<string, string | null>();
  private rescanTimer: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(
    private onChange: (abs: string, hash: string | null) => void,
    private debounceMs: number = DEBOUNCE_MS,
    private rescanMs: number = RESCAN_MS,
  ) {}

  /** Idempotent. Records the file's current content so the first event compares against something. */
  async watch(abs: string): Promise<void> {
    if (this.closed) return;
    const dir = dirname(abs);
    let entry = this.dirs.get(dir);
    if (!entry) {
      // A directory that cannot be watched (deleted worktree, permissions) must not throw into the
      // caller's save path — the pane keeps working, it just stops hearing about outside edits.
      let w: FSWatcher;
      try {
        w = watch(dir, { persistent: false });
      } catch { return; }
      w.on("error", () => this.dropDir(dir));
      entry = { w, files: new Set() };
      this.dirs.set(dir, entry);
      w.on("change", (_e, name) => { if (name) this.onDirEvent(dir, name.toString()); });
      this.rescanSoon();
    }
    entry.files.add(abs);
    // Stat before the content is read, so a write between the two still shows as a changed stat.
    if (!this.stats.has(abs)) this.stats.set(abs, await statOf(abs));
    // A file this cannot read — an image past the editor's ceiling — is watched with nothing known
    // about it rather than refused: opening it is only looking at it, and `settle` already says
    // nothing about a file it cannot read.
    if (!this.known.has(abs)) this.known.set(abs, (await readIfExists(abs).catch(() => null))?.hash ?? null);
  }

  /** Stop watching one file, tearing the directory watcher down once nothing in it is open. */
  unwatch(abs: string): void {
    const dir = dirname(abs);
    const entry = this.dirs.get(dir);
    if (entry) {
      entry.files.delete(abs);
      if (entry.files.size === 0) this.dropDir(dir);
    }
    this.known.delete(abs);
    this.stats.delete(abs);
    const t = this.timers.get(abs);
    if (t) { clearTimeout(t); this.timers.delete(abs); }
  }

  /**
   * Record content Realm itself just wrote, so the resulting filesystem event is recognised as an echo
   * rather than reported as somebody else's edit. Without this the pane reloads itself on every
   * autosave — at best a cursor jump mid-sentence, at worst a fight with the user's own typing.
   */
  noteWrite(abs: string, hash: string | null): void {
    this.known.set(abs, hash);
  }

  close(): void {
    this.closed = true;
    for (const dir of [...this.dirs.keys()]) this.dropDir(dir);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    clearTimeout(this.rescanTimer);
    this.known.clear();
    this.stats.clear();
  }

  private dropDir(dir: string): void {
    const entry = this.dirs.get(dir);
    if (!entry) return;
    entry.w.close();
    this.dirs.delete(dir);
    this.rescanSoon();
  }

  /**
   * Look again at every open file shortly after a directory watch opens or closes. On macOS every
   * `fs.watch` in the process shares one FSEvents stream, which libuv restarts when a watch is added or
   * removed, and a write that lands within about 15 ms before the restart is never reported (on GitHub's
   * macOS runners, 37 of 640 writes were lost when a watch opened or closed just after them, none of 320
   * otherwise). A burst of opens and closes gets one look, after the last of them.
   *
   * The look is a stat, not a read: a file whose stat moved goes through the same debounce and hash
   * comparison as an event, so Realm's own save, whose `noteWrite` follows the write, is still an echo.
   * A change that keeps the inode, size, mtime and ctime all the same is invisible to it.
   */
  private rescanSoon(): void {
    if (this.closed) return;
    clearTimeout(this.rescanTimer);
    this.rescanTimer = setTimeout(() => { void this.rescan(); }, this.rescanMs);
  }

  private async rescan(): Promise<void> {
    this.rescanTimer = undefined;
    const open = [...this.dirs.values()].flatMap((e) => [...e.files]);
    const now = await Promise.all(open.map(async (abs) => [abs, await statOf(abs)] as const));
    for (const [abs, seen] of now) {
      // `stats` loses a file on unwatch and everything on close, so this skips files closed meanwhile.
      if (!this.stats.has(abs) || this.stats.get(abs) === seen) continue;
      this.stats.set(abs, seen);
      this.settleSoon(abs);
    }
  }

  private onDirEvent(dir: string, name: string): void {
    if (isTempArtifact(name)) return; // our own atomic-save churn
    const abs = join(dir, name);
    if (!this.dirs.get(dir)?.files.has(abs)) return; // a file in this directory nobody has open
    this.settleSoon(abs);
  }

  private settleSoon(abs: string): void {
    const existing = this.timers.get(abs);
    if (existing) clearTimeout(existing);
    this.timers.set(abs, setTimeout(() => { void this.settle(abs); }, this.debounceMs));
  }

  private async settle(abs: string): Promise<void> {
    this.timers.delete(abs);
    if (this.closed) return;
    const known = this.known.get(abs);
    let hash: string | null;
    try { hash = (await readIfExists(abs))?.hash ?? null; } catch { return; } // unreadable (too large, races) — say nothing
    // Re-check after the await: the file may have been closed while we were reading it.
    if (!this.known.has(abs)) return;
    // Realm saved while this was reading, so what it read may be the text from before: look again.
    if (this.known.get(abs) !== known) { this.settleSoon(abs); return; }
    if (known === hash) return; // no real content change — echo, touch, or a no-op save
    this.known.set(abs, hash);
    this.onChange(abs, hash);
  }
}
