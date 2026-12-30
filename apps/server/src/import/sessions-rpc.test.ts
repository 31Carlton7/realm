import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SessionImportProgressSchema, type ImportScan, type ImportSource, type SessionImportProgress, type SessionImportStatus } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

let app: App | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllEnvs();
});

function write(path: string, transcript: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, transcript);
  return path;
}

function claude(id: string, cwd: string, reply = "Checkout is clean") {
  return `{"type":"user","sessionId":${JSON.stringify(id)},"cwd":${JSON.stringify(cwd)},"message":{"role":"user","content":"Check the checkout"}}
{"type":"assistant","sessionId":${JSON.stringify(id)},"cwd":${JSON.stringify(cwd)},"message":{"id":"reply","content":[{"type":"text","text":${JSON.stringify(reply)}}]}}`;
}

function codex(id: string, cwd: string) {
  return `{"timestamp":"2026-12-01T00:00:00Z","type":"session_meta","payload":{"id":${JSON.stringify(id)},"cwd":${JSON.stringify(cwd)}}}
{"timestamp":"2026-12-01T00:00:01Z","type":"event_msg","payload":{"type":"user_message","message":"Read the notes"}}
{"timestamp":"2026-12-01T00:00:02Z","type":"event_msg","payload":{"type":"agent_message","message":"Notes read"}}`;
}

async function fixtureApp() {
  const home = tempDir("realm-import-rpc-");
  const claudeDir = join(home, "user", ".claude");
  const codexHome = join(home, "user", ".codex");
  const realm = join(home, "realm");
  mkdirSync(realm);
  vi.stubEnv("REALM_BUNDLED_SKILLS", join(home, "no-bundle"));
  app = await createApp({
    home: realm, port: 0, userHome: join(home, "user"), claudeDir, codexHome, claudeTemporaryRoots: [],
  });
  const { db, rpc } = app;
  const status = async () => await rpc.call("import.sessions.status", {}) as SessionImportStatus | null;
  const start = async (sources?: ImportSource[]) => await rpc.call("import.sessions.start", sources ? { sources } : {}) as SessionImportProgress;
  const scan = async () => await rpc.call("import.scan", {}) as ImportScan;
  const pending = async () => Object.fromEntries((await scan()).sources.map((s) => [s.source, s.pending]));
  const engines = () => (db.prepare("SELECT agent_kind FROM sessions ORDER BY agent_kind").all() as { agent_kind: string }[]).map((r) => r.agent_kind);
  const finish = async () => {
    await waitFor(async () => ["completed", "failed", "cancelled"].includes((await status())?.phase ?? ""), { timeout: 10_000 });
    return (await status())!;
  };
  return {
    rpc, db, home, start, status, finish, pending, engines,
    claudePath: (name: string) => join(claudeDir, "projects", "fixture", `${name}.jsonl`),
    codexPath: (name: string) => join(codexHome, "sessions", "2026", "12", "01", `rollout-${name}.jsonl`),
  };
}

it("imports from both engines into project spaces and deduplicates a moved archive by engine id", async () => {
  const { rpc, db, home, start, status, finish, claudePath, codexPath } = await fixtureApp();
  const existing = join(home, "real", "web");
  mkdirSync(existing, { recursive: true });
  const gone = join(home, "deleted", "web");
  const unknown = join(home, "other", "web");
  mkdirSync(unknown, { recursive: true });

  const claudeText = claude("shared-id", existing);
  const original = write(claudePath("existing"), claudeText);
  const archive = write(codexPath("gone"), codex("shared-id", gone));
  write(codexPath("older-copy"), codex("shared-id", gone).split("\n").slice(0, 2).join("\n"));
  write(claudePath("new-space"), claude("new-id", unknown));
  write(claudePath("malformed"), "{truncated");

  const [profile] = await rpc.call("profiles.list", {}) as { id: string }[];
  const knownSpace = await rpc.call("spaces.create", { profileId: profile!.id, name: "Registered" }) as { id: string };
  await rpc.call("projects.create", { spaceId: knownSpace.id, name: "web", rootPath: existing });
  expect(await status()).toBeNull();

  const progress: SessionImportProgress[] = [];
  const off = rpc.onBroadcast((event, payload) => {
    if (event === "import.sessions.progress") progress.push(SessionImportProgressSchema.parse(payload));
  });
  const job = await start();
  expect(job.phase).toBe("scanning");
  expect(await start()).toEqual(job);
  expect(db.prepare("SELECT id FROM sessions").all()).toEqual([]);

  const result = await finish();
  expect(result).toMatchObject({ jobId: job.jobId, phase: "completed", imported: 3, projectsImported: 3, error: null });
  expect(result.sources).toMatchObject([
    { source: "claude", available: true, done: 2, total: 2, imported: 2, unreadable: 1 },
    { source: "codex", available: true, done: 1, total: 1, imported: 1, unreadable: 0 },
    { source: "cursor", available: false, done: 0, total: 0 },
  ]);
  expect(result.projects).toEqual(expect.arrayContaining([
    { cwd: existing, sessions: 1 }, { cwd: gone, sessions: 1 }, { cwd: unknown, sessions: 1 },
  ]));
  expect(progress.map((p) => [p.phase, p.imported])).toEqual([
    ["scanning", 0], ["importing", 0], ["importing", 1], ["importing", 2], ["importing", 3], ["completed", 3],
  ]);
  off();

  const rows = db.prepare("SELECT id, space_id, agent_kind, provider_session_id, last_event_seq FROM sessions").all() as {
    id: string; space_id: string; agent_kind: string; provider_session_id: string | null; last_event_seq: number;
  }[];
  const existingSession = rows.find((s) => s.provider_session_id === "shared-id")!;
  const archiveSession = rows.find((s) => s.agent_kind === "codex")!;
  const newSession = rows.find((s) => s.provider_session_id === "new-id")!;
  expect(existingSession).toMatchObject({ space_id: knownSpace.id, agent_kind: "claude" });
  expect(archiveSession).toMatchObject({ provider_session_id: null });
  expect(new Set(rows.map((s) => s.space_id)).size).toBe(3);
  expect(db.prepare("SELECT name FROM spaces WHERE id = ?").get(newSession.space_id)).toMatchObject({ name: "web" });
  const events = await rpc.call("sessions.events", { id: archiveSession.id });
  expect(events).toMatchObject([
    // The archive's folder is gone; the handshake is where the path it ran in is still written.
    { event: { type: "init", payload: { providerSessionId: "shared-id", cwd: gone } } },
    { event: { type: "user_message", payload: { text: "Read the notes" } } },
    { seq: archiveSession.last_event_seq, event: { type: "assistant_text", payload: { text: "Notes read" } } },
  ]);
  expect(readFileSync(original, "utf8")).toBe(claudeText);
  expect(readFileSync(archive, "utf8")).toBe(codex("shared-id", gone));

  renameSync(archive, codexPath("moved"));
  await start();
  expect(await finish()).toMatchObject({ phase: "completed", imported: 0, projectsImported: 0, projects: [] });

  write(codexPath("new-archive"), codex("later", gone));
  await start();
  const later = await finish();
  expect(later).toMatchObject({ phase: "completed", imported: 1, projectsImported: 1 });
  expect(db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE space_id = ?").get(archiveSession.space_id)).toEqual({ count: 2 });
}, 20_000);

it("cancels between transcripts and retries the remainder of a large discovery", async () => {
  const { rpc, db, home, start, finish, claudePath } = await fixtureApp();
  const total = 600;
  for (let i = 0; i < total; i++) write(claudePath(String(i)), claude(String(i), join(home, "archived")));

  let cancel: Promise<unknown> | undefined;
  const off = rpc.onBroadcast((event, payload) => {
    if (event !== "import.sessions.progress") return;
    const progress = SessionImportProgressSchema.parse(payload);
    if (progress.phase === "importing" && progress.imported === 1) {
      cancel = rpc.call("import.sessions.cancel", { jobId: progress.jobId });
    }
  });
  const job = await start();
  const cancelled = await finish();
  off();
  expect(await cancel).toEqual({ ok: true });
  expect(cancelled).toMatchObject({
    jobId: job.jobId, phase: "cancelled", imported: 1, projectsImported: 1,
    projects: [{ cwd: join(home, "archived"), sessions: total }],
  });
  expect(cancelled.sources[0]).toMatchObject({ source: "claude", done: 1, total, imported: 1 });
  expect(db.prepare("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: 1 });
  expect(db.prepare("SELECT COUNT(*) AS count FROM session_events").get()).toEqual({ count: 3 });

  const restart = await start();
  expect(restart.jobId).not.toBe(job.jobId);
  expect(await rpc.call("import.sessions.cancel", { jobId: job.jobId })).toEqual({ ok: false });
  const complete = await finish();
  expect(complete).toMatchObject({ jobId: restart.jobId, phase: "completed", imported: total - 1, projectsImported: 1 });
  expect(complete.sources[0]).toMatchObject({ source: "claude", done: total - 1, total: total - 1 });
  expect(db.prepare("SELECT COUNT(*) AS count FROM sessions").get()).toEqual({ count: total });
  expect(db.prepare("SELECT COUNT(*) AS count FROM spaces").get()).toEqual({ count: 1 });
}, 25_000);

it("rolls back a failed transcript write and can retry the same engine id", async () => {
  const { db, home, start, finish, claudePath } = await fixtureApp();
  write(claudePath("retry"), claude("retry", join(home, "archive")));
  const spaceFolder = join(home, "realm", "personal", "archive");
  db.exec(`CREATE TRIGGER test_reject_reply BEFORE INSERT ON session_events
    WHEN NEW.type = 'assistant_text' BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  await start();
  const failed = await finish();
  expect(failed.sources[0]).toMatchObject({ total: 1, done: 1, imported: 0, failed: 1 });
  expect(db.prepare("SELECT id FROM spaces").all()).toEqual([]);
  expect(db.prepare("SELECT id FROM sessions").all()).toEqual([]);
  expect(db.prepare("SELECT seq FROM session_events").all()).toEqual([]);
  expect(existsSync(spaceFolder)).toBe(false);

  db.exec("DROP TRIGGER test_reject_reply");
  await start();
  expect(await finish()).toMatchObject({ phase: "completed", imported: 1, projectsImported: 1 });
  expect(db.prepare("SELECT seq FROM session_events").all()).toHaveLength(3);
  expect(existsSync(spaceFolder)).toBe(true);
}, 15_000);

it("brings only the sources asked for, still naming all three, and every source when none are named", async () => {
  const { home, start, finish, engines, claudePath, codexPath } = await fixtureApp();
  write(claudePath("one"), claude("one", join(home, "work")));
  write(codexPath("two"), codex("two", join(home, "work")));

  await start(["codex"]);
  const codexOnly = await finish();
  expect(codexOnly.sources).toMatchObject([
    { source: "claude", total: 0, done: 0, imported: 0 },
    { source: "codex", total: 1, done: 1, imported: 1 },
    { source: "cursor", total: 0, done: 0, imported: 0 },
  ]);
  expect(engines()).toEqual(["codex"]);

  await start();
  expect(await finish()).toMatchObject({ phase: "completed", imported: 1 });
  expect(engines()).toEqual(["claude", "codex"]);
}, 15_000);

it("counts in the scan exactly what the import then brings: not the imported, not a shorter copy of a thread", async () => {
  const { home, start, finish, pending, engines, claudePath, codexPath } = await fixtureApp();
  const work = join(home, "work");
  write(claudePath("a"), claude("a", work));
  write(claudePath("b"), claude("b", work));
  write(codexPath("thread"), codex("thread", work));
  // The same thread written again shorter, as Codex does on a resume: one conversation, not two.
  write(codexPath("thread-older"), codex("thread", work).split("\n").slice(0, 2).join("\n"));
  write(codexPath("other"), codex("other", work));
  write(claudePath("broken"), "{truncated");

  await start(["claude"]);
  await finish();
  // Claude's two are in now; Codex holds two conversations in three files.
  write(claudePath("c"), claude("c", work));
  const counted = await pending();
  expect(counted).toEqual({ claude: 1, codex: 2, cursor: 0 });

  await start();
  const brought = await finish();
  expect(Object.fromEntries(brought.sources.map((s) => [s.source, s.total]))).toEqual(counted);
  expect(Object.fromEntries(brought.sources.map((s) => [s.source, s.imported]))).toEqual(counted);
  expect(engines()).toEqual(["claude", "claude", "claude", "codex", "codex"]);
  expect(await pending()).toEqual({ claude: 0, codex: 0, cursor: 0 });
}, 15_000);

it("started again after a failure, brings only the sessions still missing", async () => {
  const { db, home, start, finish, engines, claudePath } = await fixtureApp();
  // A folder that is still there, so each session keeps its engine id.
  const work = join(home, "work");
  mkdirSync(work, { recursive: true });
  write(claudePath("kept"), claude("kept", work, "Kept"));
  write(claudePath("refused"), claude("refused", work, "Refused"));
  db.exec(`CREATE TRIGGER test_reject_one BEFORE INSERT ON session_events
    WHEN NEW.payload_json LIKE '%Refused%' BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  await start();
  expect((await finish()).sources[0]).toMatchObject({ total: 2, imported: 1, failed: 1 });
  expect(engines()).toEqual(["claude"]);

  db.exec("DROP TRIGGER test_reject_one");
  await start();
  const retried = await finish();
  expect(retried.sources[0]).toMatchObject({ total: 1, imported: 1, failed: 0 });
  expect(db.prepare("SELECT provider_session_id AS id FROM sessions ORDER BY id").all()).toEqual([{ id: "kept" }, { id: "refused" }]);
}, 15_000);

it("names the newest conversation brought over in its progress, as soon as it lands", async () => {
  /* THE mutants: `latest` follows the import's order rather than when each conversation happened, or
     arrives only with the last report, after the first session had nothing to offer. */
  const { rpc, home, start, finish, codexPath } = await fixtureApp();
  const folder = join(home, "real", "app");
  mkdirSync(folder, { recursive: true });
  write(codexPath("newer"), codex("newer", folder).replaceAll("2026-12-01", "2026-12-20"));
  write(codexPath("older"), codex("older", folder));
  const progress: SessionImportProgress[] = [];
  const off = rpc.onBroadcast((event, payload) => {
    if (event === "import.sessions.progress") progress.push(SessionImportProgressSchema.parse(payload));
  });
  await start();
  await finish();
  off();
  const first = progress.find((p) => p.imported === 1)!;
  expect(first.latest).toMatchObject({ title: expect.any(String) });
  const last = progress.at(-1)!.latest!;
  const events = await rpc.call("sessions.events", { id: last.sessionId }) as { event: { type: string; payload: { providerSessionId?: string } } }[];
  expect(events[0]!.event.payload.providerSessionId).toBe("newer");
  expect(last.at).toBe(Date.parse("2026-12-20T00:00:02Z"));
}, 20_000);
