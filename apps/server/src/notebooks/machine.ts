import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

/**
 * The machine half of running notebooks: finding binaries, asking a Python what it can import,
 * installing uv, and starting a Jupyter Server. `NotebookService` decides when; this only knows how,
 * so a test hands the service a fake and spawns nothing. Only `main.ts` passes the real one.
 */
export type JupyterProcess = {
  pid: number | null;
  /** Settles once, when the process has gone, with the tail of what it printed. */
  exited: Promise<{ code: number | null; signal: string | null; output: string }>;
  stop(): Promise<void>;
};

export type NotebookMachine = {
  platform: NodeJS.Platform;
  /** The absolute path `bin` runs from, searching PATH and the folders installers put tools in. */
  which(bin: string): string | null;
  exists(path: string): boolean;
  /** Whether `python -c "import <module>"` succeeds. */
  imports(python: string, module: string): Promise<boolean>;
  /** Runs Astral's installer, and rejects with the last line it printed when it fails. */
  installUv(): Promise<void>;
  freePort(): Promise<number>;
  /** `env` is added to this process's own; `JUPYTER_PATH` and `JUPYTER_CONFIG_PATH` go in front of any
   *  the person set, so their own kernels and config are still found. */
  startServer(o: { argv: string[]; cwd: string; env: Record<string, string> }): JupyterProcess;
  writeFile(path: string, text: string): void;
};

/** The installer's own documented command. `UV_NO_MODIFY_PATH` keeps it out of the person's shell
 *  files: Realm finds uv where the installer puts it (`~/.local/bin`) without them. */
export const UV_INSTALL_COMMAND = "curl -LsSf https://astral.sh/uv/install.sh | sh";

/** Folders tools land in that a GUI app's PATH can miss. */
const TOOL_DIRS = (home: string) => [join(home, ".local", "bin"), join(home, ".cargo", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];

const isExecutable = (p: string) => {
  try { accessSync(p, constants.X_OK); return true; } catch { return false; }
};

export function realNotebookMachine(o: { env?: NodeJS.ProcessEnv; home?: string; spawnImpl?: typeof spawn } = {}): NotebookMachine {
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  const spawnImpl = o.spawnImpl ?? spawn;

  /** Runs to the end and answers the exit code and the tail of what it printed. */
  const run = (file: string, args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number | null; output: string }>((resolve) => {
      let child: ChildProcess;
      try {
        child = spawnImpl(file, args, { env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return resolve({ code: null, output: e instanceof Error ? e.message : String(e) });
      }
      const tail = new Tail();
      child.stdout?.on("data", (b: Buffer) => tail.push(b.toString()));
      child.stderr?.on("data", (b: Buffer) => tail.push(b.toString()));
      child.on("error", (e) => resolve({ code: null, output: e.message }));
      child.on("close", (code) => resolve({ code, output: tail.text() }));
    });

  return {
    platform: process.platform,
    which(bin) {
      const dirs = [...(env.PATH ?? "").split(delimiter).filter(Boolean), ...TOOL_DIRS(home)];
      for (const dir of dirs) {
        const p = join(dir, bin);
        if (isExecutable(p)) return p;
      }
      return null;
    },
    exists: (p) => existsSync(p),
    imports: async (python, module) => (await run(python, ["-c", `import ${module}`])).code === 0,
    async installUv() {
      const r = await run("/bin/sh", ["-c", UV_INSTALL_COMMAND], { UV_NO_MODIFY_PATH: "1" });
      if (r.code !== 0) throw new Error(lastLine(r.output) || `The uv installer exited with ${r.code ?? "an error"}`);
    },
    freePort: () => new Promise<number>((resolve, reject) => {
      const s = createServer();
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => {
        const port = (s.address() as { port: number }).port;
        s.close(() => resolve(port));
      });
    }),
    startServer({ argv, cwd, env: extra }) {
      const front = (key: string) => [extra[key], env[key]].filter(Boolean).join(delimiter);
      const childEnv = { ...env, ...extra, JUPYTER_PATH: front("JUPYTER_PATH"), JUPYTER_CONFIG_PATH: front("JUPYTER_CONFIG_PATH") };
      let child: ChildProcess;
      try {
        child = spawnImpl(argv[0]!, argv.slice(1), { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        const output = e instanceof Error ? e.message : String(e);
        return { pid: null, exited: Promise.resolve({ code: null, signal: null, output }), stop: async () => {} };
      }
      const tail = new Tail();
      child.stdout?.on("data", (b: Buffer) => tail.push(b.toString()));
      child.stderr?.on("data", (b: Buffer) => tail.push(b.toString()));
      const exited = new Promise<{ code: number | null; signal: string | null; output: string }>((resolve) => {
        child.on("error", (e) => resolve({ code: null, signal: null, output: `${tail.text()}${e.message}` }));
        child.on("close", (code, signal) => resolve({ code, signal, output: tail.text() }));
      });
      return {
        pid: child.pid ?? null,
        exited,
        async stop() {
          if (child.exitCode !== null || child.signalCode !== null) return;
          // SIGTERM: jupyter-server shuts its kernels down before it exits. Ten seconds, then SIGKILL.
          child.kill("SIGTERM");
          const hard = setTimeout(() => child.kill("SIGKILL"), 10_000);
          await exited;
          clearTimeout(hard);
        },
      };
    },
    writeFile(path, text) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, text);
    },
  };
}

export const lastLine = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";

class Tail {
  private buf = "";
  push(text: string): void { this.buf = (this.buf + text).slice(-16_384); }
  text(): string { return this.buf; }
}
