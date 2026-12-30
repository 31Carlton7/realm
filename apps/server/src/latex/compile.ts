// Compiles a LaTeX project with the pinned Tectonic, one compile per project at a time.
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { constants, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { killTree } from "@realm/adapters";
import type { ExecutionSandboxPolicy, LatexCompileParams, LatexCompileResult, LatexError } from "@realm/contracts";
import { sandboxCommand } from "../sandbox/spawn";
import { RpcError } from "../store/rows";
import { latexBuildsDir, latexCachesDir, latexDir, latexSeedDir } from "./engine";
import { parseTexLog } from "./log";

export const COMPILE_TIMEOUT_MS = 60_000;
/** A project with no last good PDF fetches every package it uses on this run: 32 s for the sample
 *  paper into an empty cache, against 0.4 s once they are cached. */
export const FIRST_COMPILE_TIMEOUT_MS = 300_000;
/** How long a compile asked to stop has before it is killed outright. */
const STOP_GRACE_MS = 1_000;
/** Tectonic's own output is kept for the log only when TeX wrote none; this bounds it. */
const OUTPUT_LIMIT = 256 * 1024;
/** The most of TeX's log a result carries, and so what every window is sent with `latex.compiled`.
 *  The errors are parsed from the whole log first; a log past this keeps its end, where TeX stops. */
export const LOG_LIMIT = 256 * 1024;
/** Tectonic's list of what a compile read, in Makefile form, in each build beside the PDF. */
export const INPUTS_FILE = "inputs.mk";

/**
 * Rules the compiled policy cannot express, measured with Tectonic 0.17.0 on macOS. Without reading
 * "/" itself it aborts at start (exit 134); without file metadata everywhere its HTTPS fetch of the
 * package bundle fails. Metadata is a file's existence, size and times, never its contents.
 */
const TECTONIC_SANDBOX_RULES = ["(allow file-read* (literal \"/\"))", "(allow file-read-metadata)"];

/** Realm's own document, compiled once into the seed cache: the bundle index, the LaTeX format and
 *  the article class, which most papers start from, so a new project compiles offline from there. */
const SEED_SOURCE = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nRealm\n\\end{document}\n";

export type CompileChild = Pick<ChildProcess, "pid" | "stdout" | "stderr" | "once" | "on">;
export type SpawnCompile = (command: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; detached: boolean }) => CompileChild;

export interface LatexCompilerDeps {
  home: string;
  binary: () => string;
  installed: () => boolean;
  /** Whether to wrap the compile in Seatbelt. Asked per compile, answered by the cached probe. */
  confined: () => boolean;
  platform?: string;
  userHome?: string;
  spawn?: SpawnCompile;
  /** Signals the process group the child leads. Only ever called with the pid of a child this file
   *  spawned that has not exited. */
  killGroup?: (pid: number, signal: NodeJS.Signals) => void;
  /** Ends a child on Windows, where there are no process groups. */
  killChild?: (child: CompileChild, signal: NodeJS.Signals) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
  now?: () => number;
}

interface Run {
  stop: () => void;
  done: Promise<void>;
}

interface Slot {
  latest: number;
  running: Run | null;
}

const realSpawn: SpawnCompile = (command, args, o) => spawn(command, args, { ...o, stdio: ["ignore", "pipe", "pipe"] });

export class LatexCompiler {
  private readonly platform: string;
  private readonly slots = new Map<string, Slot>();
  private seeding: Promise<string | null> | null = null;
  private seedRun: Run | null = null;
  private secret: Buffer | null = null;

  constructor(private readonly d: LatexCompilerDeps) {
    this.platform = d.platform ?? process.platform;
  }

  /** The space check is the service's (service.ts); this takes a project already allowed. */
  async compile(p: LatexCompileParams): Promise<LatexCompileResult> {
    const { project, main, key, build } = this.paper(p.spaceId, p.project, p.main);
    if (!this.d.installed()) throw new RpcError("LATEX_NOT_INSTALLED", "Tectonic is not installed yet.");
    const slot = this.slots.get(key) ?? { latest: 0, running: null };
    this.slots.set(key, slot);
    const seq = ++slot.latest;
    const started = (this.d.now ?? Date.now)();
    const stem = basename(main, extname(main));
    const lastGood = () => {
      const pdf = join(build, "current", `${stem}.pdf`);
      const synctex = join(build, "current", `${stem}.synctex.gz`);
      return { pdfPath: existsSync(pdf) ? pdf : null, synctexPath: existsSync(synctex) ? synctex : null };
    };
    const confined = this.platform === "darwin" && this.d.confined();
    const answer = (state: LatexCompileResult["state"], errors: LatexError[], log: string): LatexCompileResult => ({
      state, project, main, ...lastGood(), errors, log: capLog(log), durationMs: Math.max(0, (this.d.now ?? Date.now)() - started), confined,
    });

    while (slot.running) {
      slot.running.stop();
      await slot.running.done;
    }
    if (seq !== slot.latest) return answer("superseded", [], "");

    const timeoutMs = p.timeoutMs ?? (lastGood().pdfPath ? COMPILE_TIMEOUT_MS : FIRST_COMPILE_TIMEOUT_MS);
    const out = join(build, `run-${randomUUID()}`);
    let finish!: () => void;
    const run: Run = { stop: () => {}, done: new Promise<void>((r) => { finish = r; }) };
    slot.running = run;
    try {
      const cache = await this.projectCache(key, confined);
      if (seq !== slot.latest) return answer("superseded", [], "");
      mkdirSync(out, { recursive: true });
      const ended = await this.runTectonic({ project, main, out, cache, confined, timeoutMs, run });
      if (ended.reason === "stopped" || seq !== slot.latest) return answer("superseded", [], "");
      const texLog = readIfThere(join(out, `${stem}.log`));
      const log = texLog ?? ended.output;
      if (ended.reason === "timeout") {
        return answer("timeout", [{ file: null, line: null, plainMessage: `Compiling took longer than ${Math.round(timeoutMs / 1000)} s, so Realm stopped it.`, texMessage: "" }], log);
      }
      if (ended.code === 0 && existsSync(join(out, `${stem}.pdf`))) {
        swapIn(out, join(build, "current"));
        return answer("ok", [], log);
      }
      const errors = texLog === null ? [] : parseTexLog(texLog, { main: relative(project, main).split(sep).join("/"), inProject: (name) => inProject(project, dirname(main), name) });
      return answer("failed", errors.length ? errors : [tectonicError(ended.output)], log);
    } catch (e) {
      // Answered like any other failure, so the service publishes it and a compile this one stopped,
      // which waits for the newest answer, hears how it ended.
      if (seq !== slot.latest) return answer("superseded", [], "");
      const message = e instanceof Error ? e.message : String(e);
      return answer("failed", [{ file: null, line: null, plainMessage: message, texMessage: "" }], "");
    } finally {
      rmSync(out, { recursive: true, force: true });
      if (slot.running === run) slot.running = null;
      finish();
    }
  }

  /** Where the last good build of a paper keeps its SyncTeX file, whether or not it is there. */
  synctexOf(spaceId: string, project: string, main: string): string {
    const paper = this.paper(spaceId, project, main);
    return join(paper.build, "current", `${basename(paper.main, extname(paper.main))}.synctex.gz`);
  }

  /** The paper's build folder, whether or not a build is there yet. */
  buildOf(spaceId: string, project: string, main: string): string {
    return this.paper(spaceId, project, main).build;
  }

  /**
   * The paper's real folder and main file, and the build folder `compile` and `synctexOf` both use.
   * Its name is the one thing that lets the preview server hand out the PDF (documents/preview.ts),
   * so it is an HMAC under a secret kept in this home: knowing the paper's path is not enough to
   * work it out, and each space that compiles the paper gets a folder of its own.
   */
  private paper(spaceId: string, projectIn: string, mainIn: string): { project: string; main: string; key: string; build: string } {
    const { project, main } = resolveProject(projectIn, mainIn, this.d.userHome ?? homedir());
    this.secret ??= buildSecret(this.d.home);
    const key = createHmac("sha256", this.secret).update(`${spaceId}\0${project}\0${main}`).digest("hex").slice(0, 32);
    return { project, main, key, build: join(latexBuildsDir(this.d.home), key) };
  }

  /** Stops every compile, for shutdown. */
  stopAll(): void {
    for (const slot of this.slots.values()) slot.running?.stop();
    this.seedRun?.stop();
  }

  /**
   * The project's own package cache. Tectonic writes what it fetches into its cache, and a document's
   * \openout can write there too, so a cache two projects shared would let one plant a file the other
   * reads. Each project gets its own, starting as a copy of the seed (a clone on APFS, so no space is
   * used until it changes), and the sandbox lets a compile read and write that one alone.
   */
  private async projectCache(key: string, confined: boolean): Promise<string> {
    const dir = join(latexCachesDir(this.d.home), key);
    if (existsSync(dir)) return dir;
    const seed = await this.seed(confined);
    if (existsSync(dir)) return dir;
    const fresh = `${dir}.new-${randomUUID()}`;
    if (seed) cpSync(seed, fresh, { recursive: true, mode: constants.COPYFILE_FICLONE });
    else mkdirSync(fresh, { recursive: true });
    try {
      renameSync(fresh, dir);
    } catch {
      // Another compile of the same project made it first.
      rmSync(fresh, { recursive: true, force: true });
    }
    return dir;
  }

  /** The seed cache, filled the first time by compiling SEED_SOURCE. Null when that compile fails
   *  (offline on the first run, say): the project then starts from an empty cache and fetches its own. */
  private seed(confined: boolean): Promise<string | null> {
    const seed = latexSeedDir(this.d.home);
    const cache = join(seed, "cache");
    if (existsSync(join(seed, "ready"))) return Promise.resolve(cache);
    this.seeding ??= (async () => {
      const src = join(seed, "src");
      const out = join(seed, `run-${randomUUID()}`);
      const run: Run = { stop: () => {}, done: Promise.resolve() };
      this.seedRun = run;
      try {
        mkdirSync(src, { recursive: true });
        mkdirSync(cache, { recursive: true });
        mkdirSync(out, { recursive: true });
        writeFileSync(join(src, "main.tex"), SEED_SOURCE);
        const ended = await this.runTectonic({ project: realpathSync(src), main: join(realpathSync(src), "main.tex"), out, cache, confined, timeoutMs: FIRST_COMPILE_TIMEOUT_MS, run });
        if (ended.reason !== "exit" || ended.code !== 0) return null;
        writeFileSync(join(seed, "ready"), "");
        return cache;
      } finally {
        rmSync(out, { recursive: true, force: true });
        this.seedRun = null;
        this.seeding = null;
      }
    })();
    return this.seeding;
  }

  private runTectonic(o: { project: string; main: string; out: string; cache: string; confined: boolean; timeoutMs: number; run: Run }): Promise<{ reason: "exit" | "timeout" | "stopped"; code: number | null; output: string }> {
    const binary = this.d.binary();
    // --untrusted turns off shell escape and -Z search-path; the main file goes in as one argument,
    // never through a shell. --keep-logs leaves TeX's log in the output folder for the error parser.
    // --makefile-rules lists the files the run read, kept beside the PDF for the paper's export (export.ts).
    const args = ["--untrusted", "--synctex", "--keep-logs", "--outdir", o.out, "--makefile-rules", join(o.out, INPUTS_FILE), o.main];
    const env: NodeJS.ProcessEnv = this.platform === "win32"
      ? { ...process.env, TECTONIC_CACHE_DIR: o.cache, TEMP: o.out, TMP: o.out }
      : { PATH: "/usr/bin:/bin", TECTONIC_CACHE_DIR: o.cache, TMPDIR: o.out, HOME: o.out };
    let command = binary;
    let argv = args;
    if (o.confined) {
      const wrapped = sandboxCommand({ command: binary, args, policy: tectonicPolicy(o.project, o.out, o.cache, dirname(binary)), extraRules: TECTONIC_SANDBOX_RULES });
      command = wrapped.command;
      argv = wrapped.args;
    }

    const setTimer = this.d.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = this.d.clearTimeout ?? ((t) => clearTimeout(t as NodeJS.Timeout));
    return new Promise((resolveRun) => {
      const group = this.platform !== "win32";
      const child = (this.d.spawn ?? realSpawn)(command, argv, { cwd: o.project, env, detached: group });
      let output = "";
      let exited = false;
      let reason: "exit" | "timeout" | "stopped" = "exit";
      let graceTimer: unknown = null;
      const collect = (chunk: Buffer | string) => {
        if (output.length < OUTPUT_LIMIT) output += chunk.toString();
      };
      child.stdout?.on("data", collect);
      child.stderr?.on("data", collect);

      const signal = (sig: NodeJS.Signals) => {
        const pid = child.pid;
        // Never a pid that could be this server's group, init or every process: only the child, and
        // only while it has not exited, so a reused pid is never hit.
        if (exited || pid === undefined || !Number.isInteger(pid) || pid <= 1) return;
        try {
          if (group) (this.d.killGroup ?? killGroup)(pid, sig);
          else (this.d.killChild ?? ((c, s) => killTree(c as ChildProcess, s, this.platform)))(child, sig);
        } catch {
          // Already gone.
        }
      };
      const end = (why: "timeout" | "stopped") => {
        if (exited || reason !== "exit") return;
        reason = why;
        signal("SIGTERM");
        graceTimer = setTimer(() => signal("SIGKILL"), STOP_GRACE_MS);
      };
      o.run.stop = () => end("stopped");
      const deadline = setTimer(() => end("timeout"), o.timeoutMs);

      const settle = (code: number | null) => {
        if (exited) return;
        exited = true;
        clearTimer(deadline);
        if (graceTimer !== null) clearTimer(graceTimer);
        resolveRun({ reason, code, output });
      };
      child.once("error", (err: Error) => {
        collect(`error: ${err.message}\n`);
        settle(null);
      });
      child.once("close", (code: number | null) => settle(code));
    });
  }
}

/**
 * The secret build folders are named with: 32 random bytes in <REALM_HOME>/latex/build-key, readable
 * by the person alone. It outlives a restart, so the next server names the same folders and finds
 * each paper's last good PDF. A file that is not 32 bytes is replaced, and the papers recompile.
 */
function buildSecret(home: string): Buffer {
  const file = join(latexDir(home), "build-key");
  try {
    const kept = readFileSync(file);
    if (kept.length === 32) return kept;
  } catch {
    // None yet.
  }
  const secret = randomBytes(32);
  const part = `${file}.${randomUUID()}`;
  mkdirSync(latexDir(home), { recursive: true });
  writeFileSync(part, secret, { mode: 0o600 });
  renameSync(part, file);
  return secret;
}

const killGroup = (pid: number, signal: NodeJS.Signals) => {
  process.kill(-pid, signal);
};

/**
 * The project folder and the main file, symlinks followed, with the main file inside the folder.
 * Refuses "/" and the home folder as a project, since the sandbox lets a compile read all of it.
 */
export function resolveProject(projectIn: string, mainIn: string, userHome: string): { project: string; main: string } {
  if (projectIn.includes("\0") || mainIn.includes("\0")) throw new RpcError("BAD_PATH", "path contains a null byte");
  if (!isAbsolute(projectIn)) throw new RpcError("BAD_PATH", `the project folder must be an absolute path: ${projectIn}`);
  const project = realOrNull(projectIn);
  if (!project || !statSync(project).isDirectory()) throw new RpcError("BAD_PATH", `no such folder: ${projectIn}`);
  if (project === "/" || project === realOrNull(userHome)) throw new RpcError("BAD_PATH", `${projectIn} is too wide to compile as one project`);
  const main = realOrNull(resolve(projectIn, mainIn));
  if (!main || !statSync(main).isFile()) throw new RpcError("BAD_PATH", `no such file: ${mainIn}`);
  if (!main.startsWith(project + sep)) throw new RpcError("BAD_PATH", `${mainIn} is outside the project folder`);
  if (extname(main).toLowerCase() !== ".tex") throw new RpcError("BAD_PATH", `${mainIn} is not a .tex file`);
  return { project, main };
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** Writes only to this compile's output folder and its project's package cache; reads only the
 *  project, that cache, the binary's folder and the output. The network stays open for the package fetch. */
function tectonicPolicy(project: string, out: string, cache: string, binDir: string): ExecutionSandboxPolicy {
  const [o, c, b] = [realpathSync(out), realpathSync(cache), realpathSync(binDir)];
  return { posture: "workspace-write", writableRoots: [o, c], readableRoots: [project, c, b, o], readOnlyPaths: [], protectedRoots: [], network: true };
}

/** A file TeX names, as a path relative to the project folder, when it is a file inside it. TeX
 *  prints names relative to where it runs (the project folder) and may leave the .tex off. */
function inProject(project: string, mainDir: string, name: string): string | null {
  const clean = name.replace(/^"|"$/g, "");
  for (const base of [project, mainDir]) {
    for (const candidate of [clean, `${clean}.tex`]) {
      const abs = resolve(base, candidate);
      if (!abs.startsWith(project + sep) || !existsSync(abs) || !statSync(abs).isFile()) continue;
      return relative(project, abs).split(sep).join("/");
    }
  }
  return null;
}

/** The end of a log too long to send, with a line that says it was cut. */
export function capLog(log: string): string {
  if (log.length <= LOG_LIMIT) return log;
  return `[The log was ${Math.round(log.length / 1024)} KB; only its last ${LOG_LIMIT / 1024} KB is here.]\n${log.slice(-LOG_LIMIT)}`;
}

/** Puts a finished output folder where the last good one was, then removes the old one. */
function swapIn(out: string, current: string): void {
  const old = `${current}.old-${randomUUID()}`;
  if (existsSync(current)) renameSync(current, old);
  renameSync(out, current);
  rmSync(old, { recursive: true, force: true });
}

function readIfThere(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** When TeX left no error of its own: Tectonic's first "error:" line, such as a failed package fetch. */
function tectonicError(output: string): LatexError {
  const line = output.split(/\r?\n/).find((l) => l.startsWith("error:"))?.slice("error:".length).trim();
  return { file: null, line: null, plainMessage: line || "Tectonic stopped without saying why.", texMessage: line ?? "" };
}
