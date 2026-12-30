import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { LOG_LIMIT, LatexCompiler, capLog, resolveProject, type CompileChild, type SpawnCompile } from "./compile";

// Every process here is a fake: nothing in this file can reach a real process.kill. The real
// compile, replace and timeout run against Tectonic in latex.live.test.ts, on a GitHub runner.

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(public pid: number | undefined) { super(); }
  exit(code: number | null) { this.emit("close", code, null); }
}

interface Spawned { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; detached: boolean; child: FakeChild; out: string }

let root: string;
let home: string;
let project: string;
beforeEach(() => {
  root = realpathSync(tempDir("realm-latex-compile-"));
  home = join(root, "realm-home");
  project = join(root, "paper");
  mkdirSync(join(project, "sections"), { recursive: true });
  writeFileSync(join(project, "main.tex"), "\\documentclass{article}\n");
  writeFileSync(join(project, "sections", "model.tex"), "x\n");
  mkdirSync(join(home, "latex", "tectonic-0.17.0"), { recursive: true });
  // A seed already filled, so only the tests about the seed see its compile.
  mkdirSync(join(seedDir(), "cache", "formats"), { recursive: true });
  writeFileSync(join(seedDir(), "cache", "formats", "latex.fmt"), "seed format");
  writeFileSync(join(seedDir(), "ready"), "");
});

const seedDir = () => join(home, "latex", "seed");
const caches = () => join(home, "latex", "caches");

function harness(o: { platform?: string; confined?: boolean; installed?: boolean; pid?: (n: number) => number | undefined } = {}) {
  const spawned: Spawned[] = [];
  const signals: [number, NodeJS.Signals][] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let next = 4000;
  const spawn: SpawnCompile = (command, args, opts) => {
    const n = next++;
    const child = new FakeChild(o.pid ? o.pid(n) : n);
    const out = args[args.indexOf("--outdir") + 1]!;
    spawned.push({ command, args, ...opts, child, out });
    return child as unknown as CompileChild;
  };
  const compiler = new LatexCompiler({
    home, userHome: join(root, "someone"), platform: o.platform ?? "linux",
    binary: () => join(home, "latex", "tectonic-0.17.0", "tectonic"),
    installed: () => o.installed ?? true,
    confined: () => o.confined ?? false,
    spawn,
    killGroup: (pid, signal) => { signals.push([pid, signal]); },
    killChild: () => { throw new Error("no Windows here"); },
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { (t as { cleared: boolean }).cleared = true; },
  });
  /** Lets the compile reach its spawn. */
  const spawnedCount = async (n: number) => {
    for (let i = 0; i < 50 && spawned.length < n; i++) await new Promise((r) => setImmediate(r));
    expect(spawned).toHaveLength(n);
    return spawned[n - 1]!;
  };
  return { compiler, spawned, signals, timers, spawnedCount };
}

/** What Tectonic leaves in --outdir: a PDF and SyncTeX on success, the log either way. */
function finish(s: Spawned, o: { code: number; pdf?: string; log?: string }) {
  if (o.pdf !== undefined) {
    writeFileSync(join(s.out, "main.pdf"), o.pdf);
    writeFileSync(join(s.out, "main.synctex.gz"), "sync");
  }
  if (o.log !== undefined) writeFileSync(join(s.out, "main.log"), o.log);
  s.child.exit(o.code);
}

const builds = () => join(home, "latex", "builds");
const buildDirs = () => existsSync(builds()) ? readdirSync(builds()).flatMap((k) => readdirSync(join(builds(), k))) : [];

describe("LatexCompiler", () => {
  it("compiles with --untrusted and --synctex, never -Z, and swaps the output in on success", async () => {
    const h = harness();
    const result = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s = await h.spawnedCount(1);
    expect(s.command).toBe(join(home, "latex", "tectonic-0.17.0", "tectonic"));
    expect(s.args).toEqual(["--untrusted", "--synctex", "--keep-logs", "--outdir", s.out, "--makefile-rules", join(s.out, "inputs.mk"), join(project, "main.tex")]);
    expect(s.args.filter((a) => a.startsWith("-Z") || a === "--shell-escape")).toEqual([]);
    expect(s.cwd).toBe(project);
    expect(s.detached).toBe(true);
    expect(s.env).toEqual({ PATH: "/usr/bin:/bin", TECTONIC_CACHE_DIR: join(caches(), readdirSync(caches())[0]!), TMPDIR: s.out, HOME: s.out });
    finish(s, { code: 0, pdf: "PDF-1", log: "fine" });
    const r = await result;
    expect(r).toMatchObject({ state: "ok", errors: [], log: "fine", confined: false, project, main: join(project, "main.tex") });
    expect(readFileSync(r.pdfPath!, "utf8")).toBe("PDF-1");
    expect(r.synctexPath).toBe(join(r.pdfPath!, "..", "main.synctex.gz"));
    // The jumps read the build by the same name the compile gave it.
    expect(h.compiler.synctexOf("s1", project, "main.tex")).toBe(r.synctexPath);
    expect(buildDirs()).toEqual(["current"]);
  });

  it("names the build folder with a secret, so the paper's path alone does not lead to its PDF", async () => {
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    finish(await h.spawnedCount(1), { code: 0, pdf: "PDF-1" });
    const key = basename(dirname(dirname((await a).pdfPath!)));
    const plain = createHash("sha256").update(`${project}\0${join(project, "main.tex")}`).digest("hex");
    const spaced = createHash("sha256").update(`s1\0${project}\0${join(project, "main.tex")}`).digest("hex");
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect([plain.slice(0, 16), plain.slice(0, 32), spaced.slice(0, 32)]).not.toContain(key);
    // The secret is the person's alone to read.
    expect(statSync(join(home, "latex", "build-key")).mode & 0o777).toBe(0o600);
    // Another space compiling the same paper gets a folder of its own.
    expect(h.compiler.synctexOf("s2", project, "main.tex")).not.toBe(h.compiler.synctexOf("s1", project, "main.tex"));
    // And another home, with its own secret, names the same paper differently.
    const before = h.compiler.synctexOf("s1", project, "main.tex");
    home = join(root, "other-home");
    expect(harness().compiler.synctexOf("s1", project, "main.tex").slice(home.length)).not.toBe(before.slice(join(root, "realm-home").length));
  });

  it("finds the last good PDF and its SyncTeX again after a restart", async () => {
    const first = harness();
    const a = first.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    finish(await first.spawnedCount(1), { code: 0, pdf: "GOOD" });
    const good = await a;
    const restarted = harness();
    expect(restarted.compiler.synctexOf("s1", project, "main.tex")).toBe(good.synctexPath);
    const b = restarted.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    finish(await restarted.spawnedCount(1), { code: 1, log: "! Undefined control sequence.\n" });
    const r = await b;
    expect(r).toMatchObject({ state: "failed", pdfPath: good.pdfPath });
    expect(readFileSync(r.pdfPath!, "utf8")).toBe("GOOD");
  });

  it("keeps the last good PDF when a compile fails, and parses the errors", async () => {
    const h = harness();
    const first = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    finish(await h.spawnedCount(1), { code: 0, pdf: "GOOD" });
    const good = await first;

    const second = h.compiler.compile({ spaceId: "s1", project, main: join(project, "main.tex") });
    const log = "(main.tex (sections/model\n! Missing delimiter (. inserted).\nl.3   \\bigr,\n))\n";
    finish(await h.spawnedCount(2), { code: 1, log });
    const r = await second;
    expect(r.state).toBe("failed");
    expect(r.pdfPath).toBe(good.pdfPath);
    expect(readFileSync(r.pdfPath!, "utf8")).toBe("GOOD");
    expect(r.errors).toEqual([{ file: "sections/model.tex", line: 3, plainMessage: "A bracket or delimiter is missing or does not match.", texMessage: "Missing delimiter (. inserted)." }]);
    expect(r.log).toBe(log);
    expect(buildDirs()).toEqual(["current"]);
  });

  it("parses the errors from the whole log, then sends only its end, saying it was cut", async () => {
    const h = harness();
    const result = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const error = "(main.tex (sections/model\n! Missing delimiter (. inserted).\nl.3   \\bigr,\n))\n";
    const log = error + "Overfull \\hbox\n".repeat(40_000) + "the last line\n";
    finish(await h.spawnedCount(1), { code: 1, log });
    const r = await result;
    expect(r.errors[0]).toMatchObject({ file: "sections/model.tex", line: 3 });
    expect(r.log.length).toBeLessThan(LOG_LIMIT + 200);
    expect(r.log).toMatch(/^\[The log was \d+ KB; only its last 256 KB is here\.\]\n/);
    expect(r.log.endsWith("the last line\n")).toBe(true);
    expect(r.log).not.toContain("Missing delimiter");
    expect(capLog("short")).toBe("short");
  });

  it("falls back to Tectonic's own error when TeX wrote no log", async () => {
    const h = harness();
    const result = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s = await h.spawnedCount(1);
    s.child.stderr.write("note: Running TeX ...\nerror: this bundle isn't cached, and we couldn't get it from the internet\n");
    await new Promise((r) => setImmediate(r));
    s.child.exit(1);
    const r = await result;
    expect(r).toMatchObject({ state: "failed", pdfPath: null });
    expect(r.errors).toEqual([{ file: null, line: null, plainMessage: "this bundle isn't cached, and we couldn't get it from the internet", texMessage: "this bundle isn't cached, and we couldn't get it from the internet" }]);
    expect(r.log).toContain("note: Running TeX");
  });

  it("replaces a running compile: the old one is signalled by group and answers superseded", async () => {
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const sa = await h.spawnedCount(1);
    const b = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    await new Promise((r) => setImmediate(r));
    expect(h.signals).toEqual([[sa.child.pid, "SIGTERM"]]);
    expect(h.spawned).toHaveLength(1); // B waits for A to be gone
    sa.child.exit(null);
    const ra = await a;
    expect(ra.state).toBe("superseded");
    const sb = await h.spawnedCount(2);
    finish(sb, { code: 0, pdf: "B" });
    const rb = await b;
    expect(rb.state).toBe("ok");
    expect(readFileSync(rb.pdfPath!, "utf8")).toBe("B");
  });

  it("drops a result older than the newest request, even one that finished as it was stopped", async () => {
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const sa = await h.spawnedCount(1);
    const b = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const c = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    await new Promise((r) => setImmediate(r));
    // A wrote a complete PDF and exited 0 just as the stop arrived.
    finish(sa, { code: 0, pdf: "STALE" });
    expect((await a).state).toBe("superseded");
    expect((await b).state).toBe("superseded");
    const sc = await h.spawnedCount(2);
    expect(existsSync(join(builds()))).toBe(true);
    expect(buildDirs()).not.toContain("current");
    finish(sc, { code: 0, pdf: "C" });
    const rc = await c;
    expect(readFileSync(rc.pdfPath!, "utf8")).toBe("C");
  });

  it("escalates to SIGKILL when the stopped compile ignores SIGTERM", async () => {
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const sa = await h.spawnedCount(1);
    void h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    await new Promise((r) => setImmediate(r));
    const grace = h.timers.find((t) => t.ms === 1_000)!;
    grace.fn();
    expect(h.signals).toEqual([[sa.child.pid, "SIGTERM"], [sa.child.pid, "SIGKILL"]]);
    sa.child.exit(null);
    expect((await a).state).toBe("superseded");
  });

  it("times out at 5 minutes for a first compile and 60 s once there is a good PDF", async () => {
    const h = harness();
    const first = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s1 = await h.spawnedCount(1);
    expect(h.timers.filter((t) => !t.cleared).map((t) => t.ms)).toEqual([300_000]);
    finish(s1, { code: 0, pdf: "P" });
    await first;

    const second = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s2 = await h.spawnedCount(2);
    const deadline = h.timers.at(-1)!;
    expect(deadline.ms).toBe(60_000);
    deadline.fn();
    expect(h.signals).toEqual([[s2.child.pid, "SIGTERM"]]);
    s2.child.exit(null);
    const r = await second;
    expect(r.state).toBe("timeout");
    expect(r.errors[0]!.plainMessage).toBe("Compiling took longer than 60 s, so Realm stopped it.");
    expect(readFileSync(r.pdfPath!, "utf8")).toBe("P");
  });

  it("takes a longer limit when asked", async () => {
    const h = harness();
    void h.compiler.compile({ spaceId: "s1", project, main: "main.tex", timeoutMs: 120_000 });
    await h.spawnedCount(1);
    expect(h.timers.map((t) => t.ms)).toEqual([120_000]);
  });

  it.each([undefined, 0, 1, -1, -4000])("never signals a pid of %s", async (pid) => {
    const h = harness({ pid: () => pid });
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const sa = await h.spawnedCount(1);
    void h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    await new Promise((r) => setImmediate(r));
    h.timers.find((t) => t.ms === 1_000)?.fn();
    expect(h.signals).toEqual([]);
    sa.child.exit(null);
    expect((await a).state).toBe("superseded");
  });

  it("does not signal a child that has already exited", async () => {
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const sa = await h.spawnedCount(1);
    finish(sa, { code: 0, pdf: "P" });
    await a;
    h.compiler.stopAll();
    h.timers.forEach((t) => t.fn());
    expect(h.signals).toEqual([]);
  });

  it("runs in Seatbelt on macOS: writes to its output and the cache, reads the project, cache and binary", async () => {
    const h = harness({ platform: "darwin", confined: true });
    const result = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s = await h.spawnedCount(1);
    expect(s.command).toBe("/usr/bin/sandbox-exec");
    const at = s.args.indexOf("--");
    expect(s.args.slice(at + 1)).toEqual([join(home, "latex", "tectonic-0.17.0", "tectonic"), "--untrusted", "--synctex", "--keep-logs", "--outdir", s.out, "--makefile-rules", join(s.out, "inputs.mk"), join(project, "main.tex")]);
    const profile = s.args[1]!;
    expect(profile).toContain("(deny default)");
    expect(profile).toContain("(allow file-read-metadata)");
    expect(profile).toContain("(allow file-read* (literal \"/\"))");
    expect(profile).not.toContain(project);
    // Roots are sorted by path, so name them by kind rather than by index.
    const params = s.args.slice(2, at).filter((a) => a !== "-D").map((a) => a.replace(/^REALM_(READ|WRITE)_\d+=/, "$1 ")).sort();
    const cache = s.env.TECTONIC_CACHE_DIR!;
    expect(cache.startsWith(caches())).toBe(true);
    expect(params).toEqual([
      `READ ${cache}`, `READ ${s.out}`, `READ ${join(home, "latex", "tectonic-0.17.0")}`, `READ ${project}`,
      `WRITE ${cache}`, `WRITE ${s.out}`,
    ].sort());
    finish(s, { code: 0, pdf: "P" });
    expect((await result).confined).toBe(true);
  });

  it("refuses to compile before Tectonic is installed", async () => {
    const h = harness({ installed: false });
    await expect(h.compiler.compile({ spaceId: "s1", project, main: "main.tex" })).rejects.toThrow("Tectonic is not installed yet.");
    expect(h.spawned).toEqual([]);
  });

  it("compiles two projects at once without one replacing the other", async () => {
    const other = join(root, "other");
    cpSync(project, other, { recursive: true });
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const b = h.compiler.compile({ spaceId: "s1", project: other, main: "main.tex" });
    await h.spawnedCount(2);
    expect(h.signals).toEqual([]);
    finish(h.spawned[0]!, { code: 0, pdf: "A" });
    finish(h.spawned[1]!, { code: 0, pdf: "B" });
    expect([(await a).state, (await b).state]).toEqual(["ok", "ok"]);
  });
});

describe("package caches", () => {
  /* A compile can write its cache (Tectonic stores what it fetches there, and \openout reaches it), so
     a shared one would let one document plant a file another then reads. */
  it("gives each project its own cache, copied from the seed, and lets a compile write that one alone", async () => {
    const other = join(root, "other");
    cpSync(project, other, { recursive: true });
    const h = harness({ platform: "darwin", confined: true });
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const b = h.compiler.compile({ spaceId: "s1", project: other, main: "main.tex" });
    await h.spawnedCount(2);
    const [sa, sb] = h.spawned as [Spawned, Spawned];
    const [ca, cb] = [sa.env.TECTONIC_CACHE_DIR!, sb.env.TECTONIC_CACHE_DIR!];
    expect(ca).not.toBe(cb);
    for (const c of [ca, cb]) expect(readFileSync(join(c, "formats", "latex.fmt"), "utf8")).toBe("seed format");
    // What one project's compile writes into its cache, the other never sees.
    writeFileSync(join(ca, "formats", "latex.fmt"), "planted");
    expect(readFileSync(join(cb, "formats", "latex.fmt"), "utf8")).toBe("seed format");
    expect(readFileSync(join(seedDir(), "cache", "formats", "latex.fmt"), "utf8")).toBe("seed format");
    const writable = (s: Spawned) => s.args.filter((x) => x.startsWith("REALM_WRITE_")).map((x) => x.replace(/^REALM_WRITE_\d+=/, "")).sort();
    expect(writable(sa)).toEqual([ca, sa.out].sort());
    expect(writable(sb)).toEqual([cb, sb.out].sort());
    const readable = sa.args.filter((x) => x.startsWith("REALM_READ_")).join(" ");
    expect(readable).not.toContain(cb);
    expect(readable).not.toContain(seedDir());
    finish(sa, { code: 0, pdf: "A" });
    finish(sb, { code: 0, pdf: "B" });
    await Promise.all([a, b]);
  });

  it("keeps a project's cache from one compile to the next", async () => {
    const h = harness();
    const first = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s1 = await h.spawnedCount(1);
    writeFileSync(join(s1.env.TECTONIC_CACHE_DIR!, "fetched.sty"), "pkg");
    finish(s1, { code: 0, pdf: "1" });
    await first;
    const second = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const s2 = await h.spawnedCount(2);
    expect(s2.env.TECTONIC_CACHE_DIR).toBe(s1.env.TECTONIC_CACHE_DIR);
    expect(readFileSync(join(s2.env.TECTONIC_CACHE_DIR!, "fetched.sty"), "utf8")).toBe("pkg");
    finish(s2, { code: 0, pdf: "2" });
    await second;
  });

  it("fills the seed once by compiling Realm's own sample, then copies it for each project", async () => {
    rmSync(seedDir(), { recursive: true, force: true });
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    const seed = await h.spawnedCount(1);
    expect(seed.cwd).toBe(join(seedDir(), "src"));
    expect(seed.env.TECTONIC_CACHE_DIR).toBe(join(seedDir(), "cache"));
    expect(readFileSync(join(seedDir(), "src", "main.tex"), "utf8")).toContain("\\documentclass{article}");
    writeFileSync(join(seedDir(), "cache", "bundle.idx"), "index");
    seed.child.exit(0);
    const s = await h.spawnedCount(2);
    expect(s.cwd).toBe(project);
    expect(readFileSync(join(s.env.TECTONIC_CACHE_DIR!, "bundle.idx"), "utf8")).toBe("index");
    expect(existsSync(join(seedDir(), "ready"))).toBe(true);
    finish(s, { code: 0, pdf: "A" });
    await a;
  });

  it("starts a project from an empty cache when the seed's compile fails, and tries the seed again next time", async () => {
    rmSync(seedDir(), { recursive: true, force: true });
    const other = join(root, "other");
    cpSync(project, other, { recursive: true });
    const h = harness();
    const a = h.compiler.compile({ spaceId: "s1", project, main: "main.tex" });
    (await h.spawnedCount(1)).child.exit(1);
    const s = await h.spawnedCount(2);
    expect(s.cwd).toBe(project);
    expect(readdirSync(s.env.TECTONIC_CACHE_DIR!)).toEqual([]);
    finish(s, { code: 0, pdf: "A" });
    await a;
    const b = h.compiler.compile({ spaceId: "s1", project: other, main: "main.tex" });
    expect((await h.spawnedCount(3)).cwd).toBe(join(seedDir(), "src"));
    h.spawned[2]!.child.exit(0);
    finish(await h.spawnedCount(4), { code: 0, pdf: "B" });
    await b;
  });
});

describe("resolveProject", () => {
  const someone = () => join(root, "someone");

  it("accepts a main file inside the project, relative or absolute", () => {
    expect(resolveProject(project, "sections/model.tex", someone()).main).toBe(join(project, "sections", "model.tex"));
    expect(resolveProject(project, join(project, "main.tex"), someone())).toEqual({ project, main: join(project, "main.tex") });
  });

  it("refuses a main file outside the project, by .. or by a symlink", () => {
    writeFileSync(join(root, "outside.tex"), "x");
    expect(() => resolveProject(project, "../outside.tex", someone())).toThrow("outside the project folder");
    symlinkSync(join(root, "outside.tex"), join(project, "link.tex"));
    expect(() => resolveProject(project, "link.tex", someone())).toThrow("outside the project folder");
    symlinkSync(root, join(project, "up"));
    expect(() => resolveProject(project, "up/outside.tex", someone())).toThrow("outside the project folder");
  });

  it("refuses a missing file, a folder, a non-.tex file and a relative project", () => {
    writeFileSync(join(project, "notes.txt"), "x");
    expect(() => resolveProject(project, "nope.tex", someone())).toThrow("no such file");
    expect(() => resolveProject(project, "sections", someone())).toThrow("no such file");
    expect(() => resolveProject(project, "notes.txt", someone())).toThrow("is not a .tex file");
    expect(() => resolveProject("paper", "main.tex", someone())).toThrow("must be an absolute path");
    expect(() => resolveProject(project, "main.tex\0", someone())).toThrow("null byte");
  });

  it("refuses the filesystem root and the home folder as a project", () => {
    expect(() => resolveProject("/", join(project, "main.tex"), someone())).toThrow("too wide");
    expect(() => resolveProject(root, "paper/main.tex", root)).toThrow("too wide");
  });
});
