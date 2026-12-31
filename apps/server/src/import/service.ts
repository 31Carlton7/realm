import { cpSync, existsSync, mkdirSync, readdirSync, rmdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { setImmediate } from "node:timers/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  IMPORTED_SPACE_NAME, ImportSourceSchema, SkillIdSchema, newId, sessionEvent, withImportedMemory,
  type ImportMatch, type ImportNewSpace, type ImportRefileCandidate, type ImportRefileResult, type Session, type ImportMemoryCandidate, type ImportOutcome, type ImportResult, type ImportScan,
  type ImportSessionCandidate, type ImportSource, type ImportSkillCandidate, type ImportSourceReport,
  type SessionImportProgress, type SessionImportStatus, type Space,
} from "@realm/contracts";
import type { Db } from "../db/database";
import type { RpcServer } from "../rpc/server";
import type { EnvironmentsStore } from "../store/environments";
import type { ItemsStore } from "../store/items";
import type { ProfilesStore } from "../store/profiles";
import type { ProjectsStore } from "../store/projects";
import type { SessionEventsStore, SessionsStore } from "../store/sessions";
import type { SettingsStore } from "../store/settings";
import type { SpacesStore } from "../store/spaces";
import type { MemoryService } from "../memory/service";
import { skillsRoot } from "../skills/service";
import { RpcError } from "../store/rows";
import { findClaudeMemories, findSessions, findSkills, loadTranscript, readText, type FoundSession } from "./discover";
import { matchSpace, type MatchWorld } from "./match";
import { findMcpServers, type FoundMcpServer } from "./mcp-servers";
import { resolveProject } from "./project";
import { pickFolder } from "../workspace/spaces";
import type { PreparedEvent } from "../store/event-payload";
import { builtReader, scanTranscripts, streamImport } from "./reader";
import { defaultRoots, isScratchPath, type ImportRoots } from "./sources";
import { firstMessage, type InitialMeta, type ParsedTranscript, type TranscriptMeta } from "./transcript";

// Older imports recorded a file path because an archive has no provider link on its session row.
const IMPORTED_KEYS = "import.sources";
export const IMPORTED_SESSION_PREFIX = "import.session:";
const importedSessionKey = (agentKind: string, id: string) => IMPORTED_SESSION_PREFIX + JSON.stringify([agentKind, id]);

const quoteIdentifier = (value: string): string => `"${value.replaceAll('"', '""')}"`;

function hasSpaceReferences(db: Db, spaceId: string): boolean {
  // Cascading and nullable foreign keys can lose user state just as easily as a restrictive key can block deletion.
  const references = db.prepare(`
    SELECT schema.name AS table_name, fk."from" AS column_name
      FROM sqlite_schema schema, pragma_foreign_key_list(schema.name) fk
     WHERE schema.type = 'table' AND fk."table" = 'spaces'
       AND schema.name != 'session_import_spaces'
  `).all() as { table_name: string; column_name: string }[];
  // History and MCP scope IDs are deliberately stored without foreign keys.
  references.push({ table_name: "ships", column_name: "space_id" }, { table_name: "mcp_servers", column_name: "scope_space_id" });
  return references.some(({ table_name, column_name }) =>
    db.prepare(`SELECT 1 FROM ${quoteIdentifier(table_name)} WHERE ${quoteIdentifier(column_name)} = ? LIMIT 1`).get(spaceId) !== undefined);
}

function discardImportSpace(db: Db, id: string): void {
  db.exec("BEGIN");
  try {
    const row = db.prepare(`
      SELECT s.folder_path FROM session_import_spaces i JOIN spaces s ON s.id = i.space_id
       WHERE i.space_id = ? AND i.updated_at = s.updated_at
    `).get(id) as { folder_path: string } | undefined;
    if (row && !hasSpaceReferences(db, id)) {
      let removed = true;
      try { rmdirSync(row.folder_path); } catch (error) {
        removed = (error as NodeJS.ErrnoException).code === "ENOENT";
      }
      if (removed) db.prepare("DELETE FROM spaces WHERE id = ?").run(id);
    }
    db.prepare("DELETE FROM session_import_spaces WHERE space_id = ?").run(id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function recoverSessionImports(db: Db, sessions: SessionsStore): void {
  sessions.purgeImporting();
  const spaces = db.prepare("SELECT space_id FROM session_import_spaces").all() as { space_id: string }[];
  for (const { space_id } of spaces) discardImportSpace(db, space_id);
}

function projectCwd(cwd: string): string | null {
  return isAbsolute(cwd) && !cwd.includes("\0") ? resolve(cwd) : null;
}

/** A session in the middle of something, which a move would pull out from under its agent. */
const BUSY: ReadonlySet<Session["status"]> = new Set(["running", "waiting_permission", "moving"]);

function directoryExists(cwd: string | null): boolean {
  if (cwd === null) return false;
  try { return statSync(cwd).isDirectory(); } catch { return false; }
}

type SessionImportJob = {
  status: SessionImportStatus;
  abort: AbortController;
  work: Promise<void>;
};

type StagedSession = {
  index: number;
  sessionId: string;
  spaceId: string;
  initSeq: number;
  lastSeq: number;
  initial: InitialMeta;
  createdSpace: Space | null;
  settingKey: string;
};

/** A Markdown link to a file in the same folder, `[Title](fact.md)` or `(./fact.md)`; group 1 is the file. */
const SIBLING_LINK = /\]\(\.?\/?([A-Za-z0-9._-]+\.md)\)/g;
const siblingLinks = (text: string): string[] => [...text.matchAll(SIBLING_LINK)].map((m) => m[1]!);

/** What `apply` was asked to bring in. Every entry is a `key` from a scan plus, for the two kinds
 *  that live in a space, the space the user settled on — so a preview the user re-targeted is
 *  honoured, and `apply` never re-runs the matcher behind their back. */
export type ImportSelection = {
  sessions: { key: string; spaceId: string | null; profileId: string | null; newSpace?: ImportNewSpace | null }[];
  memories: { key: string; spaceId: string | null; profileId: string | null }[];
  skills: string[];
};

export type ImportDeps = {
  home: string;
  /** For the per-session transaction below — the stores share this connection. */
  db: Db;
  rpc: RpcServer;
  spaces: SpacesStore;
  profiles: ProfilesStore;
  projects: ProjectsStore;
  environments: EnvironmentsStore;
  sessions: SessionsStore;
  events: SessionEventsStore;
  items: ItemsStore;
  settings: SettingsStore;
  memory: MemoryService;
  /** `SessionService.moveToSpace`, which carries a session's item and tabs with it and tells both spaces. */
  moveSession: (id: string, spaceId: string, place?: { checkoutAt: string | null }) => void;
  /** Overridable as a unit so tests read a fixture tree — never the developer's own `~/.claude`. */
  roots?: ImportRoots;
  /** The user's home folder, which decides what counts as a container rather than a project. */
  userHome?: string;
  now?: () => number;
  /** The worker a scan or import reads transcripts on (`reader.ts`); null reads them on this thread. */
  reader?: URL | null;
  /** Override batch thresholds in tests so multi-batch writes run on small fixtures. */
  importBatch?: { batchEvents?: number; batchBytes?: number };
};

/**
 * Bringing the agent CLIs' own history into Realm — transcripts, memory folders and skills.
 *
 * Discovery is read-only. Settings applies an explicit selection. Onboarding starts a background
 * job that discovers and imports the available sessions.
 *
 * The other invariant, stated in the contract and enforced here: the agents' directories are opened
 * read-only and never written, moved or cleaned up. Everything produced lands in Realm's database or
 * under Realm's own home.
 */
export class ImportService {
  private readonly roots: ImportRoots;
  private readonly now: () => number;
  private readonly userHome: string;
  private readonly reader: URL | null;
  private readonly importBatch?: { batchEvents?: number; batchBytes?: number };
  private sessionImport: SessionImportJob | null = null;
  private closing = false;
  /** Stops every scan still reading when the server closes. */
  private readonly stopping = new AbortController();

  constructor(private d: ImportDeps) {
    this.roots = d.roots ?? defaultRoots();
    this.now = d.now ?? Date.now;
    this.userHome = d.userHome ?? homedir();
    this.reader = d.reader === undefined ? builtReader() : d.reader;
    this.importBatch = d.importBatch;
  }

  /** Brings over every source's sessions, or only the `sources` asked for. The progress names all three
   *  either way; a source left out is never read and stays at nothing to do. */
  startSessionImport(profileId?: string, sources?: readonly ImportSource[]): SessionImportProgress {
    if (this.closing) throw new RpcError("DAEMON_DRAINING", "Realm is shutting down");
    if (this.sessionImport && isActive(this.sessionImport.status)) return importProgress(this.sessionImport.status);

    const profile = profileId ? this.d.profiles.get(profileId) : this.d.profiles.list()[0];
    if (!profile) throw new RpcError("NOT_FOUND", "No profile for imported sessions");
    const status: SessionImportStatus = {
      jobId: newId(),
      phase: "scanning",
      sources: ImportSourceSchema.options.map((source) => ({
        source, available: existsSync(this.roots[source]), total: 0, done: 0, imported: 0,
        unreadable: 0, skipped: 0, failed: 0,
      })),
      projects: [], imported: 0, projectsImported: 0, error: null, latest: null,
    };
    const abort = new AbortController();
    const asked = new Set(sources ?? ImportSourceSchema.options);
    const work = setImmediate().then(() => this.runSessionImport(profile.id, asked, status, abort.signal));
    this.sessionImport = { status, abort, work };
    const progress = importProgress(status);
    this.d.rpc.broadcast("import.sessions.progress", progress);
    return progress;
  }

  /** The MCP servers the other tools are set up with, user-level and in this space's project folders.
   *  Carries secret values; see `FoundMcpServer`. */
  findMcpServers(spaceId: string): FoundMcpServer[] {
    return findMcpServers(this.roots, this.d.projects.list(spaceId).map((p) => p.rootPath));
  }

  sessionImportStatus(): SessionImportStatus | null {
    return this.sessionImport ? structuredClone(this.sessionImport.status) : null;
  }

  cancelSessionImport(jobId: string): boolean {
    const job = this.sessionImport;
    if (!job || job.status.jobId !== jobId || !isActive(job.status)) return false;
    job.abort.abort();
    return true;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.stopping.abort();
    this.sessionImport?.abort.abort();
    await this.sessionImport?.work;
  }

  private async runSessionImport(profileId: string, asked: ReadonlySet<ImportSource>, status: SessionImportStatus, signal: AbortSignal): Promise<void> {
    const publish = () => this.d.rpc.broadcast("import.sessions.progress", importProgress(status));
    const touchedSpaces = new Set<string>();
    const importedProjects = new Set<string>();
    let createdSpace = false;
    let staged: StagedSession | null = null;
    try {
      signal.throwIfAborted();
      const { sessions, unreadable } = await this.scanSessions(this.world(), { signal, matchByName: false, sources: asked });
      const pending = sessions.filter(bringable);
      const projects = new Map<string | null, number>();
      const sources = new Map(status.sources.map((s) => [s.source, s]));
      for (const session of pending) {
        const cwd = projectCwd(session.cwd);
        projects.set(cwd, (projects.get(cwd) ?? 0) + 1);
        sources.get(session.source)!.total++;
      }
      for (const source of status.sources) source.unreadable = asked.has(source.source) ? unreadable[source.source] : 0;
      status.projects = [...projects].map(([cwd, sessions]) => ({ cwd, sessions }));
      status.phase = "importing";
      publish();

      const legacyKeys = this.importedKeys();
      const now = this.now();
      const plan: { source: SessionImportStatus["sources"][number]; candidate: ImportSessionCandidate }[] = [];
      for (const source of status.sources) {
        for (const candidate of pending.filter((s) => s.source === source.source)) {
          plan.push({ source, candidate });
        }
      }

      const recordOutcome = (
        entry: { source: SessionImportStatus["sources"][number]; candidate: ImportSessionCandidate },
        outcome: ImportOutcome,
        createdFolder?: string,
      ) => {
        entry.source.done++;
        entry.source[outcome.state]++;
        if (outcome.state === "imported") {
          createdSpace ||= createdFolder !== undefined;
          status.imported++;
          const latest = outcome.refId ? this.newer(status.latest ?? null, outcome.refId) : null;
          if (latest) status.latest = latest;
          const cwd = projectCwd(entry.candidate.cwd);
          if (cwd !== null) importedProjects.add(cwd);
          status.projectsImported = importedProjects.size;
        } else if (createdFolder !== undefined) {
          // SQLite rolled back the space row. Remove its folder only if it is still empty.
          try { rmdirSync(createdFolder); } catch { /* already gone or no longer empty */ }
        }
        publish();
      };

      const foundList: FoundSession[] = plan.map(({ candidate }) => ({
        key: candidate.key, source: candidate.source, agentKind: candidate.agentKind, path: candidate.path,
      }));
      let failedIndex = -1;

      for await (const { index, chunk } of streamImport(this.reader, { sessions: foundList, now, ...this.importBatch }, signal)) {
        await setImmediate(undefined, { signal });
        const entry = plan[index]!;
        if (failedIndex === index) continue;

        if (chunk.kind === "unreadable") {
          recordOutcome(entry, { key: entry.candidate.key, state: "skipped", refId: null, detail: "could not be read" });
          continue;
        }

        if (chunk.kind === "complete") {
          const { candidate } = entry;
          const cwd = projectCwd(candidate.cwd);
          let createdFolder: string | undefined;
          const outcome = this.importPreparedSession(candidate, chunk.meta, chunk.events, now, legacyKeys, touchedSpaces, () => {
            const target = this.sessionImportSpace(profileId, cwd, candidate.match.spaceId);
            if (target.created) createdFolder = target.space.folderPath;
            return target.space;
          }, candidate);
          recordOutcome(entry, outcome, createdFolder);
          continue;
        }

        if (chunk.kind === "batch") {
          try {
            if (chunk.first) {
              const { candidate } = entry;
              if (legacyKeys.has(candidate.key)) {
                failedIndex = index;
                recordOutcome(entry, { key: candidate.key, state: "skipped", refId: null, detail: "already imported" });
                continue;
              }
              staged = this.beginStagedSession(index, profileId, candidate, chunk.initial, chunk.events, now);
            } else if (staged && staged.index === index) {
              staged.lastSeq = this.appendStagedBatch(staged.sessionId, chunk.events, staged.lastSeq);
            }
          } catch (e) {
            if (staged && staged.index === index) {
              this.abortStagedSession(staged);
              staged = null;
            }
            failedIndex = index;
            recordOutcome(entry, { key: entry.candidate.key, state: "failed", refId: null, detail: e instanceof Error ? e.message : String(e) });
          }
          continue;
        }

        if (!staged || staged.index !== index) continue;
        const current = staged;
        staged = null;
        const { candidate } = entry;
        if (!chunk.meta) {
          this.abortStagedSession(current);
          recordOutcome(entry, { key: candidate.key, state: "skipped", refId: null, detail: "could not be read" });
          continue;
        }
        if (candidate.providerSessionId !== chunk.meta.providerSessionId || candidate.cwd !== chunk.meta.cwd) {
          this.abortStagedSession(current);
          recordOutcome(entry, { key: candidate.key, state: "skipped", refId: null, detail: "session changed since discovery" });
          continue;
        }
        const importedKey = importedSessionKey(candidate.agentKind, chunk.meta.providerSessionId);
        if (this.d.settings.has(importedKey) || this.d.sessions.hasProviderSession(candidate.agentKind, chunk.meta.providerSessionId)) {
          this.abortStagedSession(current);
          recordOutcome(entry, { key: candidate.key, state: "skipped", refId: null, detail: "already imported" });
          continue;
        }
        try {
          const imported = this.finishStagedSession(current, chunk.meta, chunk.events, importedKey, now);
          touchedSpaces.add(imported.spaceId);
          recordOutcome(entry, { key: candidate.key, state: "imported", refId: imported.id, detail: imported.detail }, current.createdSpace?.folderPath);
        } catch (e) {
          this.abortStagedSession(current);
          recordOutcome(entry, { key: candidate.key, state: "failed", refId: null, detail: e instanceof Error ? e.message : String(e) });
        }
      }
      status.phase = "completed";
    } catch (error) {
      status.phase = signal.aborted ? "cancelled" : "failed";
      if (!signal.aborted) {
        status.error = "Could not finish importing sessions";
        console.error("[realm-server] session import failed", error);
      }
    } finally {
      if (staged) {
        try { this.abortStagedSession(staged); } catch { /* best-effort cleanup */ }
        staged = null;
      }
      this.broadcastSessionChanges(createdSpace, touchedSpaces);
      publish();
    }
  }

  /** The session just brought over, when its conversation happened after `than`'s; else null. */
  private newer(than: SessionImportProgress["latest"], sessionId: string): NonNullable<SessionImportProgress["latest"]> | null {
    const session = this.d.sessions.get(sessionId);
    if (!session) return null;
    const at = this.d.events.lastTs(sessionId) ?? session.updatedAt;
    if (than && than.at >= at) return null;
    return { sessionId, spaceId: session.spaceId, title: session.title, at };
  }

  private sessionImportSpace(profileId: string, cwd: string | null, matchedId: string | null, bind = true) {
    const settingKey = `import.project:${JSON.stringify([profileId, cwd])}`;
    const savedId = this.d.settings.get(settingKey);
    const existing = (typeof savedId === "string" ? this.d.spaces.get(savedId) : null)
      ?? (matchedId ? this.d.spaces.get(matchedId) : null)
      ?? (cwd === null ? this.d.spaces.list(profileId).find((s) => s.name === IMPORTED_SPACE_NAME) : null);
    if (existing) return { space: existing, created: false, settingKey };

    const name = cwd === null ? IMPORTED_SPACE_NAME : basename(cwd) || cwd;
    const space = this.d.spaces.create({ profileId, name, icon: "folder" });
    // An archive runs in the primary environment, so its original cwd needs its own binding.
    if (bind) this.d.settings.set(settingKey, space.id);
    return { space, created: true, settingKey };
  }

  private broadcastSessionChanges(createdSpace: boolean, touchedSpaces: Set<string>): void {
    if (createdSpace) this.d.rpc.broadcast("spaces.changed", {});
    for (const spaceId of touchedSpaces) this.d.rpc.broadcast("items.changed", { spaceId });
  }

  // ---------------------------------------------------------------- scan

  async scan(): Promise<ImportScan> {
    const world = this.world();
    const { sessions, unreadable } = await this.scanSessions(world);
    const memories: ImportMemoryCandidate[] = findClaudeMemories(this.roots).map((m) => {
      // A slug whose directory no longer exists cannot be decoded against the filesystem, but it
      // still SPELLS the original path. Matching on the dashes-as-slashes reading recovers the
      // profile ("…-Desktop-Home-School-SP26-EE-451" is School's, whatever became of the folder),
      // and it is safe for the space rules too: those compare resolved real paths, which a
      // reconstructed one cannot collide with, leaving only the directory-name rule — which is
      // reading the same words a human would.
      const match = matchSpace(m.cwd || m.slug.replace(/-/g, "/"), world);
      return {
        key: m.key, source: "claude" as const, path: m.path, cwd: m.cwd, files: m.files, bytes: m.bytes,
        imported: match.spaceId !== null && existsSync(this.memoryDestination(match.spaceId, m.path)),
        match,
      };
    });
    memories.sort((a, b) => b.files - a.files);

    // One row per skill ID, not per copy: the same `frontend-design` sits in four agents' folders,
    // and offering it four times would be four ways to import one directory. Origins are collected so
    // the row can say where it was seen; the first is what gets copied.
    const byId = new Map<string, ImportSkillCandidate>();
    for (const s of findSkills(this.roots)) {
      if (!SkillIdSchema.safeParse(s.id).success) continue;
      const existing = byId.get(s.id);
      if (existing) { if (!existing.origins.includes(s.origin)) existing.origins.push(s.origin); continue; }
      byId.set(s.id, {
        key: s.id, origins: [s.origin], path: s.path, name: s.name, description: s.description,
        imported: existsSync(join(skillsRoot(this.d.home), s.id)),
      });
    }
    const skills = [...byId.values()].sort((a, b) => a.key.localeCompare(b.key));

    const report = (source: "claude" | "codex" | "cursor", root: string, note: string | null): ImportSourceReport => {
      const mine = sessions.filter((s) => s.source === source);
      const dupes = mine.filter((s) => s.duplicate).length;
      return {
        source, root, available: existsSync(root),
        // The count that matters is CONVERSATIONS, not files — a source whose 241 files are 71
        // threads should say 71, with the difference named rather than left to be discovered.
        sessions: mine.length - dupes,
        pending: mine.filter(bringable).length,
        unreadable: unreadable[source],
        note: dupes === 0 ? note
          : [note, `${mine.length} files hold ${mine.length - dupes} conversations: this CLI rewrites a whole thread each time it is resumed, so only the fullest copy of each is offered.`]
            .filter((x): x is string => Boolean(x)).join(" "),
      };
    };
    return {
      sessions, memories, skills,
      sources: [
        report("claude", this.roots.claude, null),
        report("codex", this.roots.codex, null),
        report("cursor", this.roots.cursor,
          "Cursor stores no per-message timestamps, so imported Cursor turns are stamped in order from the session's creation time."),
      ],
    };
  }

  private async scanSessions(world: MatchWorld, { signal, matchByName = true, sources }: {
    signal?: AbortSignal; matchByName?: boolean; sources?: ReadonlySet<ImportSource>;
  } = {}) {
    const now = this.now();
    // Every provider session id already in the database, read ONCE: the dedup question is asked of
    // every one of ~1100 candidates, and a query each would be 1100 round trips to answer something
    // a single set answers exactly.
    const known = this.d.sessions.providerSessionIds();
    const legacyKeys = this.importedKeys();

    const sessions: ImportSessionCandidate[] = [];
    const matches = new Map<string, ImportMatch>();
    const projects = new Map<string, ReturnType<typeof resolveProject>>();
    const unreadable = { claude: 0, codex: 0, cursor: 0 };
    const scanned = scanTranscripts(this.reader, { roots: this.roots, sources: sources && [...sources], now }, signal ?? this.stopping.signal);
    for await (const { found: f, summary: t } of scanned) {
      // A turn of the event loop between transcripts, so the matching below never runs as one long block.
      await setImmediate(undefined, { signal });
      if (!t) { unreadable[f.source]++; continue; }
      const cwd = projectCwd(t.cwd);
      const matchPath = cwd ?? "";
      const project = projects.has(matchPath) ? projects.get(matchPath)! : this.projectOf(matchPath);
      projects.set(matchPath, project);
      const match = matches.get(matchPath) ?? this.matchSession(matchPath, project, world, matchByName);
      matches.set(matchPath, match);
      sessions.push({
        key: f.key, source: f.source, agentKind: f.agentKind,
        providerSessionId: t.providerSessionId, path: f.path, cwd: t.cwd,
        cwdExists: directoryExists(cwd),
        title: t.title || "Untitled session",
        messages: t.messages, startedAt: t.startedAt, updatedAt: t.updatedAt,
        fromRealm: t.fromRealm, scratch: isScratchPath(t.cwd),
        imported: known.get(f.agentKind)?.has(t.providerSessionId) === true
          || legacyKeys.has(f.key)
          || this.d.settings.has(importedSessionKey(f.agentKind, t.providerSessionId)),
        duplicate: false, // decided below, once every candidate sharing an id can be compared
        match,
        project: project && { root: project.root, name: project.name, git: project.git, nested: project.nested },
      });
    }
    markDuplicates(sessions);
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);

    return { sessions, unreadable };
  }

  /** A scratch folder is temporary wherever it sits, so it has no project to file under; nor does a
   *  folder no space may work in (an agent's settings, `~/Library`), since its sessions are placed there. */
  private projectOf(cwd: string): ReturnType<typeof resolveProject> {
    if (isScratchPath(cwd)) return null;
    const project = resolveProject(cwd, this.userHome);
    const usable = (dir: string) => !("error" in pickFolder({ userHome: this.userHome, realmHome: this.d.home }, dir));
    return project && usable(project.root) && usable(project.nearest) ? project : null;
  }

  /**
   * The space a session belongs to: by its own folder first, with the bounded walk `matchSpace`
   * explains, then by its project's folders. A worktree or a deleted subfolder reaches its repo's
   * space through the project, which is resolved from evidence in the path and in `.git`, not by
   * walking further up. So the project's folders match at zero hops: one level above a repo is a
   * folder of repos, which is no evidence about this one.
   */
  private matchSession(cwd: string, project: ReturnType<typeof resolveProject>, world: MatchWorld, matchByName: boolean): ImportMatch {
    const own = matchSpace(cwd, world, matchByName);
    if (own.spaceId || !project) return own;
    for (const dir of [project.nested, project.root]) {
      if (!dir) continue;
      const m = matchSpace(dir, world, matchByName, 0);
      if (m.spaceId) return m;
    }
    return own;
  }

  /** The live rows the matcher reasons over. Rebuilt per scan — a cached world would answer with
   *  spaces the user deleted while the preview was open.
   *
   *  A catch-all's checkouts are left out: they record where its sessions ran, not that the folders
   *  belong to it, and as evidence they would file every later session from those folders there. */
  private world(): MatchWorld {
    const spaces = this.d.spaces.listAll();
    return {
      spaces, profiles: this.d.profiles.list(),
      environments: spaces.filter((s) => s.name !== IMPORTED_SPACE_NAME).flatMap((s) => this.d.environments.list(s.id)),
      projects: spaces.flatMap((s) => this.d.projects.list(s.id)),
    };
  }

  // --------------------------------------------------------------- apply

  /**
   * A new space per project folder, made the first time a session asks for it, working in that folder
   * (its first project and a checkout there). One of the profile's spaces that already has this folder
   * as a project is reused, so applying twice cannot make the space twice.
   */
  private projectSpaces(created: ImportResult["spacesCreated"]): (profileId: string, want: ImportNewSpace) => Space {
    const made = new Map<string, Space>();
    return (profileId, want) => {
      if (!this.d.profiles.get(profileId)) throw new RpcError("NOT_FOUND", `profile ${profileId} no longer exists`);
      const picked = pickFolder({ userHome: this.userHome, realmHome: this.d.home }, want.root);
      if ("error" in picked) throw new RpcError("IMPORT_BAD_FOLDER", picked.error);
      const key = JSON.stringify([profileId, picked.path]);
      const cached = made.get(key);
      if (cached && this.d.spaces.get(cached.id)) return cached;
      const existing = this.d.spaces.list(profileId).find((s) => this.d.projects.list(s.id).some((p) => p.rootPath === picked.path));
      if (existing) { made.set(key, existing); return existing; }
      const space = this.d.spaces.create({ profileId, name: want.name.trim(), icon: "folder" });
      this.d.projects.create({ spaceId: space.id, name: basename(picked.path) || picked.path, rootPath: picked.path, defaultBranch: "main" });
      this.d.environments.ensureAt(space.id, picked.path, "checkout");
      created.push({ id: space.id, profileId, name: space.name });
      made.set(key, space);
      return space;
    };
  }

  apply(selection: ImportSelection): ImportResult {
    const now = this.now();
    const created: ImportResult["spacesCreated"] = [];
    // Catch-all spaces are made at most once per profile per apply, and reused within it — two
    // homeless sessions from the same profile must land in one "Imported" space, not two.
    const fallbacks = new Map<string, Space>();
    const ensureFallback = (profileId: string): Space => {
      const cached = fallbacks.get(profileId);
      if (cached && this.d.spaces.get(cached.id)) return cached;
      const existing = this.d.spaces.list(profileId).find((s) => s.name === IMPORTED_SPACE_NAME);
      const space = existing ?? this.d.spaces.create({ profileId, name: IMPORTED_SPACE_NAME, icon: "folder" });
      if (!existing) created.push({ id: space.id, profileId, name: space.name });
      fallbacks.set(profileId, space);
      return space;
    };
    const ensureProjectSpace = this.projectSpaces(created);
    const target = (spaceId: string | null, profileId: string | null, newSpace?: ImportNewSpace | null): Space => {
      if (newSpace) {
        if (!profileId) throw new RpcError("IMPORT_NO_TARGET", "a new space needs a profile to go in");
        return ensureProjectSpace(profileId, newSpace);
      }
      if (spaceId) {
        const s = this.d.spaces.get(spaceId);
        if (!s) throw new RpcError("NOT_FOUND", `space ${spaceId} no longer exists`);
        return s;
      }
      if (profileId) {
        if (!this.d.profiles.get(profileId)) throw new RpcError("NOT_FOUND", `profile ${profileId} no longer exists`);
        return ensureFallback(profileId);
      }
      throw new RpcError("IMPORT_NO_TARGET", "this candidate has no space and no profile to fall back to");
    };

    // The on-disk index, built ONCE for the whole apply. Re-deriving it per selected session would
    // re-`readdir` every project directory for each of ~150 imports, which is the same answer many
    // hundreds of times over.
    const index = new Map(findSessions(this.roots).map((f) => [f.key, f]));
    const legacyKeys = this.importedKeys();
    const touchedSpaces = new Set<string>(), touchedMemory = new Set<string>();
    const sessions = selection.sessions.map((sel): ImportOutcome => {
      const found = index.get(sel.key);
      if (!found) return { key: sel.key, state: "skipped", refId: null, detail: "no longer on disk" };
      return this.importSession(found, now, legacyKeys, touchedSpaces, () => target(sel.spaceId, sel.profileId, sel.newSpace));
    });
    const memories = selection.memories.map((sel) => this.importMemory(sel, target, touchedMemory));
    const skills = selection.skills.map((id) => this.importSkill(id));

    // Broadcast once, after everything: an import of 150 sessions must not make the renderer refetch
    // its item list 150 times.
    const spacesCreated = created.filter(({ id }) => this.d.spaces.get(id) !== null);
    this.broadcastSessionChanges(spacesCreated.length > 0, touchedSpaces);
    for (const spaceId of touchedMemory) this.d.rpc.broadcast("memory.changed", { spaceId });
    // A new library entry changes every space's skill list, because an imported skill is written with
    // no scope and so reaches all of them.
    if (skills.some((s) => s.state === "imported")) for (const s of this.d.spaces.listAll()) this.d.rpc.broadcast("skills.changed", { spaceId: s.id });

    return { sessions, memories, skills, spacesCreated };
  }

  // --------------------------------------------------------------- re-file

  /**
   * The imported sessions sitting in one space — the catch-all an earlier import filled, under
   * whatever name the user has since given it — each with where it ran and where it would go: the same
   * project grouping and matching a fresh import gets. A read.
   */
  async refileScan(spaceId: string): Promise<{ sessions: ImportRefileCandidate[] }> {
    const from = this.d.spaces.get(spaceId);
    if (!from) throw new RpcError("NOT_FOUND", `space ${spaceId} no longer exists`);
    // Its own checkouts say where its sessions ran, not that those folders are its.
    const world = this.world();
    world.environments = world.environments.filter((e) => e.spaceId !== spaceId);
    const sessions = (await this.refileOrigins([from])).map(({ session, space, cwd, found }): ImportRefileCandidate => {
      const project = cwd === null ? null : this.projectOf(cwd);
      const matched = cwd === null ? null : this.matchSession(cwd, project, world, true);
      // Its space's profile is where it already is: the path's guess at a profile is not asked.
      const match = matched?.spaceId && matched.spaceId !== spaceId && this.d.spaces.get(matched.spaceId)?.name !== IMPORTED_SPACE_NAME ? matched
        : { spaceId: null, fallbackProfileId: space.profileId, reason: "fallback" as const, evidence: null };
      return {
        key: session.id, title: session.title, agentKind: session.agentKind, cwd, cwdExists: directoryExists(cwd), found,
        // When the conversation happened, which the import stamped on its events; the row's own times are the import's.
        spaceId: space.id, updatedAt: this.d.events.lastTs(session.id) ?? session.updatedAt, match,
        project: project && { root: project.root, name: project.name, git: project.git, nested: project.nested },
      };
    });
    return { sessions };
  }

  /**
   * Move the sessions the user filed out of their catch-all. A session sent to a space goes there; one
   * sent to a new space goes to the space made in its project's folder (once per folder); one sent
   * back to a catch-all stays. Its id, events and transcript are untouched: only its space changes, and
   * its checkout, which becomes where it ran, or its project's nearest folder still on disk.
   */
  async refileApply(selection: { sessions: { key: string; spaceId: string | null; newSpace: ImportNewSpace | null }[] }): Promise<ImportRefileResult> {
    const created: ImportResult["spacesCreated"] = [];
    const ensureProjectSpace = this.projectSpaces(created);
    const wanted = new Set(selection.sessions.map((s) => s.key));
    const from = new Map<string, Space>();
    for (const id of wanted) {
      const space = this.d.spaces.get(this.d.sessions.get(id)?.spaceId ?? "");
      if (space) from.set(space.id, space);
    }
    const origins = new Map((await this.refileOrigins([...from.values()], wanted)).map((o) => [o.session.id, o]));
    const sessions = selection.sessions.map((sel): ImportOutcome => {
      const o = origins.get(sel.key);
      if (!o) return { key: sel.key, state: "skipped", refId: null, detail: "not an imported session" };
      try {
        const to = sel.newSpace ? ensureProjectSpace(o.space.profileId, sel.newSpace) : sel.spaceId ? this.d.spaces.get(sel.spaceId) : null;
        if (sel.spaceId && !to) throw new RpcError("NOT_FOUND", `space ${sel.spaceId} no longer exists`);
        if (!to || to.id === o.space.id || to.name === IMPORTED_SPACE_NAME) return { key: sel.key, state: "skipped", refId: o.session.id, detail: `stays in ${o.space.name}` };
        if (BUSY.has(o.session.status)) return { key: sel.key, state: "skipped", refId: o.session.id, detail: "it is running; sort it once it stops" };
        // One the user has carried on with in Realm keeps the checkout it works in now.
        const place = o.cwd === null ? null : directoryExists(o.cwd) ? o.cwd : this.projectOf(o.cwd)?.nearest ?? null;
        this.d.moveSession(o.session.id, to.id, o.continued ? undefined : { checkoutAt: place });
        return { key: sel.key, state: "imported", refId: o.session.id, detail: `moved to ${to.name}` };
      } catch (e) {
        return { key: sel.key, state: "failed", refId: o.session.id, detail: e instanceof Error ? e.message : String(e) };
      }
    });
    const spacesCreated = created.filter(({ id }) => this.d.spaces.get(id) !== null);
    if (spacesCreated.length > 0) this.d.rpc.broadcast("spaces.changed", {});
    return { sessions, spacesCreated };
  }

  /**
   * Where each imported session in `spaces` ran, from the best record there is: the `init` event an import
   * now writes first; else the checkout it was given, which an import did while the folder was there;
   * else the CLI's own transcript on disk, by provider id or, for an archive with none, by its first
   * message. Transcripts are read only when a session needs them, once for all of them.
   */
  private async refileOrigins(spaces: readonly Space[], only?: ReadonlySet<string>): Promise<{ session: Session; space: Space; cwd: string | null; found: ImportRefileCandidate["found"]; continued: boolean }[]> {
    const out: { session: Session; space: Space; cwd: string | null; found: ImportRefileCandidate["found"]; continued: boolean }[] = [];
    const unknown: { session: Session; space: Space; continued: boolean }[] = [];
    // A space's own folder is where Realm put a session it had nowhere better for, not where it ran.
    const spaceFolders = new Set(this.d.spaces.listAll().map((s) => resolve(s.folderPath)));
    for (const space of spaces) {
      for (const session of this.d.sessions.list(space.id)) {
        // Only what an import brought in: a session the user ran here is where they put it.
        if (session.dispatchedBy?.kind !== "import" || (only && !only.has(session.id))) continue;
        // The import writes its `init` before the conversation. An agent writes one each time Realm
        // starts the session, at wherever it then runs: evidence the user has carried on with it here,
        // and no evidence of where it began.
        const opening = this.d.events.listOfTypes(session.id, ["init", "user_message"], { afterSeq: 0, limit: 1 })[0]?.event;
        const imported = opening?.type === "init" ? opening : null;
        const inits = this.d.events.listOfTypes(session.id, ["init"], { afterSeq: 0, limit: 2 }).length;
        const env = this.d.environments.get(session.environmentId);
        const continued = inits > (imported ? 1 : 0) || env?.kind === "worktree";
        const fromInit = imported ? projectCwd(imported.payload.cwd) : null;
        if (fromInit) { out.push({ session, space, cwd: fromInit, found: "init", continued }); continue; }
        if (env?.kind === "checkout" && !spaceFolders.has(resolve(env.path))) { out.push({ session, space, cwd: env.path, found: "checkout", continued }); continue; }
        unknown.push({ session, space, continued });
      }
    }
    if (unknown.length === 0) return out;

    // Keys are per agent: two CLIs can share an id or a first message without sharing a conversation.
    // A first message that opens conversations in two folders says nothing, so it is dropped.
    const byId = new Map<string, string>(), byFirst = new Map<string, string | null>();
    for await (const { found: f, summary: t } of scanTranscripts(this.reader, { roots: this.roots, now: this.now() }, this.stopping.signal)) {
      await setImmediate();
      const cwd = t && projectCwd(t.cwd);
      if (!t || !cwd) continue;
      byId.set(JSON.stringify([f.agentKind, t.providerSessionId]), cwd);
      const first = t.firstMessage;
      if (first === null) continue;
      const key = JSON.stringify([f.agentKind, first]);
      byFirst.set(key, byFirst.has(key) && byFirst.get(key) !== cwd ? null : cwd);
    }
    for (const { session, space, continued } of unknown) {
      const ev = this.d.events.listOfTypes(session.id, ["user_message"], { afterSeq: 0, limit: 1 })[0]?.event;
      const first = firstMessage(ev ? [ev] : []);
      const cwd = (session.providerSessionId && byId.get(JSON.stringify([session.agentKind, session.providerSessionId])))
        || (first !== null ? byFirst.get(JSON.stringify([session.agentKind, first])) : null) || null;
      out.push({ session, space, cwd, found: cwd ? "transcript" : null, continued });
    }
    return out;
  }

  /**
   * One transcript → one session row, its sidebar item, and its events.
   *
   * `providerSessionId` is carried over ONLY when the recorded cwd still exists, which is what makes
   * an imported session resumable: `SessionService.ensureLive` passes it to the adapter as `resume`,
   * so the next message continues the real CLI conversation with its own context intact. Where the
   * directory is gone, resuming would fail inside the CLI with nothing Realm could say about it, so
   * the link is left off and the session imports as history — the difference the preview showed as
   * `cwdExists`.
   */
  private importSession(
    found: FoundSession,
    now: number,
    legacyKeys: Set<string>,
    touchedSpaces: Set<string>,
    target: () => Space,
    candidate?: ImportSessionCandidate,
  ): ImportOutcome {
    const out = (state: ImportOutcome["state"], detail: string, refId: string | null = null): ImportOutcome => ({ key: found.key, state, refId, detail });
    if (legacyKeys.has(found.key)) return out("skipped", "already imported");
    const t = loadTranscript(found, now);
    if (!t) return out("skipped", "could not be read");
    if (candidate && (candidate.providerSessionId !== t.providerSessionId || candidate.cwd !== t.cwd)) {
      return out("skipped", "session changed since discovery");
    }
    const importedKey = importedSessionKey(found.agentKind, t.providerSessionId);
    if (this.d.settings.has(importedKey) || this.d.sessions.hasProviderSession(found.agentKind, t.providerSessionId)) {
      return out("skipped", "already imported");
    }
    try {
      const imported = this.writeSession(found, t, importedKey, target);
      touchedSpaces.add(imported.spaceId);
      return out("imported", imported.detail, imported.id);
    } catch (e) {
      return out("failed", e instanceof Error ? e.message : String(e));
    }
  }

  private writeSession(found: FoundSession, t: ParsedTranscript, importedKey: string, target: () => Space) {
    const cwd = projectCwd(t.cwd);
    const checkout = directoryExists(cwd) ? cwd : null;
    // A folder that is gone is stood in for by the nearest folder of its project that is not, so the
    // session still says which project it ran in rather than taking the destination's own folder.
    const place = checkout ?? (cwd === null ? null : this.projectOf(cwd)?.nearest ?? null);
    const title = clipTitle(t.title || "Imported session");
    this.d.db.exec("BEGIN");
    try {
      const space = target();
      // An existing checkout belongs to the user. Realm only registers it in the database.
      const env = place ? this.d.environments.ensureAt(space.id, place, "checkout") : this.d.environments.ensurePrimary(space.id);
      const session = this.d.sessions.create({
        spaceId: space.id, projectId: null, agentKind: found.agentKind,
        model: t.model, effort: null, permissionMode: "default", environmentId: env.id, title,
        // Recorded as the row's origin so the Tasks lens and any later audit can tell an imported
        // conversation from one that happened in Realm. No parent session: nothing dispatched it.
        dispatchedBy: { kind: "import", sessionId: null },
      });
      // The CLI's own handshake, recorded first: the exact folder the conversation ran in and its id
      // there. It is the one record of the original path once that folder is gone.
      let lastSeq = this.d.events.append(session.id, sessionEvent("init", {
        providerSessionId: t.providerSessionId, model: t.model ?? "", tools: [], cwd: t.cwd,
      }, t.startedAt || this.now())).seq;
      for (const ev of t.events) lastSeq = this.d.events.append(session.id, ev).seq;
      this.d.sessions.update({
        id: session.id, lastEventSeq: lastSeq,
        providerSessionId: checkout ? t.providerSessionId : null,
        // `ended` rather than `idle`: the conversation is over as far as Realm is concerned. A resume
        // is still one message away — `ensureLive` does not consult status — but the sidebar must not
        // present a year-old transcript as a session sitting there waiting.
        status: "ended",
      });
      this.d.items.create({ spaceId: space.id, kind: "session", title, refId: session.id });
      this.d.settings.set(importedKey, true);
      this.d.db.exec("COMMIT");
      return {
        id: session.id, spaceId: space.id,
        detail: checkout ? `${t.messages} messages, resumable` : `${t.messages} messages, archive (cwd is gone)`,
      };
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      throw e;
    }
  }

  private importPreparedSession(
    found: FoundSession,
    meta: TranscriptMeta,
    events: readonly PreparedEvent[],
    now: number,
    legacyKeys: Set<string>,
    touchedSpaces: Set<string>,
    target: () => Space,
    candidate?: ImportSessionCandidate,
  ): ImportOutcome {
    const out = (state: ImportOutcome["state"], detail: string, refId: string | null = null): ImportOutcome => ({ key: found.key, state, refId, detail });
    if (legacyKeys.has(found.key)) return out("skipped", "already imported");
    if (candidate && (candidate.providerSessionId !== meta.providerSessionId || candidate.cwd !== meta.cwd)) {
      return out("skipped", "session changed since discovery");
    }
    const importedKey = importedSessionKey(found.agentKind, meta.providerSessionId);
    if (this.d.settings.has(importedKey) || this.d.sessions.hasProviderSession(found.agentKind, meta.providerSessionId)) {
      return out("skipped", "already imported");
    }
    try {
      const imported = this.writePreparedSession(found, meta, events, importedKey, target, now);
      touchedSpaces.add(imported.spaceId);
      return out("imported", imported.detail, imported.id);
    } catch (e) {
      return out("failed", e instanceof Error ? e.message : String(e));
    }
  }

  private writePreparedSession(
    found: FoundSession,
    meta: TranscriptMeta,
    events: readonly PreparedEvent[],
    importedKey: string,
    target: () => Space,
    now: number,
  ) {
    const cwd = projectCwd(meta.cwd);
    const checkout = directoryExists(cwd) ? cwd : null;
    const place = checkout ?? (cwd === null ? null : this.projectOf(cwd)?.nearest ?? null);
    const title = clipTitle(meta.title || "Imported session");
    this.d.db.exec("BEGIN");
    try {
      const space = target();
      const env = place ? this.d.environments.ensureAt(space.id, place, "checkout") : this.d.environments.ensurePrimary(space.id);
      const session = this.d.sessions.create({
        spaceId: space.id, projectId: null, agentKind: found.agentKind,
        model: meta.model, effort: null, permissionMode: "default", environmentId: env.id, title,
        dispatchedBy: { kind: "import", sessionId: null },
      });
      let lastSeq = this.d.events.append(session.id, sessionEvent("init", {
        providerSessionId: meta.providerSessionId, model: meta.model ?? "", tools: [], cwd: meta.cwd,
      }, meta.startedAt || now)).seq;
      for (const ev of events) lastSeq = this.d.events.appendPrepared(session.id, ev);
      this.d.sessions.update({
        id: session.id, lastEventSeq: lastSeq,
        providerSessionId: checkout ? meta.providerSessionId : null,
        status: "ended",
      });
      this.d.items.create({ spaceId: space.id, kind: "session", title, refId: session.id });
      this.d.settings.set(importedKey, true);
      this.d.db.exec("COMMIT");
      return {
        id: session.id, spaceId: space.id,
        detail: checkout ? `${meta.messages} messages, resumable` : `${meta.messages} messages, archive (cwd is gone)`,
      };
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Start a multi-batch session hidden under `status = 'importing'` so commits stay bounded without
   *  exposing a partial session to live queries. */
  private beginStagedSession(
    index: number,
    profileId: string,
    candidate: ImportSessionCandidate,
    initial: InitialMeta,
    events: readonly PreparedEvent[],
    now: number,
  ): StagedSession {
    const cwd = projectCwd(candidate.cwd);
    let createdSpace: StagedSession["createdSpace"] = null;
    this.d.db.exec("BEGIN");
    try {
      const target = this.sessionImportSpace(profileId, cwd, candidate.match.spaceId, false);
      if (target.created) {
        createdSpace = target.space;
        this.d.db.prepare("INSERT INTO session_import_spaces (space_id, updated_at) VALUES (?, ?)")
          .run(createdSpace.id, createdSpace.updatedAt);
      }
      // The checkout and its import binding belong to the published session. Staging only needs a space.
      const sessionId = this.d.sessions.createImporting({
        spaceId: target.space.id, agentKind: candidate.agentKind, model: initial.model,
        title: clipTitle(candidate.title || "Imported session"),
      });
      const initSeq = this.d.events.append(sessionId, sessionEvent("init", {
        providerSessionId: initial.providerSessionId, model: initial.model ?? "", tools: [], cwd: initial.cwd,
      }, initial.startedAt || now)).seq;
      let lastSeq = initSeq;
      for (const ev of events) lastSeq = this.d.events.appendPrepared(sessionId, ev);
      this.d.db.exec("COMMIT");
      return { index, sessionId, spaceId: target.space.id, initSeq, lastSeq, initial, createdSpace, settingKey: target.settingKey };
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      if (createdSpace) {
        try { rmdirSync(createdSpace.folderPath); } catch { /* already gone or no longer empty */ }
      }
      throw e;
    }
  }

  private appendStagedBatch(sessionId: string, events: readonly PreparedEvent[], lastSeq: number): number {
    if (events.length === 0) return lastSeq;
    this.d.db.exec("BEGIN");
    try {
      let seq = lastSeq;
      for (const ev of events) seq = this.d.events.appendPrepared(sessionId, ev);
      this.d.db.exec("COMMIT");
      return seq;
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      throw e;
    }
  }

  private finishStagedSession(
    staged: StagedSession,
    meta: TranscriptMeta,
    events: readonly PreparedEvent[],
    importedKey: string,
    now: number,
  ) {
    const cwd = projectCwd(meta.cwd);
    const checkout = directoryExists(cwd) ? cwd : null;
    const place = checkout ?? (cwd === null ? null : this.projectOf(cwd)?.nearest ?? null);
    const title = clipTitle(meta.title || "Imported session");
    this.d.db.exec("BEGIN");
    try {
      const env = place ? this.d.environments.ensureAt(staged.spaceId, place, "checkout") : this.d.environments.ensurePrimary(staged.spaceId);
      let lastSeq = staged.lastSeq;
      for (const ev of events) lastSeq = this.d.events.appendPrepared(staged.sessionId, ev);
      const initChanged = meta.providerSessionId !== staged.initial.providerSessionId
        || meta.cwd !== staged.initial.cwd
        || (meta.model ?? "") !== (staged.initial.model ?? "")
        || (meta.startedAt || now) !== (staged.initial.startedAt || now);
      if (initChanged) {
        this.d.events.updateInit(staged.initSeq, sessionEvent("init", {
          providerSessionId: meta.providerSessionId, model: meta.model ?? "", tools: [], cwd: meta.cwd,
        }, meta.startedAt || now));
      }
      this.d.sessions.finishImporting({
        id: staged.sessionId, spaceId: staged.spaceId, environmentId: env.id,
        providerSessionId: checkout ? meta.providerSessionId : null,
        lastEventSeq: lastSeq, title, model: meta.model,
      });
      this.d.items.create({ spaceId: staged.spaceId, kind: "session", title, refId: staged.sessionId });
      if (staged.createdSpace) {
        const binding = this.d.settings.get(staged.settingKey);
        if (typeof binding !== "string" || !this.d.spaces.get(binding)) {
          this.d.settings.set(staged.settingKey, staged.spaceId);
        }
        this.d.db.prepare("DELETE FROM session_import_spaces WHERE space_id = ?").run(staged.spaceId);
      }
      this.d.settings.set(importedKey, true);
      this.d.db.exec("COMMIT");
      return {
        id: staged.sessionId, spaceId: staged.spaceId,
        detail: checkout ? `${meta.messages} messages, resumable` : `${meta.messages} messages, archive (cwd is gone)`,
      };
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      throw e;
    }
  }

  private abortStagedSession(staged: StagedSession): void {
    this.d.db.exec("BEGIN");
    try {
      this.d.sessions.abortImporting(staged.sessionId);
      this.d.db.exec("COMMIT");
    } catch (e) {
      this.d.db.exec("ROLLBACK");
      throw e;
    }
    if (staged.createdSpace) discardImportSpace(this.d.db, staged.createdSpace.id);
  }

  /**
   * One project memory folder → files under Realm's home, plus an index in the space's memory doc.
   *
   * Not inlined: the largest of these folders is 712k characters against a `MEMORY_DOC_MAX` of 100k,
   * so a doc-shaped import would silently drop most of it. Copying the facts and injecting the index
   * keeps all of it AND mirrors how the source system works — the index rides in context, a fact is
   * read when it is relevant.
   */
  private importMemory(sel: { key: string; spaceId: string | null; profileId: string | null }, target: (s: string | null, p: string | null) => Space, touched: Set<string>): ImportOutcome {
    const out = (state: ImportOutcome["state"], detail: string, refId: string | null = null): ImportOutcome => ({ key: sel.key, state, refId, detail });
    if (!existsSync(sel.key)) return out("skipped", "no longer on disk");
    let space: Space;
    try { space = target(sel.spaceId, sel.profileId); }
    catch (e) { return out("failed", e instanceof Error ? e.message : String(e)); }

    const dest = this.memoryDestination(space.id, sel.key);
    let copied = 0;
    try {
      mkdirSync(dest, { recursive: true });
      for (const f of readdirSync(sel.key, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".md")) continue;
        cpSync(join(sel.key, f.name), join(dest, f.name));
        copied++;
      }
    } catch (e) { return out("failed", e instanceof Error ? e.message : String(e)); }

    const block = this.memoryIndexBlock(space.id);
    const doc = withImportedMemory(this.d.memory.readDoc(space.id), block);
    this.d.memory.set(space.id, doc);
    touched.add(space.id);
    return out("imported", `${copied} files copied to ${dest}`, space.id);
  }

  /** `<realmHome>/memory/imported/<spaceId>/<source folder name>` — under Realm's own home, beside
   *  the space memory documents, and namespaced by the SOURCE project so two projects importing into
   *  one space cannot overwrite each other's facts. */
  private memoryDestination(spaceId: string, sourceDir: string): string {
    // The source directory is always `<slug>/memory`, so its own basename says nothing; the slug
    // above it is the identity.
    const slug = basename(sourceDir) === "memory" ? basename(join(sourceDir, "..")) : basename(sourceDir);
    return join(this.d.home, "memory", "imported", spaceId, slug.replace(/^-+/, "") || "project");
  }

  /**
   * The fenced block written into a space's memory document: every imported folder's own `MEMORY.md`
   * index, with each link rewritten to the absolute path of the copied file.
   *
   * Rebuilt from what is on disk rather than appended to, so importing a second project into the same
   * space produces one block listing both — and re-importing produces the same block rather than a
   * duplicate (`withImportedMemory` replaces between the markers).
   */
  private memoryIndexBlock(spaceId: string): string {
    const base = join(this.d.home, "memory", "imported", spaceId);
    const parts: string[] = [];
    let projects: string[] = [];
    try { projects = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); }
    catch { return ""; }
    for (const p of projects) {
      const dir = join(base, p);
      const index = readText(join(dir, "MEMORY.md"));
      const files = readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md").sort();
      if (files.length === 0) continue;
      // An index line whose every link ARCHIVE.md also links was archived once and left behind in the
      // index. The archive's own line still leads to it, so the copy stays out of context.
      const archived = new Set(siblingLinks(readText(join(dir, "ARCHIVE.md")) ?? ""));
      const unarchived = (line: string): boolean => {
        const links = siblingLinks(line);
        return links.length === 0 || !links.every((f) => archived.has(f));
      };
      // Relative markdown links in the source index (`[Title](fact.md)`) are rewritten to absolute
      // paths of the copies. Without that the agent reads a link it cannot open — the file it names
      // is in the CLI's folder, which is exactly the place this import does not want anyone reaching.
      const body = index
        ? index.split("\n").filter(unarchived).join("\n").replace(SIBLING_LINK, (m, f: string) => (files.includes(f) ? `](${join(dir, f)})` : m))
        : files.map((f) => `- [${f.replace(/\.md$/, "")}](${join(dir, f)})`).join("\n");
      parts.push(`### ${p}\n\n${body.trim()}`);
    }
    if (parts.length === 0) return "";
    return [
      "## Imported memory",
      "",
      "Facts carried over from the Claude CLI's per-project memory. Each entry below is a file on disk —",
      "read the ones relevant to what you are doing. These files are Realm's copies; editing them here",
      "does not change the originals.",
      "",
      parts.join("\n\n"),
    ].join("\n");
  }

  /**
   * One skill directory → a copy in Realm's library.
   *
   * A copy, not a symlink, and never an overwrite — the same posture `SkillsService.installBundled`
   * takes for the same reason: `~/Realm/skills` is the user's folder, and a skill that changes under
   * them when some other tool updates its own copy is not theirs. No scope entry is written, which
   * leaves the skill a pre-scoping library entry visible in every space — the honest translation of
   * "installed for my user".
   */
  private importSkill(id: string): ImportOutcome {
    const out = (state: ImportOutcome["state"], detail: string, refId: string | null = null): ImportOutcome => ({ key: id, state, refId, detail });
    if (!SkillIdSchema.safeParse(id).success) return out("failed", "not a valid skill directory name");
    const source = findSkills(this.roots).find((s) => s.id === id);
    if (!source) return out("skipped", "no longer on disk");
    const dest = join(skillsRoot(this.d.home), id);
    if (existsSync(dest)) return out("skipped", "already in the library");
    try {
      mkdirSync(skillsRoot(this.d.home), { recursive: true });
      cpSync(join(source.path, ".."), dest, { recursive: true });
    } catch (e) { return out("failed", e instanceof Error ? e.message : String(e)); }
    return out("imported", `copied from ${source.origin}`, id);
  }

  /** Legacy file-path markers survive upgrades, including imports whose checkout was missing. */
  private importedKeys(): Set<string> {
    return new Set(this.d.settings.getIds(IMPORTED_KEYS));
  }
}

/** What an import brings over: a session not imported yet, and not a shorter copy of a thread. The
 *  scan's count and the background job both ask this, so the number setup shows is what Continue brings. */
function bringable(session: ImportSessionCandidate): boolean {
  return !session.imported && !session.duplicate;
}

function isActive(status: SessionImportStatus): boolean {
  return status.phase === "scanning" || status.phase === "importing";
}

function importProgress(status: SessionImportStatus): SessionImportProgress {
  const { projects: _, ...progress } = status;
  return { ...progress, sources: progress.sources.map((s) => ({ ...s })) };
}

/**
 * Mark every candidate that another candidate is a fuller copy of — see `duplicate` in the contract
 * for why this exists at all.
 *
 * The winner is the one with the MOST spoken turns, because these are replays of one growing thread
 * and the longest replay is the most complete record of it. Not the newest: a resumed thread can
 * branch, and this corpus has a 13-turn copy written before a 9-turn one. Ties break on `updatedAt`
 * and then on `key`, so a re-scan of an unchanged disk always chooses the same winner — otherwise the
 * preview would silently re-target itself between a scan and an apply.
 *
 * IDs are scoped to their engine, as in the import ledger.
 */
function markDuplicates(sessions: ImportSessionCandidate[]): void {
  const byId = new Map<string, ImportSessionCandidate[]>();
  for (const s of sessions) {
    if (!s.providerSessionId) continue;
    const id = importedSessionKey(s.agentKind, s.providerSessionId);
    const group = byId.get(id);
    if (group) group.push(s); else byId.set(id, [s]);
  }
  for (const group of byId.values()) {
    if (group.length === 1) continue;
    const winner = group.reduce((best, s) =>
      s.messages !== best.messages ? (s.messages > best.messages ? s : best)
        : s.updatedAt !== best.updatedAt ? (s.updatedAt > best.updatedAt ? s : best)
          : (s.key < best.key ? s : best));
    const imported = group.some((s) => s.imported);
    for (const s of group) {
      s.duplicate = s !== winner;
      s.imported = imported;
    }
  }
}

/** Titles are clipped to the same `TITLE_MAX` every native session obeys, so an imported row cannot
 *  stretch the sidebar in a way no other row can. Duplicated as a constant rather than imported from
 *  SessionService to keep this module free of that dependency cycle. */
const TITLE_MAX = 40;
function clipTitle(text: string): string {
  const one = text.trim().split("\n").find((l) => l.trim())?.replace(/\s+/g, " ").trim() ?? "";
  if (one === "") return "Imported session";
  return one.length > TITLE_MAX ? `${one.slice(0, TITLE_MAX - 1).trimEnd()}…` : one;
}
