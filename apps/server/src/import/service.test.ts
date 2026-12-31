import { describe, it, expect, beforeEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { IMPORT_MEMORY_MARKER_OPEN, IMPORTED_SPACE_NAME, sessionEvent } from "@realm/contracts";
import { openDatabase } from "../db/database";
import { dbPath } from "../paths";
import { EnvironmentsStore } from "../store/environments";
import { DocumentsStore } from "../store/documents";
import { ItemsStore } from "../store/items";
import { ProfilesStore } from "../store/profiles";
import { ProjectsStore } from "../store/projects";
import { RunsStore } from "../store/runs";
import { SessionEventsStore, SessionsStore } from "../store/sessions";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { SearchService } from "../search/service";
import type { SkillsService } from "../skills/service";
import { MemoryService } from "../memory/service";
import { ImportService, recoverSessionImports, type ImportSelection } from "./service";
import type { ImportRoots } from "./sources";
import type { RpcServer } from "../rpc/server";

/**
 * The whole suite runs against a fixture tree and a scratch Realm home. Nothing here reads
 * `~/.claude`, `~/.codex` or `~/.cursor`, and `roots` is overridden as a UNIT — a test that inherited
 * even one real root would be reading the developer's own history.
 */

const write = (path: string, text: string): void => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
const jsonl = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r)).join("\n");

/** A Cursor session store, built the way Cursor builds one: hex meta row, protobuf root blob whose
 *  field 1 is the ordered chain, and one content-addressed blob per message. */
function writeCursorStore(dir: string, name: string, messages: unknown[], cwd: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ schemaVersion: 1, cwd }));
  const db = new DatabaseSync(join(dir, "store.db"));
  db.exec("CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)");
  const ids: Buffer[] = [];
  const insert = db.prepare("INSERT INTO blobs (id, data) VALUES (?, ?)");
  messages.forEach((m, i) => {
    const id = Buffer.alloc(32, i + 1);
    ids.push(id);
    insert.run(id.toString("hex"), Buffer.from(JSON.stringify(m), "utf8"));
  });
  const root = Buffer.concat(ids.flatMap((id) => [Buffer.from([0x0a, 32]), id]));
  const rootId = Buffer.alloc(32, 0xee).toString("hex");
  insert.run(rootId, root);
  db.prepare("INSERT INTO meta (key, value) VALUES ('0', ?)")
    .run(Buffer.from(JSON.stringify({ agentId: name, latestRootBlobId: rootId, name, createdAt: 1_700_000_000_000 }), "utf8").toString("hex"));
  db.close();
}

type Harness = {
  db: ReturnType<typeof openDatabase>; search: SearchService;
  home: string; roots: ImportRoots; imports: ImportService;
  /** A second service over the same home and database — what a server restart looks like, for the
   *  facts that must survive one (the imported-source set). */
  freshService(): ImportService;
  sessions: SessionsStore; events: SessionEventsStore; items: ItemsStore;
  spaces: SpacesStore; profiles: ProfilesStore; projects: ProjectsStore; environments: EnvironmentsStore; memory: MemoryService;
  workProfileId: string; realmSpaceId: string; realmProjectRoot: string;
};

function harness(batchEvents?: number): Harness {
  const home = tempDir("realm-import-home-");
  const fixtures = tempDir("realm-import-src-");
  const roots: ImportRoots = {
    claude: join(fixtures, "claude"), codex: join(fixtures, "codex"), cursor: join(fixtures, "cursor"),
    extraSkillDirs: [join(fixtures, "agents", "skills")], mcpConfigs: [],
  };

  const db = openDatabase(dbPath(home));
  const profiles = new ProfilesStore(db);
  const spaces = new SpacesStore(db, home);
  const settings = new SettingsStore(db);
  const environments = new EnvironmentsStore(db);
  const projects = new ProjectsStore(db);
  const work = profiles.create({ name: "Work", icon: "briefcase", color: "#111111" });
  profiles.create({ name: "School", icon: "cap", color: "#222222" });
  const realm = spaces.create({ profileId: work.id, name: "Realm", icon: "folder" });
  // A project root the matcher can find: a real directory, since the walk resolves paths.
  const realmProjectRoot = join(fixtures, "checkouts", "realm");
  mkdirSync(realmProjectRoot, { recursive: true });
  projects.create({ spaceId: realm.id, name: "realm", rootPath: realmProjectRoot, defaultBranch: "main" });

  const memory = new MemoryService({ home, settings, environments, claudeDir: join(roots.claude),
    scopes: { profileIdOf: (id) => spaces.get(id)?.profileId ?? null } });
  const sessions = new SessionsStore(db);
  const events = new SessionEventsStore(db);
  const items = new ItemsStore(db);
  const rpc = { broadcast: () => {} } as unknown as RpcServer;
  // The store half of `SessionService.moveToSpace`, which the server wires in.
  const moveSession = (id: string, spaceId: string, place?: { checkoutAt: string | null }) => {
    if (!place) throw new Error("this harness moves only with a place");
    const env = place.checkoutAt ? environments.ensureAt(spaceId, place.checkoutAt, "checkout") : environments.ensurePrimary(spaceId);
    sessions.moveToSpace(id, spaceId, env.id, null);
  };
  const deps = { home, db, rpc, spaces, profiles, projects, environments, sessions, events, items, settings, memory, roots, moveSession, importBatch: batchEvents === undefined ? undefined : { batchEvents } };
  const imports = new ImportService(deps);
  const search = new SearchService({ db, settings, profiles, spaces, memory, skills: {} as SkillsService });
  return { db, search, home, roots, imports, freshService: () => new ImportService(deps), sessions, events, items, spaces, profiles, projects, environments, memory,
    workProfileId: work.id, realmSpaceId: realm.id, realmProjectRoot };
}

const claudeTranscript = (id: string, cwd: string, turns: number): string => jsonl([
  { type: "ai-title", aiTitle: `Session ${id}`, sessionId: id },
  ...Array.from({ length: turns }, (_, i) => [
    { type: "user", sessionId: id, cwd, isSidechain: false, timestamp: new Date(1_780_000_000_000 + i * 1000).toISOString(), message: { role: "user", content: [{ type: "text", text: `ask ${i}` }] } },
    { type: "assistant", sessionId: id, cwd, isSidechain: false, timestamp: new Date(1_780_000_000_000 + i * 1000 + 500).toISOString(), message: { id: `m${i}`, model: "claude-opus-5", content: [{ type: "text", text: `answer ${i}` }] } },
  ]).flat(),
]);

describe("first-launch session import batches", () => {
  function start(h: Harness) {
    const transcript = claudeTranscript("history", h.realmProjectRoot, 5).replace("answer 0", "answer ".repeat(800));
    write(join(h.roots.claude, "projects", "-realm", "history.jsonl"), transcript);
    return h.imports.startSessionImport(h.workProfileId, ["claude"]);
  }

  async function finished(h: Harness, phase: "completed" | "cancelled") {
    await vi.waitFor(() => expect(h.imports.sessionImportStatus()?.phase).toBe(phase));
  }

  it("yields with staged events hidden and publishes the same events and search hits as a single batch", async () => {
    const single = harness();
    start(single);
    await finished(single, "completed");

    const batched = harness(2);
    const observations: { persisted: boolean; visible: number; hits: number }[] = [];
    const append = batched.events.appendPrepared.bind(batched.events);
    let observed = false;
    vi.spyOn(batched.events, "appendPrepared").mockImplementation((id, event) => {
      if (!observed) {
        observed = true;
        setImmediate(() => observations.push({
          persisted: batched.events.hasAny(id),
          visible: batched.sessions.list(batched.realmSpaceId).length,
          hits: batched.search.querySessionsInSpace(batched.realmSpaceId, "answer").length,
        }));
      }
      return append(id, event);
    });

    start(batched);
    await finished(batched, "completed");
    expect(observations).toEqual([{ persisted: true, visible: 0, hits: 0 }]);

    const snapshot = (h: Harness) => {
      const sessions = h.sessions.list(h.realmSpaceId);
      expect(sessions).toHaveLength(1);
      const events = h.events.listAfter(sessions[0]!.id, 0, 100);
      const hits = h.search.querySessionsInSpace(h.realmSpaceId, "answer");
      expect(hits).toHaveLength(1);
      expect(h.db.prepare("SELECT COUNT(*) AS count FROM session_events WHERE typeof(payload_json) = 'blob'").get())
        .toEqual({ count: 1 });
      return {
        events: events.map(({ event }) => {
          if (event.type !== "init") return event;
          expect(event.payload.cwd).toBe(h.realmProjectRoot);
          return { ...event, payload: { ...event.payload, cwd: "<project>" } };
        }),
        hits: hits.map(({ seq, snippet }) => ({ event: events.findIndex((row) => row.seq === seq), snippet })),
      };
    };
    const actual = snapshot(batched);
    expect(actual.events).toHaveLength(11);
    expect(actual).toEqual(snapshot(single));
  });

  it("removes committed staging rows and search entries on cancellation and allows a retry", async () => {
    const h = harness(2);
    const append = h.events.appendPrepared.bind(h.events);
    let stagedId: string | undefined;
    let cancelledWithIndexedEvents = false;
    const spy = vi.spyOn(h.events, "appendPrepared").mockImplementation((id, event) => {
      if (!stagedId) {
        stagedId = id;
        setImmediate(() => {
          const indexed = h.db.prepare("SELECT ref FROM search_index WHERE ref = ?").get(id) !== undefined;
          cancelledWithIndexedEvents = h.imports.cancelSessionImport(jobId) && indexed;
        });
      }
      return append(id, event);
    });

    const { jobId } = start(h);
    await finished(h, "cancelled");
    expect(cancelledWithIndexedEvents).toBe(true);
    expect(stagedId).toBeDefined();
    expect(h.events.hasAny(stagedId!)).toBe(false);
    expect(h.db.prepare("SELECT id FROM sessions WHERE id = ?").get(stagedId!)).toBeUndefined();
    expect(h.db.prepare("SELECT ref FROM search_index WHERE ref = ?").get(stagedId!)).toBeUndefined();
    spy.mockRestore();

    start(h);
    await finished(h, "completed");
    expect(h.sessions.list(h.realmSpaceId)).toHaveLength(1);
    expect(h.search.querySessionsInSpace(h.realmSpaceId, "answer")).toHaveLength(1);
  });

  it.each(["item", "document", "run"] as const)("preserves a new space acquired by a %s during cancellation", async (kind) => {
    const h = harness(2);
    const cwd = tempDir("realm-import-other-project-");
    write(join(h.roots.claude, "projects", "-other", "history.jsonl"), claudeTranscript("history", cwd, 5));
    const append = h.events.appendPrepared.bind(h.events);
    let spaceId: string | undefined;
    let sessionId: string | undefined;
    let verifyReference: (() => void) | undefined;
    const spy = vi.spyOn(h.events, "appendPrepared").mockImplementation((id, event) => {
      spy.mockRestore();
      setImmediate(() => {
        const row = h.db.prepare("SELECT space_id, environment_id FROM sessions WHERE id = ?").get(id) as { space_id: string; environment_id: string | null };
        expect(row.environment_id).toBeNull();
        spaceId = row.space_id;
        sessionId = id;
        if (kind === "item") {
          const item = h.items.create({ spaceId, kind: "session", title: "Kept item", refId: "other-session" });
          verifyReference = () => expect(h.items.get(item.id)).toEqual(item);
        } else {
          const environment = h.environments.ensureAt(spaceId, cwd, "checkout");
          if (kind === "document") {
            const documents = new DocumentsStore(h.db);
            const doc = documents.insert({ id: "opened-document", spaceId, environmentId: environment.id });
            verifyReference = () => expect(documents.get(doc.id)).toEqual(doc);
          } else {
            const runs = new RunsStore(h.db);
            const run = runs.create({
              spaceId, environmentId: environment.id, title: "Kept run", goal: "Keep the checkout",
              agentKind: "claude", maxAttempts: 1, deadlineAt: null, constraints: null, dedupeKey: null,
            })!;
            verifyReference = () => expect(runs.get(run.id)).toEqual(run);
          }
        }
        h.imports.cancelSessionImport(jobId);
      });
      return append(id, event);
    });

    const { jobId } = h.imports.startSessionImport(h.workProfileId, ["claude"]);
    await finished(h, "cancelled");
    expect(verifyReference).toBeDefined();
    verifyReference!();
    expect(existsSync(h.spaces.get(spaceId!)!.folderPath)).toBe(true);
    expect(h.events.hasAny(sessionId!)).toBe(false);
    expect(h.db.prepare("SELECT id FROM sessions WHERE id = ?").get(sessionId!)).toBeUndefined();
    expect(h.db.prepare("SELECT * FROM session_import_spaces").all()).toEqual([]);
  });

  it("recovers committed staging rows and frees an unused provisional space after restart", async () => {
    const h = harness(2);
    const cwd = tempDir("realm-import-restart-project-");
    write(join(h.roots.claude, "projects", "-restart", "history.jsonl"), claudeTranscript("history", cwd, 5));
    const append = h.events.appendPrepared.bind(h.events);
    let recovered = false;
    const spy = vi.spyOn(h.events, "appendPrepared").mockImplementation((id, event) => {
      spy.mockRestore();
      setImmediate(() => {
        const db = openDatabase(dbPath(h.home));
        try {
          const { space_id: spaceId } = db.prepare("SELECT space_id FROM sessions WHERE id = ?").get(id) as { space_id: string };
          const folder = h.spaces.get(spaceId)!.folderPath;
          const key = `import.project:${JSON.stringify([h.workProfileId, cwd])}`;
          expect(existsSync(folder)).toBe(true);
          expect(new SessionEventsStore(db).hasAny(id)).toBe(true);
          expect(new SettingsStore(db).has(key)).toBe(false);
          recoverSessionImports(db, new SessionsStore(db));
          recoverSessionImports(db, new SessionsStore(db));
          expect(new SettingsStore(db).has(key)).toBe(false);
          expect(db.prepare("SELECT * FROM session_import_spaces").all()).toEqual([]);
          expect(db.prepare("SELECT id FROM sessions WHERE id = ?").get(id)).toBeUndefined();
          expect(db.prepare("SELECT ref FROM search_index WHERE ref = ?").get(id)).toBeUndefined();
          expect(h.spaces.get(spaceId)).toBeNull();
          expect(h.environments.list(spaceId)).toEqual([]);
          expect(existsSync(folder)).toBe(false);
          recovered = true;
        } finally {
          db.close();
          h.imports.cancelSessionImport(jobId);
        }
      });
      return append(id, event);
    });
    const { jobId } = h.imports.startSessionImport(h.workProfileId, ["claude"]);
    await finished(h, "cancelled");
    expect(recovered).toBe(true);
    h.imports.startSessionImport(h.workProfileId, ["claude"]);
    await finished(h, "completed");
    const key = `import.project:${JSON.stringify([h.workProfileId, cwd])}`;
    const spaceId = new SettingsStore(h.db).get(key) as string;
    expect(h.sessions.list(spaceId)).toHaveLength(1);
  });
});

describe("ImportService.scan", () => {
  let h: Harness;
  beforeEach(() => { h = harness(); });

  it("reads Cursor's uncheckpointed history without changing its database or sidecars", async () => {
    const dir = join(h.roots.cursor, "acp-sessions", "with spaces #1");
    writeCursorStore(dir, "Before checkpoint", [{ role: "user", content: [{ type: "text", text: "Hello" }] }], h.realmProjectRoot);
    const path = join(dir, "store.db");
    const writer = new DatabaseSync(path);
    try {
      writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
      const row = writer.prepare("SELECT value FROM meta").get() as { value: string };
      const meta = JSON.parse(Buffer.from(row.value, "hex").toString("utf8"));
      meta.name = "Latest title";
      writer.prepare("UPDATE meta SET value = ?").run(Buffer.from(JSON.stringify(meta)).toString("hex"));
      const files = [path, `${path}-wal`, `${path}-shm`];
      const before = files.map((file) => readFileSync(file));

      expect((await h.imports.scan()).sessions).toMatchObject([{ source: "cursor", title: "Latest title" }]);
      expect(files.map((file) => readFileSync(file))).toEqual(before);
    } finally {
      writer.close();
    }
  });

  it("finds transcripts from all three sources and matches them to spaces", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 2));
    write(join(h.roots.codex, "sessions", "2027", "01", "01", "rollout-x.jsonl"), jsonl([
      { timestamp: "2027-01-01T00:00:00.000Z", type: "session_meta", payload: { session_id: "x1", cwd: "/Users/me/elsewhere", originator: "Codex Desktop" } },
      { timestamp: "2027-01-01T00:00:01.000Z", type: "event_msg", payload: { type: "user_message", message: "hi" } },
    ]));
    writeCursorStore(join(h.roots.cursor, "acp-sessions", "u1"), "Cursor chat",
      [{ role: "user", content: [{ type: "text", text: "hello" }] }], h.realmProjectRoot);

    const scan = await h.imports.scan();
    expect(scan.sessions).toHaveLength(3);
    expect(scan.sources.map((s) => s.source)).toEqual(["claude", "codex", "cursor"]);

    const claude = scan.sessions.find((s) => s.source === "claude")!;
    expect(claude).toMatchObject({ agentKind: "claude", providerSessionId: "c1", messages: 4, cwdExists: true, imported: false });
    expect(claude.match).toMatchObject({ spaceId: h.realmSpaceId, reason: "project" });

    const cursor = scan.sessions.find((s) => s.source === "cursor")!;
    expect(cursor.agentKind).toBe("acp:cursor");
    expect(cursor.match.spaceId).toBe(h.realmSpaceId);

    // No space fits the Codex one, so it names a profile instead — and creates nothing.
    const codex = scan.sessions.find((s) => s.source === "codex")!;
    expect(codex.match).toMatchObject({ spaceId: null, fallbackProfileId: h.workProfileId, reason: "fallback" });
    expect(h.spaces.list(h.workProfileId).map((s) => s.name)).toEqual(["Realm"]);
  });

  it("leaves the server free to answer between transcripts while it reads them", async () => {
    // A scan of ~/.claude read 5 GB in one synchronous call: opening Settings › Import held every
    // other request — every session, the sidebar — for 26 seconds. THE mutant: the yield removed.
    for (const id of ["c1", "c2", "c3"]) write(join(h.roots.claude, "projects", "-a", `${id}.jsonl`), claudeTranscript(id, h.realmProjectRoot, 1));
    let finished = false;
    let answeredDuring = false;
    setImmediate(() => { answeredDuring = !finished; });
    const scan = await h.imports.scan();
    finished = true;
    expect(scan.sessions).toHaveLength(3);
    expect(answeredDuring).toBe(true);
  });

  it("writes nothing at all — a scan is a read", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    write(join(h.roots.claude, "skills", "helper", "SKILL.md"), "---\nname: helper\ndescription: helps\n---\nbody");
    const before = { spaces: h.spaces.listAll().length, sessions: h.sessions.listAll().length };
    await h.imports.scan();
    expect(h.spaces.listAll()).toHaveLength(before.spaces);
    expect(h.sessions.listAll()).toHaveLength(before.sessions);
    expect(existsSync(join(h.home, "skills", "helper"))).toBe(false);
  });

  it("flags scratch, Realm-originated and already-imported rows instead of hiding them", async () => {
    write(join(h.roots.claude, "projects", "-tmp", "c1.jsonl"), claudeTranscript("c1", join(tmpdir(), "realm-live-x"), 1));
    write(join(h.roots.codex, "sessions", "r.jsonl"), jsonl([
      { timestamp: "2027-01-01T00:00:00.000Z", type: "session_meta", payload: { session_id: "x1", cwd: "/Users/me/x", originator: "realm" } },
      { timestamp: "2027-01-01T00:00:01.000Z", type: "event_msg", payload: { type: "user_message", message: "hi" } },
    ]));
    const scan = await h.imports.scan();
    expect(scan.sessions.find((s) => s.source === "claude")!.scratch).toBe(true);
    expect(scan.sessions.find((s) => s.source === "codex")!.fromRealm).toBe(true);
    // Both are still LISTED: the client defaults them off and can say what it hid.
    expect(scan.sessions).toHaveLength(2);
  });

  it("offers only the FULLEST copy of a thread the CLI rewrote on every resume", async () => {
    // Codex writes a new rollout file each time a thread is resumed, replaying the whole
    // conversation so far under the same session_id. On the developer's machine 158 files were one
    // Stora thread. Importing them all would make 158 near-identical sessions; importing whichever
    // one was scanned first loses turns — a 13-turn copy there had been written BEFORE a 9-turn one,
    // so "newest" is the wrong winner and "most turns" is the right one.
    const replay = (file: string, turns: number, day: string) =>
      write(join(h.roots.codex, "sessions", file), jsonl([
        { timestamp: `${day}T00:00:00.000Z`, type: "session_meta", payload: { session_id: "thread-1", cwd: "/Users/me/stora" } },
        ...Array.from({ length: turns }, (_, i) => ({ timestamp: `${day}T00:00:0${i}.000Z`, type: "event_msg", payload: { type: "user_message", message: `turn ${i}` } })),
      ]));
    replay("a.jsonl", 13, "2027-01-01"); // written first, but the most complete
    replay("b.jsonl", 9, "2027-01-02");  // written later, and shorter
    replay("c.jsonl", 4, "2027-01-03");

    const scan = await h.imports.scan();
    const kept = scan.sessions.filter((s) => !s.duplicate);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.messages).toBe(13);
    expect(scan.sessions.filter((s) => s.duplicate)).toHaveLength(2);
    // And the source report counts CONVERSATIONS, naming the gap rather than leaving it to be found.
    const codex = scan.sources.find((s) => s.source === "codex")!;
    expect(codex.sessions).toBe(1);
    expect(codex.note).toContain("3 files hold 1 conversations");
  });

  it("picks the same winner on every scan, so a preview cannot re-target itself before apply", async () => {
    for (const [file, day] of [["a.jsonl", "2027-01-01"], ["b.jsonl", "2027-01-02"]] as const) {
      write(join(h.roots.codex, "sessions", file), jsonl([
        { timestamp: `${day}T00:00:00.000Z`, type: "session_meta", payload: { session_id: "thread-1", cwd: "/Users/me/x" } },
        { timestamp: `${day}T00:00:01.000Z`, type: "event_msg", payload: { type: "user_message", message: "same length" } },
      ]));
    }
    const first = (await h.imports.scan()).sessions.filter((s) => !s.duplicate).map((s) => s.key);
    const second = (await h.imports.scan()).sessions.filter((s) => !s.duplicate).map((s) => s.key);
    expect(first).toEqual(second);
    expect(first).toHaveLength(1);
  });

  it("does not confuse two genuinely different conversations", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 2));
    write(join(h.roots.claude, "projects", "-a", "c2.jsonl"), claudeTranscript("c2", h.realmProjectRoot, 1));
    expect((await h.imports.scan()).sessions.filter((s) => s.duplicate)).toHaveLength(0);
  });

  it("counts transcripts it could not read rather than pretending they were not there", async () => {
    write(join(h.roots.claude, "projects", "-a", "broken.jsonl"), "{ not json\n{ also not");
    const scan = await h.imports.scan();
    expect(scan.sessions).toHaveLength(0);
    expect(scan.sources.find((s) => s.source === "claude")!.unreadable).toBe(1);
  });

  it("offers one row per skill id, listing every agent folder it was found in", async () => {
    write(join(h.roots.claude, "skills", "shared", "SKILL.md"), "---\nname: shared\ndescription: from claude\n---\n");
    write(join(h.roots.extraSkillDirs[0]!, "shared", "SKILL.md"), "---\nname: shared\ndescription: from agents\n---\n");
    write(join(h.roots.codex, "skills", "solo", "SKILL.md"), "---\nname: solo\ndescription: only codex\n---\n");
    // Malformed frontmatter is not offered: importing a broken skill just moves the problem.
    write(join(h.roots.claude, "skills", "broken", "SKILL.md"), "no frontmatter here");
    const skills = (await h.imports.scan()).skills;
    expect(skills.map((s) => s.key)).toEqual(["shared", "solo"]);
    expect(skills[0]!.origins).toEqual(["claude", "agents"]);
  });
});

describe("ImportService.apply — sessions", () => {
  let h: Harness;
  beforeEach(() => { h = harness(); });

  const applySessions = (sel: ImportSelection["sessions"]) => h.imports.apply({ sessions: sel, memories: [], skills: [] });

  it("creates a session with its transcript, its item, and its real timestamps", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 2));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const result = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);

    expect(result.sessions[0]).toMatchObject({ state: "imported" });
    const session = h.sessions.listAll()[0]!;
    expect(session).toMatchObject({ spaceId: h.realmSpaceId, agentKind: "claude", status: "ended", title: "Session c1" });
    expect(session.dispatchedBy).toEqual({ kind: "import", sessionId: null });
    const events = h.events.listAfter(session.id, 0, 100);
    expect(events).toHaveLength(5);
    expect(events[0]!.event).toMatchObject({ type: "init", ts: 1_780_000_000_000, payload: { providerSessionId: "c1", cwd: h.realmProjectRoot } });
    expect(events[1]!.event.ts).toBe(1_780_000_000_000);
    expect(session.lastEventSeq).toBe(events[4]!.seq);
    expect(h.items.list(h.realmSpaceId).some((i) => i.refId === session.id)).toBe(true);
  });

  it("makes one space working in a project's folder for every session that asks for it, across applies", async () => {
    const root = tempDir("realm-import-infragrid-");
    mkdirSync(join(root, "research"), { recursive: true });
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", root, 1));
    write(join(h.roots.claude, "projects", "-a", "c2.jsonl"), claudeTranscript("c2", join(root, "research"), 1));
    write(join(h.roots.claude, "projects", "-a", "c3.jsonl"), claudeTranscript("c3", root, 1));
    const keys = (await h.imports.scan()).sessions.map((s) => s.key).sort();
    const newSpace = { root, name: "Infragrid" };
    const first = applySessions(keys.slice(0, 2).map((key) => ({ key, spaceId: null, profileId: h.workProfileId, newSpace })));
    const second = applySessions([{ key: keys[2]!, spaceId: null, profileId: h.workProfileId, newSpace }]);

    expect([...first.sessions, ...second.sessions].map((s) => s.state)).toEqual(["imported", "imported", "imported"]);
    expect(first.spacesCreated).toHaveLength(1);
    expect(second.spacesCreated).toEqual([]);
    const space = h.spaces.list(h.workProfileId).filter((s) => s.name === "Infragrid");
    expect(space).toHaveLength(1);
    expect(new Set(h.sessions.listAll().map((s) => s.spaceId))).toEqual(new Set([space[0]!.id]));
    expect(h.projects.list(space[0]!.id)).toMatchObject([{ rootPath: realpathSync(root) }]);
    expect(h.environments.list(space[0]!.id).map((e) => [e.kind, e.path])).toContainEqual(["checkout", realpathSync(root)]);
  });

  it("does not take a folder for the catch-all because one of its sessions ran there", async () => {
    const root = tempDir("realm-import-errand-");
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", root, 1));
    applySessions([{ key: (await h.imports.scan()).sessions[0]!.key, spaceId: null, profileId: h.workProfileId }]);
    write(join(h.roots.claude, "projects", "-a", "c2.jsonl"), claudeTranscript("c2", root, 1));
    const later = (await h.imports.scan()).sessions.find((s) => s.providerSessionId === "c2")!;
    expect(later.match).toMatchObject({ spaceId: null, reason: "fallback" });
  });

  it("finds where a session in Imported ran: from its init event, or from its transcript on disk", async () => {
    const gone = join(h.home, "deleted-project");
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", gone, 2));
    // An archive from before imports recorded `init`: in the catch-all's own folder, no provider id.
    const imported = h.spaces.create({ profileId: h.workProfileId, name: "Imported", icon: "folder" });
    const env = h.environments.ensurePrimary(imported.id);
    const old = h.sessions.create({ spaceId: imported.id, projectId: null, agentKind: "claude", model: null, effort: null,
      permissionMode: "default", environmentId: env.id, title: "Old archive", dispatchedBy: { kind: "import", sessionId: null } });
    h.events.append(old.id, sessionEvent("user_message", { text: "ask 0", attachments: [] }, 1));
    // Only its first message is looked up: a later one need not open any transcript.
    h.events.append(old.id, sessionEvent("user_message", { text: "ask 1", attachments: [] }, 2));
    // Carried on with in Realm once: the agent's own `init` names the folder it was given, the catch-all's.
    h.events.append(old.id, sessionEvent("init", { providerSessionId: "p", model: "", tools: [], cwd: env.path }, 3));
    const recent = h.sessions.create({ spaceId: imported.id, projectId: null, agentKind: "codex", model: null, effort: null,
      permissionMode: "default", environmentId: env.id, title: "Recent", dispatchedBy: { kind: "import", sessionId: null } });
    h.events.append(recent.id, sessionEvent("init", { providerSessionId: "x", model: "", tools: [], cwd: h.realmProjectRoot }, 1));

    const { sessions } = await h.imports.refileScan(imported.id);
    expect(sessions.find((s) => s.key === old.id)).toMatchObject({ cwd: gone, found: "transcript", match: { spaceId: null, fallbackProfileId: h.workProfileId } });
    expect(sessions.find((s) => s.key === recent.id)).toMatchObject({ cwd: h.realmProjectRoot, found: "init", match: { spaceId: h.realmSpaceId } });

    const r = await h.imports.refileApply({ sessions: [{ key: recent.id, spaceId: h.realmSpaceId, newSpace: null }, { key: old.id, spaceId: null, newSpace: null }] });
    expect(r.sessions.map((s) => s.state)).toEqual(["imported", "skipped"]);
    expect(h.sessions.get(recent.id)).toMatchObject({ spaceId: h.realmSpaceId, cwd: h.realmProjectRoot });
    expect(h.events.listAfter(recent.id, 0, 10)).toHaveLength(1);
    expect(h.sessions.get(old.id)!.spaceId).toBe(imported.id);
  });

  it("refuses to make a space in a folder that is not there", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const r = applySessions([{ key, spaceId: null, profileId: h.workProfileId, newSpace: { root: join(h.home, "nope"), name: "Nope" } }]);
    expect(r.sessions[0]).toMatchObject({ state: "failed" });
    expect(h.spaces.list(h.workProfileId).some((s) => s.name === "Nope")).toBe(false);
  });

  it("carries the provider id when the cwd still exists, so the session can be resumed", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const r = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(h.sessions.listAll()[0]!.providerSessionId).toBe("c1");
    expect(r.sessions[0]!.detail).toContain("resumable");
    // And it runs where it ran: a `checkout` environment at the recorded directory.
    expect(h.sessions.listAll()[0]!.cwd).toBe(h.realmProjectRoot);
  });

  it("imports as history with no provider link when the recorded cwd is gone", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", "/Users/me/deleted-long-ago", 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const r = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    // Resuming into a missing directory fails inside the CLI with nothing Realm could say about it,
    // so the link is left off rather than advertised and then broken.
    expect(h.sessions.listAll()[0]!.providerSessionId).toBeNull();
    expect(r.sessions[0]!.detail).toContain("archive");
    expect(h.sessions.listAll()[0]!.cwd).toBe(h.spaces.get(h.realmSpaceId)!.folderPath);
  });

  it("never imports the same conversation twice, within one apply or across two", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const first = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }, { key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(first.sessions.map((s) => s.state)).toEqual(["imported", "skipped"]);
    expect(h.sessions.listAll()).toHaveLength(1);

    expect((await h.imports.scan()).sessions[0]!.imported).toBe(true);
    const second = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(second.sessions[0]).toMatchObject({ state: "skipped", detail: "already imported" });
    expect(h.sessions.listAll()).toHaveLength(1);
  });

  it("never re-imports an ARCHIVE, which carries no provider id to dedup on", async () => {
    // The bug this exists for: a transcript whose cwd is gone imports with providerSessionId null
    // (it must not advertise a resume it cannot perform), so the provider-id dedup has nothing to
    // match on and it re-imported on every single run — 31 duplicate sessions on the second pass
    // against real data.
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", "/Users/me/deleted-long-ago", 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(h.sessions.listAll()[0]!.providerSessionId).toBeNull();

    expect((await h.imports.scan()).sessions[0]!.imported).toBe(true);
    const again = applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(again.sessions[0]).toMatchObject({ state: "skipped", detail: "already imported" });
    expect(h.sessions.listAll()).toHaveLength(1);
  });

  it("remembers imported sources across a fresh service, not just within one process", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", "/Users/me/gone", 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    applySessions([{ key, spaceId: h.realmSpaceId, profileId: null }]);
    // A new service over the same home — what a server restart looks like.
    expect((await h.freshService().scan()).sessions[0]!.imported).toBe(true);
  });

  it("titles a session from the first turn a PERSON wrote, not the harness preamble before it", async () => {
    // Conductor opens with a `<system_instruction>` envelope on the user channel; 30 imported
    // sessions were called `<system_instruction>` in the sidebar before this.
    write(join(h.roots.codex, "sessions", "r.jsonl"), jsonl([
      { timestamp: "2027-01-01T00:00:00.000Z", type: "session_meta", payload: { session_id: "x1", cwd: "/Users/me/x" } },
      { timestamp: "2027-01-01T00:00:01.000Z", type: "event_msg", payload: { type: "user_message", message: "<system_instruction>\nYou are working inside Conductor." } },
      { timestamp: "2027-01-01T00:00:02.000Z", type: "event_msg", payload: { type: "user_message", message: "Fix the failing build" } },
    ]));
    const candidate = (await h.imports.scan()).sessions[0]!;
    expect(candidate.title).toBe("Fix the failing build");
    // The preamble is still IN the transcript — it really was part of what the agent was given.
    applySessions([{ key: candidate.key, spaceId: h.realmSpaceId, profileId: null }]);
    const session = h.sessions.listAll()[0]!;
    expect(h.events.listAfter(session.id, 0, 100).filter((e) => e.event.type === "user_message")).toHaveLength(2);
  });

  it("names a session generically when every turn is an envelope, rather than titling it with XML", async () => {
    // A `/login` transcript is nothing but `<local-command-caveat>` and `<command-name>` wrappers.
    // There is no human sentence in it, and a row of XML in the sidebar is not a better answer than
    // saying so.
    write(join(h.roots.codex, "sessions", "r.jsonl"), jsonl([
      { timestamp: "2027-01-01T00:00:00.000Z", type: "session_meta", payload: { session_id: "x1", cwd: "/Users/me/x" } },
      { timestamp: "2027-01-01T00:00:01.000Z", type: "event_msg", payload: { type: "user_message", message: "<local-command-caveat>Caveat: the messages below…</local-command-caveat>" } },
      { timestamp: "2027-01-01T00:00:02.000Z", type: "event_msg", payload: { type: "user_message", message: "<command-name>/login</command-name>" } },
    ]));
    const candidate = (await h.imports.scan()).sessions[0]!;
    applySessions([{ key: candidate.key, spaceId: h.realmSpaceId, profileId: null }]);
    expect(h.sessions.listAll()[0]!.title).toBe("Imported session");
  });

  it("creates one catch-all space per profile and reuses it", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", "/Users/me/nowhere-a", 1));
    write(join(h.roots.claude, "projects", "-b", "c2.jsonl"), claudeTranscript("c2", "/Users/me/nowhere-b", 1));
    const keys = (await h.imports.scan()).sessions.map((s) => s.key);
    const r = applySessions(keys.map((key) => ({ key, spaceId: null, profileId: h.workProfileId })));

    expect(r.spacesCreated).toHaveLength(1);
    expect(r.spacesCreated[0]).toMatchObject({ name: IMPORTED_SPACE_NAME, profileId: h.workProfileId });
    const imported = h.spaces.list(h.workProfileId).find((s) => s.name === IMPORTED_SPACE_NAME)!;
    expect(h.sessions.list(imported.id)).toHaveLength(2);

    // A later run finds the existing one rather than making "Imported 2".
    write(join(h.roots.claude, "projects", "-c", "c3.jsonl"), claudeTranscript("c3", "/Users/me/nowhere-c", 1));
    const third = (await h.imports.scan()).sessions.find((s) => s.providerSessionId === "c3")!;
    const again = applySessions([{ key: third.key, spaceId: null, profileId: h.workProfileId }]);
    expect(again.spacesCreated).toHaveLength(0);
    expect(h.spaces.list(h.workProfileId).filter((s) => s.name === IMPORTED_SPACE_NAME)).toHaveLength(1);
  });

  it("honours the client's target verbatim — the matcher does not get to overrule it", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const candidate = (await h.imports.scan()).sessions[0]!;
    expect(candidate.match.spaceId).toBe(h.realmSpaceId);
    const other = h.spaces.create({ profileId: h.workProfileId, name: "Elsewhere", icon: "folder" });
    applySessions([{ key: candidate.key, spaceId: other.id, profileId: null }]);
    expect(h.sessions.listAll()[0]!.spaceId).toBe(other.id);
  });

  it("refuses a key no scan produced — apply is not a read-any-file call", () => {
    const r = applySessions([{ key: "/etc/passwd", spaceId: h.realmSpaceId, profileId: null }]);
    expect(r.sessions[0]).toMatchObject({ state: "skipped", detail: "no longer on disk" });
    expect(h.sessions.listAll()).toHaveLength(0);
  });

  it("reports a candidate with no target instead of guessing one", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const r = applySessions([{ key, spaceId: null, profileId: null }]);
    expect(r.sessions[0]!.state).toBe("failed");
    expect(h.sessions.listAll()).toHaveLength(0);
  });

  it("one bad row does not cost the others their import", async () => {
    write(join(h.roots.claude, "projects", "-a", "c1.jsonl"), claudeTranscript("c1", h.realmProjectRoot, 1));
    const key = (await h.imports.scan()).sessions[0]!.key;
    const r = applySessions([
      { key: "/nope", spaceId: h.realmSpaceId, profileId: null },
      { key, spaceId: h.realmSpaceId, profileId: null },
    ]);
    expect(r.sessions.map((s) => s.state)).toEqual(["skipped", "imported"]);
    expect(h.sessions.listAll()).toHaveLength(1);
  });
});

describe("ImportService.apply — memory", () => {
  let h: Harness;
  beforeEach(() => { h = harness(); });

  const writeMemory = (slug: string, files: Record<string, string>, index: string) => {
    for (const [name, body] of Object.entries(files)) write(join(h.roots.claude, "projects", slug, "memory", name), body);
    write(join(h.roots.claude, "projects", slug, "memory", "MEMORY.md"), index);
  };

  it("copies the fact files under Realm's home and puts the index in the space doc", async () => {
    writeMemory("-proj", { "a-fact.md": "---\nname: a-fact\n---\nthe fact body" },
      "# Memory Index\n\n- [A fact](a-fact.md) — the hook");
    const candidate = (await h.imports.scan()).memories[0]!;
    expect(candidate.files).toBe(1);

    const r = h.imports.apply({ sessions: [], memories: [{ key: candidate.key, spaceId: h.realmSpaceId, profileId: null }], skills: [] });
    expect(r.memories[0]!.state).toBe("imported");

    const copied = join(h.home, "memory", "imported", h.realmSpaceId, "proj", "a-fact.md");
    expect(readFileSync(copied, "utf8")).toContain("the fact body");

    const doc = h.memory.readDoc(h.realmSpaceId);
    expect(doc).toContain(IMPORT_MEMORY_MARKER_OPEN);
    // The index's relative link is rewritten to the COPY's absolute path — a link into the CLI's own
    // folder would point at the one place this import does not want anyone reaching.
    expect(doc).toContain(`](${copied})`);
    expect(doc).not.toContain("](a-fact.md)");
  });

  it("does not overwrite the user's own writing, and re-import replaces rather than duplicates", async () => {
    writeMemory("-proj", { "a-fact.md": "body" }, "- [A fact](a-fact.md)");
    h.memory.set(h.realmSpaceId, "My own standing instructions.");
    const key = (await h.imports.scan()).memories[0]!.key;

    h.imports.apply({ sessions: [], memories: [{ key, spaceId: h.realmSpaceId, profileId: null }], skills: [] });
    expect(h.memory.readDoc(h.realmSpaceId)).toContain("My own standing instructions.");

    h.imports.apply({ sessions: [], memories: [{ key, spaceId: h.realmSpaceId, profileId: null }], skills: [] });
    const doc = h.memory.readDoc(h.realmSpaceId);
    expect(doc.split(IMPORT_MEMORY_MARKER_OPEN)).toHaveLength(2);
    expect(doc).toContain("My own standing instructions.");
  });

  it("keeps two projects imported into one space apart, and lists both", async () => {
    writeMemory("-one", { "x.md": "x body" }, "- [X](x.md)");
    writeMemory("-two", { "y.md": "y body" }, "- [Y](y.md)");
    const keys = (await h.imports.scan()).memories.map((m) => m.key);
    h.imports.apply({ sessions: [], memories: keys.map((key) => ({ key, spaceId: h.realmSpaceId, profileId: null })), skills: [] });
    const doc = h.memory.readDoc(h.realmSpaceId);
    expect(doc).toContain("### one");
    expect(doc).toContain("### two");
    expect(existsSync(join(h.home, "memory", "imported", h.realmSpaceId, "one", "x.md"))).toBe(true);
    expect(existsSync(join(h.home, "memory", "imported", h.realmSpaceId, "two", "y.md"))).toBe(true);
  });

  it("imports a memory folder far larger than the doc cap without truncating it", async () => {
    // The case that decided the design: 100k is the whole doc budget, and this folder is bigger.
    const big = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}.md`, "z".repeat(5_000)]));
    writeMemory("-huge", big, Object.keys(big).map((f) => `- [${f}](${f})`).join("\n"));
    const key = (await h.imports.scan()).memories[0]!.key;
    h.imports.apply({ sessions: [], memories: [{ key, spaceId: h.realmSpaceId, profileId: null }], skills: [] });
    for (const f of Object.keys(big)) {
      expect(readFileSync(join(h.home, "memory", "imported", h.realmSpaceId, "huge", f), "utf8")).toHaveLength(5_000);
    }
    expect(h.memory.readDoc(h.realmSpaceId).length).toBeLessThan(100_000);
  });

  describe("index lines ARCHIVE.md already links", () => {
    const facts = { "old.md": "old body", "older.md": "older body", "live.md": "live body", "ARCHIVE.md": "- [Old](old.md)\n- [Older](older.md)" };
    const importedDoc = async (index: string, files: Record<string, string> = facts): Promise<string> => {
      writeMemory("-proj", files, index);
      const key = (await h.imports.scan()).memories[0]!.key;
      h.imports.apply({ sessions: [], memories: [{ key, spaceId: h.realmSpaceId, profileId: null }], skills: [] });
      return h.memory.readDoc(h.realmSpaceId);
    };

    it("skips a line whose every link is archived", async () => {
      const doc = await importedDoc("- [Old](old.md) and [Older](./older.md) — both archived\n- [Live](live.md) — the hook");
      expect(doc).not.toContain("both archived");
      expect(doc).toContain("the hook");
      // The file itself is still copied, and still reachable through the archive.
      expect(existsSync(join(h.home, "memory", "imported", h.realmSpaceId, "proj", "old.md"))).toBe(true);
    });

    it("keeps a line with one link the archive does not hold", async () => {
      const doc = await importedDoc("- [Old](old.md), see [Live](live.md) — half archived");
      expect(doc).toContain("half archived");
    });

    it("keeps a line with no links", async () => {
      const doc = await importedDoc("# Memory Index\n\nNotes kept by hand.\n- [Old](old.md)");
      expect(doc).toContain("Notes kept by hand.");
      expect(doc).not.toContain("[Old]");
    });

    it("does not fall back to listing every file when only archived lines were in the index", async () => {
      const doc = await importedDoc("- [Old](old.md)\n- [Older](older.md)");
      expect(doc).not.toContain("old.md");
      expect(doc).not.toContain("older.md");
    });

    it("skips nothing when the folder has no ARCHIVE.md", async () => {
      const { "ARCHIVE.md": _, ...noArchive } = facts;
      const doc = await importedDoc("- [Old](old.md) — first\n- [Older](older.md) — second", noArchive);
      expect(doc).toContain("first");
      expect(doc).toContain("second");
    });
  });
});

describe("ImportService.apply — skills", () => {
  let h: Harness;
  beforeEach(() => { h = harness(); });

  it("copies a skill into the library and leaves the source alone", () => {
    const source = join(h.roots.claude, "skills", "helper", "SKILL.md");
    write(source, "---\nname: helper\ndescription: helps with things\n---\nbody");
    write(join(h.roots.claude, "skills", "helper", "reference.md"), "extra file");

    const r = h.imports.apply({ sessions: [], memories: [], skills: ["helper"] });
    expect(r.skills[0]!.state).toBe("imported");
    expect(readFileSync(join(h.home, "skills", "helper", "SKILL.md"), "utf8")).toContain("helps with things");
    // The whole directory, not just the one file.
    expect(existsSync(join(h.home, "skills", "helper", "reference.md"))).toBe(true);
    expect(existsSync(source)).toBe(true);
  });

  it("never overwrites a library entry the user may have edited", () => {
    write(join(h.roots.claude, "skills", "helper", "SKILL.md"), "---\nname: helper\ndescription: the CLI's copy\n---\n");
    write(join(h.home, "skills", "helper", "SKILL.md"), "---\nname: helper\ndescription: MY edited copy\n---\n");
    const r = h.imports.apply({ sessions: [], memories: [], skills: ["helper"] });
    expect(r.skills[0]).toMatchObject({ state: "skipped", detail: "already in the library" });
    expect(readFileSync(join(h.home, "skills", "helper", "SKILL.md"), "utf8")).toContain("MY edited copy");
  });

  it("refuses a skill id that is not a plain directory name", () => {
    const r = h.imports.apply({ sessions: [], memories: [], skills: ["../../etc"] });
    expect(r.skills[0]!.state).toBe("failed");
  });
});
