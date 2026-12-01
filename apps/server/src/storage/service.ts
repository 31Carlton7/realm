import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { StorageCleanResult, StorageEntry, StorageItem, StorageKind, StorageReport, WorktreeStatus } from "@realm/contracts";
import { claudeProjectIn } from "../memory/claude-backfill";
import { RpcError } from "../store/rows";
import type { DiskMeasure, DiskQuery, Measurer } from "./measure";

/** A report this young is answered again rather than measured again. */
export const STORAGE_REPORT_TTL_MS = 60_000;
/** How much of a transcript is read to find the folder its session ran in. */
const TRANSCRIPT_HEAD_BYTES = 64 * 1024;

export type StorageWorktree = { id: string; spaceId: string; path: string; branch: string | null };

type Deps = {
  home: string;
  dbPath: string;
  /** realm.db's pages: how many are on the freelist, and their size. */
  dbPages: () => { free: number; pageSize: number };
  /** VACUUM now, whatever the background threshold (`EventRetention.reclaim`). */
  compact: () => { ran: boolean; reason?: string };
  /** An agent is working or waiting on the person: no VACUUM then. */
  busy: () => boolean;
  worktrees: {
    list(): StorageWorktree[];
    /** The checkout a space's worktrees were cut from. */
    primaryOf(spaceId: string): string | null;
    status(id: string): Promise<WorktreeStatus>;
    /** Commits on the worktree's HEAD that no remote has, or null when git cannot say. */
    unpushed(path: string): Promise<number | null>;
    remove(id: string): Promise<void>;
  };
  /** Chromium's user data folder; its `Partitions` hold each browser profile's storage. */
  browserDataDir: string | null;
  /** Each profile's partition (`persist:browser`, `persist:browser-<id>`) and name. */
  partitions: () => { name: string; browserPartition: string }[];
  laya: { uninstallPlan(): { paths: string[]; refused: string | null }; uninstall(): Promise<string[]> } | null;
  /** Claude's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), whose `projects` hold transcripts. */
  claudeDir: string | null;
  /** The folders Realm runs Claude in: each space's own, and each Claude session's. */
  claudeFolders: () => string[];
  /** pnpm's content store, which a worktree's node_modules may be cloned from. */
  pnpmStore: string | null;
  measurer: Measurer;
  now?: () => number;
};

/** One row before it is measured: each entry's question, and the row's own two. */
type Plan = {
  kind: StorageKind;
  path: string | null;
  note: string | null;
  whole: DiskQuery;
  entries: (Omit<StorageEntry, "bytes" | "freedBytes"> & { query: DiskQuery; known?: number })[];
  /** What the cleanup takes all at once; null when it takes nothing, or when its size is known. */
  total: DiskQuery | null;
  knownTotal?: number;
};

/**
 * Settings ▸ Storage: what Realm keeps on disk, the blocks each part really holds, and the cleanups.
 *
 * Every size is a question for the measurer (`measure.ts`): on a Mac, a walk of each file's physical
 * extents, so a worktree whose node_modules is a clone of the main checkout's reads as what deleting
 * it frees rather than as du's full count. What a cleanup frees is asked with `keep`: a worktree's
 * blocks that the other worktrees, the main checkout or pnpm's store also hold are not freed by
 * deleting it, and a backup's blocks still used elsewhere in the home are not either.
 *
 * A cleanup takes only what its row listed and the person confirmed, and checks each entry again
 * first. A worktree with uncommitted files, commits no remote has, or a session in it, is refused,
 * never forced. realm.db is compacted, never deleted. The browser's Service Worker storage is
 * cleared by the app, which owns the live partitions, so it is refused here.
 */
export class StorageService {
  private last: StorageReport | null = null;
  private measuring: { at: number; report: Promise<StorageReport> } | null = null;
  /** Counts cleanups. A measurement started before the latest one describes a disk that is gone. */
  private generation = 0;
  constructor(private readonly d: Deps) {}

  private get now() { return (this.d.now ?? Date.now)(); }

  report(o: { fresh?: boolean } = {}): Promise<StorageReport> {
    const running = this.measuring;
    if (running && running.at === this.generation) return running.report;
    if (!running && !o.fresh && this.last && this.now - this.last.measuredAt < STORAGE_REPORT_TTL_MS) return Promise.resolve(this.last);
    // One started before a cleanup is let finish, and measured again after it.
    const at = this.generation;
    const report = (running ? running.report.catch(() => null) : Promise.resolve(null))
      .then(() => this.measure())
      .then((r) => { if (at === this.generation) this.last = r; return r; })
      .finally(() => { if (this.measuring?.report === report) this.measuring = null; });
    this.measuring = { at, report };
    return report;
  }

  private async measure(): Promise<StorageReport> {
    const plans = (await Promise.all([this.database(), this.worktreesPlan(), this.browser(), this.laya(), this.backups(), this.transcripts()]))
      .filter((p): p is Plan => p !== null);
    const queries: DiskQuery[] = [];
    const ask = (q: DiskQuery) => queries.push(q) - 1;
    const asked = plans.map((p) => ({
      whole: ask(p.whole),
      entries: p.entries.map((e) => (e.known === undefined ? ask(e.query) : -1)),
      total: p.total ? ask(p.total) : -1,
    }));
    const results: DiskMeasure[] = queries.length > 0 ? await this.d.measurer.measure(queries) : [];
    const items: StorageItem[] = plans.map((p, i) => {
      const a = asked[i]!;
      const entries: StorageEntry[] = p.entries.map(({ query: _q, known, ...e }, j) => {
        const r = a.entries[j]! >= 0 ? results[a.entries[j]!]! : null;
        return { ...e, bytes: known ?? r!.physical, freedBytes: known ?? r!.freed };
      });
      return {
        kind: p.kind, path: p.path, note: p.note, entries,
        keep: p.total?.keep ?? [],
        bytes: results[a.whole]!.physical,
        freedBytes: p.knownTotal ?? (a.total >= 0 ? results[a.total]!.freed : 0),
      };
    });
    return { measuredAt: this.now, method: this.d.measurer.method, items };
  }

  /* ---------------------------------- the rows ---------------------------------- */

  private async database(): Promise<Plan> {
    const { free, pageSize } = this.d.dbPages();
    const unused = free * pageSize;
    const keptBecause = unused === 0 ? "No unused pages" : this.d.busy() ? "An agent is working" : null;
    return {
      kind: "database", path: this.d.dbPath, note: null,
      whole: { targets: [this.d.dbPath, `${this.d.dbPath}-wal`], keep: [] },
      entries: [{ id: "free-pages", label: "Unused pages", path: this.d.dbPath, detail: `${free.toLocaleString("en-US")} pages`, keptBecause, keep: [], query: { targets: [], keep: [] }, known: unused }],
      total: null, knownTotal: keptBecause === null ? unused : 0,
    };
  }

  private async worktreesPlan(): Promise<Plan> {
    const root = join(this.d.home, "worktrees");
    const rows = this.d.worktrees.list().filter((w) => existsSync(w.path));
    const known = new Set(rows.map((w) => resolve(w.path)));
    const orphans = folders(root).flatMap((space) => folders(space)).filter((p) => !known.has(resolve(p)));
    const primaries = [...new Set(rows.map((w) => this.d.worktrees.primaryOf(w.spaceId)).filter((p): p is string => p !== null && existsSync(p)))];
    const shared = [...primaries, ...(this.d.pnpmStore && existsSync(this.d.pnpmStore) ? [this.d.pnpmStore] : [])];
    const all = [...rows.map((w) => w.path), ...orphans];
    const reasons = await Promise.all(rows.map((w) => this.worktreeKept(w)));
    const entries: Plan["entries"] = [
      ...rows.map((w, i) => {
        const keep = [...all.filter((p) => p !== w.path), ...shared];
        return { id: w.id, label: w.branch ?? w.path.split(sep).pop()!, path: w.path, detail: null, keptBecause: reasons[i]!, keep, query: { targets: [w.path], keep } };
      }),
      ...orphans.map((p) => {
        const keep = [...all.filter((x) => x !== p), ...shared];
        return { id: p, label: p.split(sep).pop()!, path: p, detail: null, keptBecause: "Realm has no record of it", keep, query: { targets: [p], keep } };
      }),
    ];
    const taken = entries.filter((e) => e.keptBecause === null).map((e) => e.path);
    return {
      kind: "worktrees", path: root, note: null,
      whole: { targets: [root], keep: [] },
      entries,
      total: taken.length > 0 ? { targets: taken, keep: [...all.filter((p) => !taken.includes(p)), ...shared] } : null,
    };
  }

  /** Why a worktree stays, or null when removing it loses nothing. */
  private async worktreeKept(w: StorageWorktree): Promise<string | null> {
    let st: WorktreeStatus;
    try { st = await this.d.worktrees.status(w.id); } catch (e) { return e instanceof Error ? e.message : String(e); }
    if (!st.present) return "Already gone from disk";
    if (st.blockedBy === "ENVIRONMENT_IN_USE") return "A session still uses it";
    if (!st.removable) return "Realm did not create it";
    const unpushed = await this.d.worktrees.unpushed(w.path);
    const parts: string[] = [];
    if (st.dirtyFiles > 0) parts.push(st.dirtyFiles === 1 ? "1 uncommitted file" : `${st.dirtyFiles} uncommitted files`);
    const commits = Math.max(st.unpushedCommits, unpushed ?? 0);
    if (commits > 0) parts.push(commits === 1 ? "1 unpushed commit" : `${commits} unpushed commits`);
    if (unpushed === null && parts.length === 0) return "Git could not say whether it is pushed";
    return parts.length > 0 ? `Has ${parts.join(" and ")}` : null;
  }

  private async browser(): Promise<Plan | null> {
    if (!this.d.browserDataDir) return null;
    const root = join(this.d.browserDataDir, "Partitions");
    if (!existsSync(root)) return null;
    const profiles = this.d.partitions();
    const entries: Plan["entries"] = folders(root).filter((p) => existsSync(join(p, "Service Worker"))).map((p) => {
      const name = p.split(sep).pop()!;
      const profile = profiles.find((x) => partitionFolder(x.browserPartition) === name.toLowerCase());
      const sw = join(p, "Service Worker");
      return { id: name, label: profile?.name ?? name, path: sw, detail: profile?.browserPartition ?? null, keptBecause: profile ? null : "No profile uses it", keep: [], query: { targets: [sw], keep: [] } };
    });
    const taken = entries.filter((e) => e.keptBecause === null).map((e) => e.path);
    return {
      kind: "browser", path: root, note: null,
      whole: { targets: [root], keep: [] },
      entries,
      total: taken.length > 0 ? { targets: taken, keep: [] } : null,
    };
  }

  private async laya(): Promise<Plan | null> {
    if (!this.d.laya) return null;
    const dir = join(this.d.home, "laya");
    if (!existsSync(dir)) return null;
    const plan = this.d.laya.uninstallPlan();
    return {
      kind: "laya", path: dir, note: null,
      whole: { targets: [dir], keep: [] },
      entries: plan.paths.map((p) => ({ id: p, label: p.split(sep).pop()!, path: p, detail: null, keptBecause: plan.refused, keep: [], query: { targets: [p], keep: [] } })),
      total: plan.paths.length > 0 && plan.refused === null ? { targets: plan.paths, keep: [] } : null,
    };
  }

  private async backups(): Promise<Plan | null> {
    const root = join(this.d.home, "backups");
    if (!existsSync(root)) return null;
    // Blocks a backup still shares with the home it was taken from stay when it goes.
    const home = children(this.d.home).filter((p) => p !== root);
    const all = children(root);
    return {
      kind: "backups", path: root, note: null,
      whole: { targets: [root], keep: [] },
      entries: all.map((p) => {
        const keep = [...all.filter((x) => x !== p), ...home];
        return { id: p, label: p.split(sep).pop()!, path: p, detail: null, keptBecause: null, keep, query: { targets: [p], keep } };
      }),
      total: all.length > 0 ? { targets: all, keep: home } : null,
    };
  }

  private async transcripts(): Promise<Plan | null> {
    if (!this.d.claudeDir) return null;
    const root = join(this.d.claudeDir, "projects");
    if (!existsSync(root)) return null;
    const gone = this.goneWorktreeTranscripts(root);
    const ours = [...new Set([...this.realmTranscripts(root), ...gone.map((g) => g.folder)])];
    return {
      kind: "transcripts", path: root,
      note: "Only the transcripts of worktrees Realm has removed. Realm keeps its own copy of every session.",
      whole: { targets: ours, keep: [] },
      entries: gone.map(({ folder, cwd }) => ({ id: folder, label: cwd.split(sep).pop()!, path: folder, detail: cwd, keptBecause: null, keep: [], query: { targets: [folder], keep: [] } })),
      total: gone.length > 0 ? { targets: gone.map((g) => g.folder), keep: [] } : null,
    };
  }

  /** Claude's project folders for where Realm runs it: under its worktrees, a space's folder, or a
   *  session's. The rest of `projects` is the person's own Claude Code, which Realm does not count. */
  private realmTranscripts(root: string): string[] {
    const where = { paths: this.d.claudeFolders(), roots: [join(this.d.home, "worktrees")] };
    return folders(root).filter((f) => claudeProjectIn(basename(f), where));
  }

  /** Claude's project folders whose sessions ran in a worktree under this home that is gone now. The
   *  folder name is a lossy spelling of the path, so the path is read from a transcript instead. */
  private goneWorktreeTranscripts(root: string): { folder: string; cwd: string }[] {
    const worktrees = join(this.d.home, "worktrees") + sep;
    return folders(root).flatMap((folder) => {
      const cwd = transcriptCwd(folder);
      return cwd && resolve(cwd).startsWith(worktrees) && !existsSync(cwd) ? [{ folder, cwd }] : [];
    });
  }

  /* --------------------------------- the cleanups --------------------------------- */

  async clean(kind: StorageKind, ids: string[]): Promise<StorageCleanResult> {
    const out: StorageCleanResult = { cleaned: [], refused: [] };
    const refuse = (id: string, reason: string) => { out.refused.push({ id, reason }); };
    try {
      if (kind === "browser") { for (const id of ids) refuse(id, "Browser data is cleared by the app"); return out; }
      if (kind === "database") {
        if (!ids.includes("free-pages")) return out;
        if (this.d.busy()) { refuse("free-pages", "An agent is working"); return out; }
        const r = this.d.compact();
        if (r.ran) out.cleaned.push("free-pages"); else refuse("free-pages", r.reason ?? "realm.db was not compacted");
        return out;
      }
      if (kind === "worktrees") {
        const rows = new Map(this.d.worktrees.list().map((w) => [w.id, w]));
        for (const id of ids) {
          const w = rows.get(id);
          if (!w) { refuse(id, "Realm has no record of it"); continue; }
          const kept = await this.worktreeKept(w);
          if (kept) { refuse(id, kept); continue; }
          try { await this.d.worktrees.remove(id); out.cleaned.push(id); } catch (e) { refuse(id, e instanceof Error ? e.message : String(e)); }
        }
        return out;
      }
      if (kind === "laya") {
        if (!this.d.laya) { for (const id of ids) refuse(id, "Laya is not installed here"); return out; }
        const deleted = await this.d.laya.uninstall();
        out.cleaned.push(...deleted);
        return out;
      }
      const root = kind === "backups" ? join(this.d.home, "backups") : this.d.claudeDir ? join(this.d.claudeDir, "projects") : null;
      if (!root) { for (const id of ids) refuse(id, "Nothing to delete here"); return out; }
      const eligible = new Set(kind === "backups" ? children(root) : this.goneWorktreeTranscripts(root).map((g) => g.folder));
      for (const id of ids) {
        // Only a direct child of the row's own folder that the row still lists, never a path elsewhere.
        if (dirname(resolve(id)) !== resolve(root) || !eligible.has(id)) { refuse(id, "Not in this list any more"); continue; }
        rmSync(id, { recursive: true, force: true });
        out.cleaned.push(id);
      }
      return out;
    } catch (e) {
      throw e instanceof RpcError ? e : new RpcError("STORAGE_CLEAN_FAILED", e instanceof Error ? e.message : String(e));
    } finally {
      this.last = null;
      this.generation++;
    }
  }
}

/** `persist:browser-01M…` → `browser-01m…`: the folder Chromium keeps a partition in. */
export const partitionFolder = (partition: string): string => partition.replace(/^persist:/, "").toLowerCase();

function children(dir: string): string[] {
  try { return readdirSync(dir).filter((n) => n !== ".DS_Store").map((n) => join(dir, n)); } catch { return []; }
}

function folders(dir: string): string[] {
  return children(dir).filter((p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } });
}

/** The `cwd` the newest transcript in a Claude project folder recorded, from its first 64 KB. */
export function transcriptCwd(folder: string): string | null {
  const newest = children(folder).filter((p) => p.endsWith(".jsonl"))
    .map((p) => { try { return { p, t: statSync(p).mtimeMs }; } catch { return null; } })
    .filter((x): x is { p: string; t: number } => x !== null)
    .sort((a, b) => b.t - a.t)[0];
  if (!newest) return null;
  const buf = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
  let n = 0;
  try { const fd = openSync(newest.p, "r"); try { n = readSync(fd, buf, 0, buf.length, 0); } finally { closeSync(fd); } } catch { return null; }
  const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.subarray(0, n).toString("utf8"));
  if (!m) return null;
  try { return JSON.parse(`"${m[1]}"`) as string; } catch { return null; }
}
