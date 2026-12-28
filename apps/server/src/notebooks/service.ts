import { randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { CellRunState, EventName, EventPayload, KernelState, NotebookKernel, NotebookSetup } from "@realm/contracts";
import { RpcError } from "../store/rows";
import { planJupyter, type JupyterPlan } from "./discovery";
import { JupyterRest, KernelChannel } from "./jupyter-client";
import type { JupyterProcess, NotebookMachine } from "./machine";

/** A kernel nobody has run a cell in for this long is stopped (spec §6.3). */
export const KERNEL_IDLE_MS = 30 * 60_000;
/** The first start through uv downloads jupyter-server and ipykernel, so it gets minutes, not seconds. */
const SERVER_READY_MS = 3 * 60_000;

/**
 * Loaded by every Jupyter Server Realm starts (it is on `JUPYTER_CONFIG_PATH`). Two jobs:
 *
 *  - The token arrives in the environment, is set as the server's, and is taken back out of it, so
 *    no kernel (which inherits the server's environment) can read it.
 *  - A watchdog: when realm-server is gone without stopping it (a crash, a SIGKILL), the server sends
 *    itself SIGTERM, which shuts its kernels down, instead of holding a port and a Python for nobody.
 */
export const SERVER_CONFIG = `import os, signal, threading, time

_token = os.environ.pop("REALM_JUPYTER_TOKEN", None)
if _token:
    c.IdentityProvider.token = _token
    c.ServerApp.token = _token

_parent = int(os.environ.pop("REALM_JUPYTER_PARENT", "0") or 0)

def _watch():
    while True:
        time.sleep(1)
        try:
            os.kill(_parent, 0)
        except ProcessLookupError:
            os.kill(os.getpid(), signal.SIGTERM)
            return
        except PermissionError:
            pass

if _parent:
    threading.Thread(target=_watch, daemon=True).start()
`;

type JupyterServer = {
  key: string;
  process: JupyterProcess;
  rest: JupyterRest;
  baseUrl: string;
  token: string;
  kernels: Set<string>;
};

type Kernel = NotebookKernel & {
  sessionId: string;
  server: JupyterServer;
  channel: KernelChannel;
  /** Each request still waiting for its reply, by its `msg_id`, with the cell it runs. */
  pending: Map<string, string>;
  idle: NodeJS.Timeout | null;
};

export type NotebookServiceDeps = {
  /** Null when this build runs no notebooks (every `createApp` but `main.ts`'s). */
  machine: NotebookMachine | null;
  home: string;
  /** The space's folder, or null when there is no such space. */
  spaceFolder(spaceId: string): string | null;
  broadcast<E extends EventName>(event: E, payload: EventPayload<E>): void;
  idleMs?: number;
  readyMs?: number;
  fetchImpl?: typeof fetch;
};

export class NotebookService {
  private readonly servers = new Map<string, Promise<JupyterServer>>();
  private readonly kernelsById = new Map<string, Kernel>();
  private readonly starting = new Map<string, Promise<NotebookKernel>>();
  private installing = false;
  private installError: string | null = null;

  constructor(private readonly d: NotebookServiceDeps) {}

  private get dir() { return join(this.d.home, "jupyter"); }

  private machine(): NotebookMachine {
    if (!this.d.machine) throw new RpcError("UNAVAILABLE", "This build of Realm does not run notebooks.");
    return this.d.machine;
  }

  private notebookPath(path: string): string {
    if (!isAbsolute(path) || !path.endsWith(".ipynb")) throw new RpcError("BAD_PATH", `not a notebook's absolute path: ${path}`);
    return path;
  }

  async setup(path: string): Promise<NotebookSetup> {
    const m = this.machine();
    const plan = await planJupyter(this.notebookPath(path), null, m);
    return this.setupOf(plan, m);
  }

  private setupOf(plan: JupyterPlan, m: NotebookMachine): NotebookSetup {
    return {
      server: plan.server?.via ?? null,
      kernel: plan.kernel?.via ?? null,
      canInstallUv: plan.server === null && m.platform !== "win32" && m.which("uv") === null,
      installing: this.installing,
      installError: this.installError,
    };
  }

  /** Reached only through `notebooks.installUv`, whose schema refuses a call without `confirm: true`. */
  async installUv(path: string): Promise<NotebookSetup> {
    const m = this.machine();
    this.notebookPath(path);
    if (m.platform === "win32") throw new RpcError("UNAVAILABLE", "Realm installs uv on macOS and Linux only.");
    if (this.installing) throw new RpcError("BUSY", "uv is already being installed.");
    this.installing = true;
    this.installError = null;
    const status = (): NotebookSetup => ({ server: null, kernel: null, canInstallUv: m.which("uv") === null, installing: this.installing, installError: this.installError });
    this.d.broadcast("notebooks.setup.changed", status());
    try {
      if (m.which("uv") === null) await m.installUv();
    } catch (e) {
      this.installError = e instanceof Error ? e.message : String(e);
    } finally {
      this.installing = false;
    }
    const after = await this.setup(path);
    this.d.broadcast("notebooks.setup.changed", after);
    return after;
  }

  kernels(): NotebookKernel[] {
    return [...this.kernelsById.values()].map(publicKernel);
  }

  /** The kernel running the notebook at `path`, started (with its folder's server) if there is none. */
  startKernel(spaceId: string, path: string): Promise<NotebookKernel> {
    const notebook = this.notebookPath(path);
    const running = [...this.kernelsById.values()].find((k) => k.path === notebook && k.state !== "dead");
    if (running) return Promise.resolve(publicKernel(running));
    const inFlight = this.starting.get(notebook);
    if (inFlight) return inFlight;
    const started = this.start(spaceId, notebook).finally(() => this.starting.delete(notebook));
    this.starting.set(notebook, started);
    return started;
  }

  private async start(spaceId: string, notebook: string): Promise<NotebookKernel> {
    const m = this.machine();
    const folder = this.d.spaceFolder(spaceId);
    if (folder === null) throw new RpcError("NOT_FOUND", `space ${spaceId} not found`);
    // The server's root is the space's folder when the notebook is in it, else the notebook's own
    // folder: a session's path must be under the root it is opened from.
    const inSpace = notebook.startsWith(folder.endsWith(sep) ? folder : folder + sep);
    const root = inSpace ? folder : dirname(notebook);
    const plan = await planJupyter(notebook, inSpace ? folder : null, m);
    if (!plan.server || !plan.kernel) throw new RpcError("NO_JUPYTER", "Running cells needs Python with Jupyter.");
    if (plan.kernel.argv) {
      m.writeFile(join(this.dir, "kernels", plan.kernel.name, "kernel.json"), JSON.stringify({
        argv: plan.kernel.argv, display_name: plan.kernel.displayName, language: "python",
      }, null, 1) + "\n");
    }
    const server = await this.server(root, plan.server.argv, m);
    const { sessionId, kernelId } = await server.rest.startSession(relative(root, notebook).split(sep).join("/"), plan.kernel.name);
    const displayName = plan.kernel.displayName ?? (await server.rest.displayName(plan.kernel.name).catch(() => null)) ?? "Python 3";
    const kernel: Kernel = {
      kernelId, displayName, state: "starting", path: notebook, sessionId, server, pending: new Map(), idle: null,
      channel: new KernelChannel({ baseUrl: server.baseUrl, token: server.token }, kernelId, {
        status: (state) => this.setState(kernel, state),
        input: (parent, count) => this.cell(kernel, parent, "running", count),
        output: (parent, output, displayId, replace) => {
          const cellId = kernel.pending.get(parent);
          if (cellId !== undefined) this.d.broadcast("notebooks.output", { kernelId, cellId, output, displayId, replace });
        },
        clear: (parent, wait) => {
          const cellId = kernel.pending.get(parent);
          if (cellId !== undefined) this.d.broadcast("notebooks.clear", { kernelId, cellId, wait });
        },
        reply: (parent, status, count) => {
          this.cell(kernel, parent, status === "ok" ? "done" : status === "aborted" ? "aborted" : "failed", count);
          kernel.pending.delete(parent);
        },
        lost: () => this.drop(kernel),
      }),
    };
    server.kernels.add(kernelId);
    this.kernelsById.set(kernelId, kernel);
    try {
      await kernel.channel.opened;
    } catch (e) {
      await this.stop(kernelId).catch(() => {});
      throw new RpcError("KERNEL_FAILED", `Could not reach the kernel: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.armIdle(kernel);
    return publicKernel(kernel);
  }

  private server(root: string, argv: string[], m: NotebookMachine): Promise<JupyterServer> {
    const key = `${root}\0${argv.join("\0")}`;
    const existing = this.servers.get(key);
    if (existing) return existing;
    const started = this.startServer(key, root, argv, m);
    this.servers.set(key, started);
    started.catch(() => this.servers.delete(key));
    return started;
  }

  private async startServer(key: string, root: string, argv: string[], m: NotebookMachine): Promise<JupyterServer> {
    const configDir = join(this.dir, "config");
    m.writeFile(join(configDir, "jupyter_server_config.py"), SERVER_CONFIG);
    const port = await m.freePort();
    const token = randomBytes(24).toString("hex");
    const process = m.startServer({
      argv: [...argv, "--ServerApp.ip=127.0.0.1", `--ServerApp.port=${port}`, "--ServerApp.port_retries=0", "--ServerApp.open_browser=False", `--ServerApp.root_dir=${root}`],
      cwd: root,
      env: {
        JUPYTER_RUNTIME_DIR: join(this.dir, "runtime"),
        JUPYTER_PATH: this.dir,
        JUPYTER_CONFIG_PATH: configDir,
        REALM_JUPYTER_TOKEN: token,
        REALM_JUPYTER_PARENT: String(globalThis.process.pid),
      },
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    const server: JupyterServer = { key, process, rest: new JupyterRest({ baseUrl, token }, this.d.fetchImpl), baseUrl, token, kernels: new Set() };
    const ended: { output: string | null } = { output: null };
    void process.exited.then((r) => {
      ended.output = r.output;
      this.servers.delete(key);
      for (const id of server.kernels) { const k = this.kernelsById.get(id); if (k) this.drop(k); }
    });
    const deadline = Date.now() + (this.d.readyMs ?? SERVER_READY_MS);
    while (!(await server.rest.ready())) {
      if (ended.output !== null) throw new RpcError("JUPYTER_FAILED", `Jupyter stopped as it started: ${lastLine(ended.output) || "no output"}`);
      if (Date.now() > deadline) {
        await process.stop();
        throw new RpcError("JUPYTER_FAILED", "Jupyter did not answer within three minutes.");
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return server;
  }

  private kernel(kernelId: string): Kernel {
    const k = this.kernelsById.get(kernelId);
    if (!k || k.state === "dead") throw new RpcError("NOT_FOUND", `kernel ${kernelId} is not running`);
    return k;
  }

  run(kernelId: string, cellId: string, code: string): { ok: true } {
    const k = this.kernel(kernelId);
    const msgId = k.channel.execute(code);
    k.pending.set(msgId, cellId);
    this.d.broadcast("notebooks.cell", { kernelId, cellId, state: "queued", count: null });
    this.armIdle(k);
    return { ok: true };
  }

  async interrupt(kernelId: string): Promise<{ ok: true }> {
    const k = this.kernel(kernelId);
    await k.server.rest.interrupt(kernelId);
    return { ok: true };
  }

  async restart(kernelId: string): Promise<{ ok: true }> {
    const k = this.kernel(kernelId);
    this.abortPending(k);
    await k.server.rest.restart(kernelId);
    return { ok: true };
  }

  async stop(kernelId: string): Promise<{ ok: true }> {
    const k = this.kernelsById.get(kernelId);
    if (!k) return { ok: true };
    this.kernelsById.delete(kernelId);
    if (k.idle) clearTimeout(k.idle);
    k.channel.close();
    this.abortPending(k);
    k.server.kernels.delete(kernelId);
    await k.server.rest.deleteSession(k.sessionId).catch(() => {});
    this.d.broadcast("notebooks.status", { kernelId, state: "dead" });
    if (k.server.kernels.size === 0) {
      this.servers.delete(k.server.key);
      await k.server.process.stop();
    }
    return { ok: true };
  }

  async close(): Promise<void> {
    await Promise.all([...this.kernelsById.keys()].map((id) => this.stop(id)));
    const left = await Promise.allSettled([...this.servers.values()]);
    this.servers.clear();
    await Promise.all(left.map((s) => (s.status === "fulfilled" ? s.value.process.stop() : null)));
  }

  private setState(k: Kernel, state: KernelState): void {
    if (k.state === state || k.state === "dead") return;
    k.state = state;
    if (state === "restarting") this.abortPending(k);
    this.d.broadcast("notebooks.status", { kernelId: k.kernelId, state });
  }

  private cell(k: Kernel, parent: string, state: CellRunState, count: number | null): void {
    const cellId = k.pending.get(parent);
    if (cellId !== undefined) this.d.broadcast("notebooks.cell", { kernelId: k.kernelId, cellId, state, count });
  }

  private abortPending(k: Kernel): void {
    for (const cellId of k.pending.values()) this.d.broadcast("notebooks.cell", { kernelId: k.kernelId, cellId, state: "aborted", count: null });
    k.pending.clear();
  }

  /** The kernel's socket or its server went away without a stop: it is dead, and forgotten. */
  private drop(k: Kernel): void {
    if (!this.kernelsById.has(k.kernelId)) return;
    void this.stop(k.kernelId);
  }

  /** Each run pushes the stop back; a kernel still busy when the time comes is given another round. */
  private armIdle(k: Kernel): void {
    if (k.idle) clearTimeout(k.idle);
    k.idle = setTimeout(() => {
      if (k.state === "busy") return this.armIdle(k);
      void this.stop(k.kernelId);
    }, this.d.idleMs ?? KERNEL_IDLE_MS);
    k.idle.unref?.();
  }
}

const publicKernel = (k: Kernel): NotebookKernel => ({ kernelId: k.kernelId, displayName: k.displayName, state: k.state, path: k.path });
const lastLine = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
