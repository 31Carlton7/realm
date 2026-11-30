import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { WorktreeStatus } from "@realm/contracts";
import { allocationMeasurer, extentMeasurer, type DiskQuery, type Measurer } from "./measure";
import { StorageService, partitionFolder, transcriptCwd, type StorageWorktree } from "./service";

/**
 * Settings ▸ Storage's server half. What must die here: a cleanup that takes a worktree holding work
 * (uncommitted files, commits no remote has, a session in it), one that deletes realm.db rather than
 * compacting it, a delete that reaches outside its row's folder or takes what the row no longer
 * lists, and a "freed" that counts blocks the rest of the disk keeps.
 */

type Tree = StorageWorktree & { status: Partial<WorktreeStatus>; unpushed: number | null };

function setup(o: { trees?: Tree[]; busy?: boolean; free?: number; measurer?: Measurer; claude?: boolean; browser?: boolean } = {}) {
  const home = tempDir("realm-storage-");
  const trees = o.trees ?? [];
  for (const t of trees) mkdirSync(t.path, { recursive: true });
  const removed: string[] = [];
  const compacted: number[] = [];
  const queries: DiskQuery[][] = [];
  const base = o.measurer ?? allocationMeasurer();
  const measurer: Measurer = { method: base.method, measure: (q) => { queries.push(q); return base.measure(q); } };
  const claudeDir = o.claude ? join(home, "user", ".claude") : null;
  const browserDataDir = o.browser ? join(home, "user", "userData") : null;
  const service = new StorageService({
    home, dbPath: join(home, "realm.db"),
    dbPages: () => ({ free: o.free ?? 0, pageSize: 4096 }),
    compact: () => { compacted.push(1); return { ran: true }; },
    busy: () => o.busy ?? false,
    worktrees: {
      list: () => trees.map(({ id, spaceId, path, branch }) => ({ id, spaceId, path, branch })),
      primaryOf: () => join(home, "primary"),
      status: async (id) => {
        const t = trees.find((x) => x.id === id)!;
        return { environmentId: id, path: t.path, branch: t.branch, present: true, dirtyFiles: 0, unpushedCommits: 0, removable: true, blockedBy: null, ...t.status };
      },
      unpushed: async (path) => trees.find((t) => t.path === path)!.unpushed,
      remove: async (id) => { removed.push(id); },
    },
    browserDataDir,
    partitions: () => [{ name: "Work", browserPartition: "persist:browser" }, { name: "Home", browserPartition: "persist:browser-01M07E010X" }],
    laya: null,
    claudeDir,
    pnpmStore: join(home, "pnpm-store"),
    measurer,
  });
  mkdirSync(join(home, "primary"), { recursive: true });
  mkdirSync(join(home, "pnpm-store"), { recursive: true });
  return { home, service, removed, compacted, queries, claudeDir, browserDataDir };
}

const tree = (home: string, name: string, o: Partial<Tree> = {}): Tree =>
  ({ id: `env-${name}`, spaceId: "sp1", path: join(home, "worktrees", "sp1", name), branch: `realm/${name}`, status: {}, unpushed: 0, ...o });

/** A worktree list made against a home the setup has not made yet: the paths are filled in after. */
function withTrees(make: (home: string) => Tree[], o: Parameters<typeof setup>[0] = {}) {
  const home = tempDir("realm-storage-trees-");
  const trees = make(home);
  return { ...setup({ ...o, trees }), trees };
}

describe("worktrees", () => {
  it("takes only one that is clean, pushed and idle, and says why each other one stays", async () => {
    const { service, trees } = withTrees((h) => [
      tree(h, "clean"),
      tree(h, "dirty", { status: { dirtyFiles: 2 } }),
      tree(h, "local", { unpushed: 1 }),
      tree(h, "busy", { status: { removable: false, blockedBy: "ENVIRONMENT_IN_USE" } }),
      tree(h, "unknown", { unpushed: null }),
    ]);
    const row = (await service.report()).items.find((i) => i.kind === "worktrees")!;
    const kept = Object.fromEntries(row.entries.map((e) => [e.label, e.keptBecause]));
    expect(kept).toEqual({
      "realm/clean": null,
      "realm/dirty": "Has 2 uncommitted files",
      "realm/local": "Has 1 unpushed commit",
      "realm/busy": "A session still uses it",
      "realm/unknown": "Git could not say whether it is pushed",
    });
    expect(trees).toHaveLength(5);
  });

  it("asks what each frees with the other worktrees, the main checkout and pnpm's store kept", async () => {
    const { home, service, queries, trees } = withTrees((h) => [tree(h, "a"), tree(h, "b", { status: { dirtyFiles: 1 } })]);
    const row = (await service.report()).items.find((i) => i.kind === "worktrees")!;
    const a = row.entries.find((e) => e.id === "env-a")!;
    expect(a.keep).toEqual([trees[1]!.path, join(home, "primary"), join(home, "pnpm-store")]);
    // The button's total: what is taken, with everything that stays kept.
    expect(queries[0]).toContainEqual({ targets: [trees[0]!.path], keep: [trees[1]!.path, join(home, "primary"), join(home, "pnpm-store")] });
  });

  it("checks each one again before removing it, and refuses one that has gained work since", async () => {
    const { service, removed, trees } = withTrees((h) => [tree(h, "a"), tree(h, "b")]);
    await service.report();
    trees[1]!.status = { dirtyFiles: 3 };
    const r = await service.clean("worktrees", ["env-a", "env-b", "env-nobody"]);
    expect(removed).toEqual(["env-a"]);
    expect(r.cleaned).toEqual(["env-a"]);
    expect(r.refused).toEqual([{ id: "env-b", reason: "Has 3 uncommitted files" }, { id: "env-nobody", reason: "Realm has no record of it" }]);
  });

  it("lists a folder Realm has no row for, and never removes it", async () => {
    const { home, service, removed } = setup();
    const stray = join(home, "worktrees", "sp9", "perf-exploration");
    mkdirSync(stray, { recursive: true });
    const row = (await service.report()).items.find((i) => i.kind === "worktrees")!;
    expect(row.entries).toMatchObject([{ id: stray, keptBecause: "Realm has no record of it" }]);
    expect(row.freedBytes).toBe(0);
    expect((await service.clean("worktrees", [stray])).refused).toHaveLength(1);
    expect(removed).toEqual([]);
    expect(existsSync(stray)).toBe(true);
  });
});

describe("realm.db", () => {
  it("offers its unused pages, and its cleanup is a compaction, never a delete", async () => {
    const { home, service, compacted } = setup({ free: 25 });
    writeFileSync(join(home, "realm.db"), "x".repeat(10_000));
    const row = (await service.report()).items.find((i) => i.kind === "database")!;
    expect(row.entries).toMatchObject([{ id: "free-pages", bytes: 25 * 4096, freedBytes: 25 * 4096, keptBecause: null }]);
    expect(row.freedBytes).toBe(25 * 4096);
    expect(await service.clean("database", ["free-pages"])).toEqual({ cleaned: ["free-pages"], refused: [] });
    expect(compacted).toHaveLength(1);
    expect(existsSync(join(home, "realm.db"))).toBe(true);
  });

  it("does not compact while an agent is working", async () => {
    const { service, compacted } = setup({ free: 25, busy: true });
    const row = (await service.report()).items.find((i) => i.kind === "database")!;
    expect(row.freedBytes).toBe(0);
    expect((await service.clean("database", ["free-pages"])).refused).toEqual([{ id: "free-pages", reason: "An agent is working" }]);
    expect(compacted).toEqual([]);
  });
});

describe("backups and transcripts", () => {
  it("deletes only the backups it listed, and nothing outside the folder", async () => {
    const { home, service } = setup();
    mkdirSync(join(home, "backups", "pre-v0.4.0"), { recursive: true });
    writeFileSync(join(home, "backups", "pre-v0.4.0", "realm.db"), "x".repeat(5000));
    writeFileSync(join(home, "backups", "realm-before.db"), "y".repeat(5000));
    writeFileSync(join(home, "keep.txt"), "z");
    const row = (await service.report()).items.find((i) => i.kind === "backups")!;
    expect(row.entries.map((e) => e.label).sort()).toEqual(["pre-v0.4.0", "realm-before.db"]);
    // A backup's blocks still shared with the home it came from are not counted as freed.
    const pre = row.entries.find((e) => e.label === "pre-v0.4.0")!;
    expect(pre.keep).toEqual(expect.arrayContaining([join(home, "backups", "realm-before.db"), join(home, "keep.txt")]));
    expect(pre.keep).not.toContain(join(home, "backups"));
    const r = await service.clean("backups", [join(home, "backups", "pre-v0.4.0"), join(home, "keep.txt"), join(home, "backups", "..", "keep.txt")]);
    expect(r.cleaned).toEqual([join(home, "backups", "pre-v0.4.0")]);
    expect(r.refused.map((x) => x.reason)).toEqual(["Not in this list any more", "Not in this list any more"]);
    expect(existsSync(join(home, "keep.txt"))).toBe(true);
    expect(existsSync(join(home, "backups", "realm-before.db"))).toBe(true);
  });

  it("lists the transcripts of worktrees under this home that are gone, and no others", async () => {
    const { home, service, claudeDir } = setup({ claude: true });
    const projects = join(claudeDir!, "projects");
    const folder = (name: string, cwd: string) => {
      mkdirSync(join(projects, name), { recursive: true });
      writeFileSync(join(projects, name, "s.jsonl"), `${JSON.stringify({ type: "user", cwd, message: "hi" })}\n`);
      return join(projects, name);
    };
    const gone = folder("gone", join(home, "worktrees", "sp1", "old"));
    folder("alive", join(home, "worktrees", "sp1", "alive"));
    mkdirSync(join(home, "worktrees", "sp1", "alive"), { recursive: true });
    folder("elsewhere", "/Users/someone/project-that-moved");
    const row = (await service.report()).items.find((i) => i.kind === "transcripts")!;
    expect(row.entries.map((e) => e.path)).toEqual([gone]);
    const r = await service.clean("transcripts", [gone, join(projects, "alive"), join(projects, "elsewhere")]);
    expect(r.cleaned).toEqual([gone]);
    expect(r.refused).toHaveLength(2);
    expect(existsSync(join(projects, "alive"))).toBe(true);
    expect(existsSync(join(projects, "elsewhere"))).toBe(true);
  });

  it("reads a transcript's folder from its newest file, escapes and all", () => {
    const dir = tempDir("realm-storage-cwd-");
    writeFileSync(join(dir, "a.jsonl"), `{"cwd":"/Users/x/a \\"b\\"","type":"user"}\n`);
    expect(transcriptCwd(dir)).toBe('/Users/x/a "b"');
    expect(transcriptCwd(tempDir("realm-storage-cwd-"))).toBeNull();
  });
});

describe("browser data", () => {
  it("lists each profile's Service Worker storage, named for its profile, and leaves the clear to the app", async () => {
    const { service, browserDataDir } = setup({ browser: true });
    for (const p of ["browser", "browser-01m07e010x", "browser-gone"]) {
      mkdirSync(join(browserDataDir!, "Partitions", p, "Service Worker", "CacheStorage"), { recursive: true });
      writeFileSync(join(browserDataDir!, "Partitions", p, "Service Worker", "CacheStorage", "blob"), "x".repeat(3000));
    }
    const row = (await service.report()).items.find((i) => i.kind === "browser")!;
    expect(Object.fromEntries(row.entries.map((e) => [e.id, [e.label, e.keptBecause]]))).toEqual({
      "browser": ["Work", null], "browser-01m07e010x": ["Home", null], "browser-gone": ["browser-gone", "No profile uses it"],
    });
    expect((await service.clean("browser", ["browser"])).refused).toEqual([{ id: "browser", reason: "Browser data is cleared by the app" }]);
    expect(partitionFolder("persist:browser-01M07E010X")).toBe("browser-01m07e010x");
  });
});

describe("the report", () => {
  it("is kept for a minute however often it is asked, and measured again when asked fresh", async () => {
    const { service, queries } = setup();
    await service.report();
    await service.report();
    expect(queries).toHaveLength(1);
    await service.report({ fresh: true });
    expect(queries).toHaveLength(2);
  });

  it("never answers a request made after a cleanup with a measurement that started before it", async () => {
    const { home, service } = setup();
    mkdirSync(join(home, "backups"), { recursive: true });
    writeFileSync(join(home, "backups", "b.db"), "x");
    const before = service.report({ fresh: true });
    await service.clean("backups", [join(home, "backups", "b.db")]);
    const after = await service.report({ fresh: true });
    await before;
    expect(after.items.find((i) => i.kind === "backups")!.entries).toEqual([]);
  });

  it("measures again after a cleanup", async () => {
    const { home, service, queries } = setup();
    mkdirSync(join(home, "backups"), { recursive: true });
    writeFileSync(join(home, "backups", "b.db"), "x");
    await service.report();
    await service.clean("backups", [join(home, "backups", "b.db")]);
    await service.report();
    expect(queries).toHaveLength(2);
  });
});

/** The helper itself, where it is built: a clone frees only what is its own. */
const helper = resolve(__dirname, "../../../desktop/native/bin/diskusage");
describe.skipIf(process.platform !== "darwin" || !existsSync(helper))("the diskusage helper", () => {
  it("counts a clone once, and frees only the blocks nothing kept shares", async () => {
    const dir = tempDir("realm-storage-du-");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "big"), Buffer.alloc(2_000_000, 7));
    execFileSync("cp", ["-c", "-R", join(dir, "src"), join(dir, "clone")]);
    writeFileSync(join(dir, "clone", "own"), Buffer.alloc(500_000, 9));
    const [alone, kept] = await extentMeasurer(helper).measure([
      { targets: [join(dir, "clone")], keep: [] },
      { targets: [join(dir, "clone")], keep: [join(dir, "src")] },
    ]);
    expect(alone!.physical).toBe(2_500_000);
    expect(kept!.freed).toBe(500_000);
    expect(kept!.allocated).toBeGreaterThanOrEqual(2_500_000);
  });
});
