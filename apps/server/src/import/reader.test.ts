import { beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tempDir } from "@realm/test-utils";
import serverBuild from "../../tsup.config";
import { openDatabase } from "../db/database";
import { dbPath } from "../paths";
import { MemoryService } from "../memory/service";
import type { RpcServer } from "../rpc/server";
import { EnvironmentsStore } from "../store/environments";
import { ItemsStore } from "../store/items";
import { ProfilesStore } from "../store/profiles";
import { ProjectsStore } from "../store/projects";
import { SessionEventsStore, SessionsStore } from "../store/sessions";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { scanSession, streamTranscriptBatches } from "./discover";
import { streamImport } from "./reader";
import { ImportService } from "./service";
import type { ImportRoots } from "./sources";

/** Every thread a scan starts, and whether it has gone. */
const threads = vi.hoisted(() => [] as { exited: boolean }[]);
vi.mock("node:worker_threads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:worker_threads")>();
  class Tracked extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      super(...args);
      const t = { exited: false };
      threads.push(t);
      this.once("exit", () => { t.exited = true; });
    }
  }
  return { ...actual, Worker: Tracked };
});
// The read a scan makes of each file on this thread when it has no worker to make it on.
vi.mock("./discover", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./discover")>();
  return { ...actual, scanSession: vi.fn(actual.scanSession), streamTranscriptBatches: vi.fn(actual.streamTranscriptBatches) };
});

const write = (path: string, text: string): void => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
const jsonl = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r)).join("\n");

const claude = (id: string, cwd: string, turns: number): string => jsonl([
  { type: "ai-title", aiTitle: `Session ${id}`, sessionId: id },
  ...Array.from({ length: turns }, (_, i) => [
    { type: "user", sessionId: id, cwd, timestamp: new Date(1_780_000_000_000 + i * 1000).toISOString(), message: { role: "user", content: `ask ${i}` } },
    { type: "assistant", sessionId: id, cwd, timestamp: new Date(1_780_000_000_000 + i * 1000 + 500).toISOString(), message: { id: `m${i}`, content: [{ type: "text", text: `answer ${i}` }] } },
  ]).flat(),
]);
const codex = (id: string, cwd: string, turns: number): string => jsonl([
  { timestamp: "2026-06-01T00:00:00Z", type: "session_meta", payload: { id, cwd, originator: "codex_cli" } },
  ...Array.from({ length: turns }, (_, i) => ({ timestamp: new Date(1_780_000_000_000 + i * 1000).toISOString(), type: "event_msg", payload: { type: "user_message", message: `codex ask ${i}` } })),
]);

/** A history with what a scan has to get right: two projects, a Codex thread rewritten into two files,
 *  and files that cannot be read. */
function service(reader: URL | null) {
  const home = tempDir("realm-reader-home-");
  const src = tempDir("realm-reader-src-");
  const roots: ImportRoots = { claude: join(src, "claude"), codex: join(src, "codex"), cursor: join(src, "cursor"), extraSkillDirs: [], mcpConfigs: [] };
  const app = join(src, "work", "app"), site = join(src, "work", "site");
  mkdirSync(app, { recursive: true });
  mkdirSync(site, { recursive: true });
  for (let i = 0; i < 6; i++) write(join(roots.claude, "projects", "-work-app", `a${i}.jsonl`), claude(`a${i}`, app, i + 1));
  write(join(roots.claude, "projects", "-work-site", "s0.jsonl"), claude("s0", site, 3));
  write(join(roots.claude, "projects", "-work-site", "broken.jsonl"), "not json\n");
  write(join(roots.codex, "sessions", "2026", "06", "01", "rollout-1.jsonl"), codex("thread", site, 2));
  write(join(roots.codex, "sessions", "2026", "06", "02", "rollout-2.jsonl"), codex("thread", site, 5));
  write(join(roots.codex, "sessions", "2026", "06", "02", "rollout-3.jsonl"), "");

  const db = openDatabase(dbPath(home));
  const profiles = new ProfilesStore(db), spaces = new SpacesStore(db, home), settings = new SettingsStore(db), environments = new EnvironmentsStore(db);
  profiles.create({ name: "Work", icon: "briefcase", color: "#111111" });
  const memory = new MemoryService({ home, settings, environments, scopes: { profileIdOf: (id) => spaces.get(id)?.profileId ?? null } });
  return new ImportService({
    home, db, rpc: { broadcast: () => {} } as unknown as RpcServer, spaces, profiles, projects: new ProjectsStore(db), environments,
    sessions: new SessionsStore(db), events: new SessionEventsStore(db), items: new ItemsStore(db), settings, memory, roots, reader,
    moveSession: () => { throw new Error("nothing moves here"); }, userHome: src,
  });
}

/** A worker file, beside a package.json that makes it a module as the server's own folder does. */
function workerFile(name: string, body: string): URL {
  const dir = tempDir("realm-reader-bad-");
  writeFileSync(join(dir, "package.json"), `{ "type": "module" }`);
  writeFileSync(join(dir, name), body);
  return pathToFileURL(join(dir, name));
}

describe("the import scan's thread", () => {
  let built: URL;
  beforeAll(async () => {
    const out = tempDir("realm-import-reader-");
    const { build } = await import("tsup");
    // The server's own build of the worker, with everything bundled since nothing is installed beside it.
    const entry = (serverBuild as { entry: Record<string, string> }).entry["import-reader"]!;
    await build({ ...serverBuild, entry: { "import-reader": join(import.meta.dirname, "../..", entry) }, outDir: out,
      noExternal: [/.*/], outExtension: () => ({ js: ".js" }), silent: true, config: false, sourcemap: false });
    writeFileSync(join(out, "package.json"), `{ "type": "module" }`);
    built = pathToFileURL(join(out, "import-reader.js"));
  }, 60_000);

  it("reads every transcript there, finds what this thread finds, and goes when done", async () => {
    const here = await service(null).scan();
    vi.mocked(scanSession).mockClear();
    threads.length = 0;

    const there = await service(built).scan();

    expect(scanSession).not.toHaveBeenCalled();
    expect(threads).toEqual([{ exited: true }]);
    const view = (s: typeof here) => ({
      sessions: s.sessions.map(({ key, path, cwd, match, project, ...rest }) => ({ key: key.split("/").slice(-1)[0], ...rest, match: match.spaceId, project: project?.name })),
      sources: s.sources.map(({ root, ...rest }) => rest),
    });
    expect(view(there)).toEqual(view(here));
    expect(there.sessions).toHaveLength(9);
    expect(there.sessions.filter((s) => s.duplicate)).toHaveLength(1);
    expect(there.sources.map((s) => s.unreadable)).toEqual([1, 1, 0]);
  }, 30_000);

  it("brings over the sources setup asked for, and only those", async () => {
    const imports = service(built);
    imports.startSessionImport(undefined, ["claude"]);
    await vi.waitFor(() => expect(imports.sessionImportStatus()?.phase).not.toMatch(/scanning|importing/), { timeout: 20_000 });
    const status = imports.sessionImportStatus()!;
    expect(status.phase).toBe("completed");
    expect(status.sources.map((s) => [s.source, s.imported, s.unreadable])).toEqual([["claude", 7, 1], ["codex", 0, 0], ["cursor", 0, 0]]);
    expect(scanSession).not.toHaveBeenCalled();
  }, 30_000);

  it("encodes a batch on the worker and stops it when the consumer cancels", async () => {
    const path = join(tempDir("realm-reader-history-"), "history.jsonl");
    write(path, claude("history", "/project", 5).replace("answer 0", "answer ".repeat(800)));
    const abort = new AbortController();
    vi.mocked(streamTranscriptBatches).mockClear();
    threads.length = 0;

    const stream = streamImport(built, {
      sessions: [{ key: path, path, source: "claude", agentKind: "claude" }],
      batchEvents: 2,
      now: 0,
    }, abort.signal);
    try {
      const first = await stream.next();
      expect(first.value).toMatchObject({
        index: 0,
        chunk: { kind: "batch", first: true, events: [
          { type: "user_message", payload: expect.any(String) },
          { type: "assistant_text", payload: expect.any(Uint8Array) },
        ] },
      });
      expect(streamTranscriptBatches).not.toHaveBeenCalled();
      abort.abort();
      await expect(stream.next()).rejects.toMatchObject({ name: "AbortError" });
      expect(threads).toEqual([{ exited: true }]);
    } finally {
      await stream.return(undefined);
    }
  });

  it.each([
    ["throws", 'throw new Error("no disk");', "the session import failed: no disk"],
    ["quits", "process.exit(3);", "the session import stopped (3)"],
  ])("fails an import whose worker %s", async (name, body, message) => {
    threads.length = 0;
    const stream = streamImport(workerFile(name + ".js", body), {
      sessions: [{ key: "history", path: "/unused", source: "claude", agentKind: "claude" }],
      now: 0,
    }, new AbortController().signal);
    await expect(stream.next()).rejects.toThrow(message);
    expect(threads).toEqual([{ exited: true }]);
  });

  it("stops the thread when the server closes during a scan", async () => {
    threads.length = 0;
    const imports = service(built);
    const scan = imports.scan();
    await imports.close();
    await expect(scan).rejects.toThrow();
    expect(threads).toEqual([{ exited: true }]);
  });

  it("stops a thread that is still on one long file when the server closes", async () => {
    threads.length = 0;
    const imports = service(workerFile("stuck.js", `setInterval(() => {}, 1000);`));
    const scan = imports.scan();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await imports.close();
    await expect(scan).rejects.toThrow();
    expect(threads).toEqual([{ exited: true }]);
  });

  it("fails the scan, rather than waiting, when the thread throws or quits", async () => {
    await expect(service(workerFile("throws.js", `throw new Error("no disk");`)).scan()).rejects.toThrow("the import scan failed: no disk");
    await expect(service(workerFile("quits.js", `process.exit(3);`)).scan()).rejects.toThrow("the import scan stopped (3)");
  });
});
