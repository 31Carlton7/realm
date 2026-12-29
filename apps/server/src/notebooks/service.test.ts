import { afterEach, describe, expect, it } from "vitest";
import { Methods, type EventName } from "@realm/contracts";
import { startFakeJupyter, type FakeJupyter } from "./fake-jupyter";
import type { JupyterProcess, NotebookMachine } from "./machine";
import { NotebookService, SERVER_CONFIG } from "./service";

type Started = { argv: string[]; cwd: string; env: Record<string, string>; fake: Promise<FakeJupyter>; stopped: boolean };

/** A machine whose "Jupyter Server" is the in-process fake, on the port and token the service chose. */
function fakeMachine(o: { bins?: Record<string, string>; files?: string[]; importable?: string[]; installFails?: string } = {}) {
  const bins = { ...o.bins };
  const started: Started[] = [];
  const written = new Map<string, string>();
  let installs = 0;
  const m: NotebookMachine = {
    platform: "darwin",
    which: (bin) => bins[bin] ?? null,
    exists: (p) => (o.files ?? []).includes(p),
    imports: async (python) => (o.importable ?? []).includes(python),
    async installUv() {
      installs++;
      if (o.installFails) throw new Error(o.installFails);
      bins.uv = "/home/.local/bin/uv";
    },
    freePort: async () => 0,
    startServer({ argv, cwd, env }) {
      const port = Number(argv.find((a) => a.startsWith("--ServerApp.port="))!.split("=")[1]);
      const fake = startFakeJupyter({ token: env.REALM_JUPYTER_TOKEN!, port });
      const entry: Started = { argv, cwd, env, fake, stopped: false };
      started.push(entry);
      let done!: (r: { code: number | null; signal: string | null; output: string }) => void;
      const exited = new Promise<{ code: number | null; signal: string | null; output: string }>((r) => { done = r; });
      const proc: JupyterProcess = {
        pid: 4242, exited,
        async stop() {
          entry.stopped = true;
          await (await fake).close();
          done({ code: 0, signal: null, output: "" });
        },
      };
      return proc;
    },
    writeFile: (p, text) => { written.set(p, text); },
  };
  return { m, started, written, installs: () => installs };
}

/** Real free ports: the fake listens on the port the service hands it. */
async function withPorts(m: NotebookMachine): Promise<NotebookMachine> {
  const { createServer } = await import("node:net");
  m.freePort = () => new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); });
  });
  return m;
}

let services: NotebookService[] = [];
afterEach(async () => {
  await Promise.all(services.map((s) => s.close()));
  services = [];
});

function service(m: NotebookMachine | null, o: { idleMs?: number; folders?: Record<string, string> } = {}) {
  const events: { event: EventName; payload: unknown }[] = [];
  const s = new NotebookService({
    machine: m, home: "/realm-home",
    spaceFolder: (id) => (o.folders ?? { sp1: "/space" })[id] ?? null,
    broadcast: (event, payload) => { events.push({ event, payload }); },
    idleMs: o.idleMs, readyMs: 5_000,
  });
  services.push(s);
  return { s, events };
}

const until = async (cond: () => boolean, what: string) => {
  const end = Date.now() + 3_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

const cellEvents = (events: { event: EventName; payload: unknown }[], cellId: string) =>
  events.filter((e) => e.event === "notebooks.cell" && (e.payload as { cellId: string }).cellId === cellId).map((e) => e.payload as { state: string; count: number | null });
const outputsOf = (events: { event: EventName; payload: unknown }[], cellId: string) =>
  events.filter((e) => e.event === "notebooks.output" && (e.payload as { cellId: string }).cellId === cellId).map((e) => e.payload as { output: Record<string, unknown>; displayId: string | null; replace: boolean });

describe("notebooks.installUv's params", () => {
  it("refuse a call that does not carry confirm: true", () => {
    const params = Methods["notebooks.installUv"].params;
    expect(params.safeParse({ path: "/a.ipynb" }).success).toBe(false);
    expect(params.safeParse({ path: "/a.ipynb", confirm: false }).success).toBe(false);
    expect(params.safeParse({ path: "/a.ipynb", confirm: true }).success).toBe(true);
  });
});

describe("NotebookService setup", () => {
  it("answers that a build without the machine runs no notebooks", async () => {
    await expect(service(null).s.setup("/space/a.ipynb")).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("offers to install uv only when there is no way to start Jupyter", async () => {
    expect(await service(fakeMachine().m).s.setup("/space/a.ipynb")).toEqual({ server: null, kernel: null, canInstallUv: true, installing: false, installError: null });
    expect((await service(fakeMachine({ bins: { jupyter: "/j/jupyter" } }).m).s.setup("/space/a.ipynb")).canInstallUv).toBe(false);
  });

  it("refuses a path that is not a notebook's absolute path", async () => {
    await expect(service(fakeMachine().m).s.setup("a.ipynb")).rejects.toMatchObject({ code: "BAD_PATH" });
    await expect(service(fakeMachine().m).s.setup("/space/a.py")).rejects.toMatchObject({ code: "BAD_PATH" });
  });

  it("installs uv when asked, says so as it goes, and then finds the server through it", async () => {
    const f = fakeMachine();
    const { s, events } = service(f.m);
    const after = await s.installUv("/space/a.ipynb");
    expect(f.installs()).toBe(1);
    expect(after).toMatchObject({ server: "uv", kernel: "server", canInstallUv: false, installing: false, installError: null });
    expect(events.map((e) => [e.event, (e.payload as { installing: boolean }).installing])).toEqual([["notebooks.setup.changed", true], ["notebooks.setup.changed", false]]);
  });

  it("keeps what a failed install said", async () => {
    const f = fakeMachine({ installFails: "curl: (6) Could not resolve host: astral.sh" });
    const after = await service(f.m).s.installUv("/space/a.ipynb");
    expect(after).toMatchObject({ server: null, canInstallUv: true, installError: "curl: (6) Could not resolve host: astral.sh" });
  });

  it("does not run the installer when uv is already there", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    await service(f.m).s.installUv("/space/a.ipynb");
    expect(f.installs()).toBe(0);
  });
});

describe("NotebookService kernels", () => {
  it("refuses to start without Jupyter, and starts nothing", async () => {
    const f = fakeMachine();
    await expect(service(f.m).s.startKernel("sp1", "/space/a.ipynb")).rejects.toMatchObject({ code: "NO_JUPYTER" });
    expect(f.started).toEqual([]);
  });

  it("starts one server for the space's folder on loopback, with the token in its environment and never on its command line", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/nb/a.ipynb");
    expect(k).toMatchObject({ displayName: "Python 3 (ipykernel)", path: "/space/nb/a.ipynb" });
    expect(f.started).toHaveLength(1);
    const [run] = f.started;
    expect(run!.cwd).toBe("/space");
    expect(run!.argv).toEqual(expect.arrayContaining(["--ServerApp.ip=127.0.0.1", "--ServerApp.open_browser=False", "--ServerApp.root_dir=/space"]));
    // Exactly these: the token goes only under Realm's own name, which the server config takes back out.
    expect(run!.env).toEqual({
      JUPYTER_RUNTIME_DIR: "/realm-home/jupyter/runtime", JUPYTER_PATH: "/realm-home/jupyter", JUPYTER_CONFIG_PATH: "/realm-home/jupyter/config",
      REALM_JUPYTER_PARENT: String(process.pid), REALM_JUPYTER_TOKEN: expect.stringMatching(/^[0-9a-f]{48}$/),
    });
    const token = run!.env.REALM_JUPYTER_TOKEN!;
    expect(run!.argv.join(" ")).not.toContain(token);
    expect(f.written.get("/realm-home/jupyter/config/jupyter_server_config.py")).toBe(SERVER_CONFIG);
    const fake = await run!.fake;
    expect([...fake.sessions.values()]).toEqual([{ path: "nb/a.ipynb", kernelName: "python3", kernelId: k.kernelId }]);

    // The same notebook again is the same kernel; another notebook in the folder shares the server.
    expect((await s.startKernel("sp1", "/space/nb/a.ipynb")).kernelId).toBe(k.kernelId);
    const other = await s.startKernel("sp1", "/space/b.ipynb");
    expect(other.kernelId).not.toBe(k.kernelId);
    expect(f.started).toHaveLength(1);
  });

  it("roots a notebook outside the space at its own folder", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s } = service(await withPorts(f.m));
    await s.startKernel("sp1", "/elsewhere/x/a.ipynb");
    expect(f.started[0]!.cwd).toBe("/elsewhere/x");
    expect([...(await f.started[0]!.fake).sessions.values()][0]!.path).toBe("a.ipynb");
  });

  it("registers the project's .venv as a kernelspec under Realm's home and starts that kernel", async () => {
    const files = ["/space/.venv", "/space/.venv/bin/python"];
    const f = fakeMachine({ bins: { uv: "/u/uv" }, files, importable: ["/space/.venv/bin/python"] });
    const { s } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    expect(k.displayName).toBe("Python (.venv)");
    const [path, text] = [...f.written].find(([p]) => p.endsWith("kernel.json"))!;
    expect(path).toMatch(/^\/realm-home\/jupyter\/kernels\/realm-venv-[0-9a-f]{12}\/kernel\.json$/);
    expect(JSON.parse(text)).toEqual({ argv: ["/space/.venv/bin/python", "-m", "ipykernel_launcher", "-f", "{connection_file}"], display_name: "Python (.venv)", language: "python" });
    expect([...(await f.started[0]!.fake).sessions.values()][0]!.kernelName).toMatch(/^realm-venv-/);
  });

  it("refuses an unknown space", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    await expect(service(f.m).s.startKernel("nope", "/space/a.ipynb")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("streams a cell's output and its count, and says when it is done", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    s.run(k.kernelId, "c1", "print(hello)");
    await until(() => cellEvents(events, "c1").some((e) => e.state === "done"), "c1 done");
    expect(cellEvents(events, "c1")).toEqual([{ kernelId: k.kernelId, cellId: "c1", state: "queued", count: null }, { kernelId: k.kernelId, cellId: "c1", state: "running", count: 1 }, { kernelId: k.kernelId, cellId: "c1", state: "done", count: 1 }]);
    expect(outputsOf(events, "c1")).toEqual([{ kernelId: k.kernelId, cellId: "c1", output: { output_type: "stream", name: "stdout", text: "hello\n" }, displayId: null, replace: false }]);
    expect(events.some((e) => e.event === "notebooks.status" && (e.payload as { state: string }).state === "busy")).toBe(true);
  });

  it("keeps outputs as nbformat stores them: results, errors and displays", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    s.run(k.kernelId, "r", "41 + 1");
    s.run(k.kernelId, "d", "display(a)");
    s.run(k.kernelId, "u", "update(b)");
    await until(() => cellEvents(events, "u").some((e) => e.state === "done"), "u done");
    expect(outputsOf(events, "r")[0]!.output).toEqual({ output_type: "execute_result", data: { "text/plain": "41 + 1" }, metadata: {}, execution_count: 1 });
    expect(outputsOf(events, "d")[0]).toMatchObject({ output: { output_type: "display_data", data: { "text/plain": "a" } }, displayId: "d1", replace: false });
    expect(outputsOf(events, "u")[0]).toMatchObject({ output: { output_type: "display_data", data: { "text/plain": "b" } }, displayId: "d1", replace: true });
  });

  it("marks a failing cell failed with its error, and the cells queued behind it aborted", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    s.run(k.kernelId, "bad", "raise ValueError");
    s.run(k.kernelId, "next", "print(never)");
    await until(() => cellEvents(events, "next").some((e) => e.state === "aborted"), "next aborted");
    expect(cellEvents(events, "bad").at(-1)).toMatchObject({ state: "failed", count: 1 });
    expect(outputsOf(events, "bad")[0]!.output).toMatchObject({ output_type: "error", ename: "ValueError", evalue: "boom" });
    expect(outputsOf(events, "next")).toEqual([]);
  });

  it("interrupts a running cell", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    s.run(k.kernelId, "slow", "sleep");
    await until(() => cellEvents(events, "slow").some((e) => e.state === "running"), "slow running");
    await s.interrupt(k.kernelId);
    await until(() => cellEvents(events, "slow").some((e) => e.state === "failed"), "slow failed");
    expect(outputsOf(events, "slow")[0]!.output).toMatchObject({ output_type: "error", ename: "KeyboardInterrupt" });
  });

  it("aborts what was waiting when the kernel restarts", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    s.run(k.kernelId, "slow", "sleep");
    s.run(k.kernelId, "after", "print(x)");
    await until(() => cellEvents(events, "slow").some((e) => e.state === "running"), "slow running");
    await s.restart(k.kernelId);
    expect(cellEvents(events, "slow").at(-1)!.state).toBe("aborted");
    expect(cellEvents(events, "after").at(-1)!.state).toBe("aborted");
    await until(() => events.some((e) => e.event === "notebooks.status" && (e.payload as { state: string }).state === "restarting"), "restarting");
    // The kernel runs again after the restart.
    s.run(k.kernelId, "again", "print(y)");
    await until(() => cellEvents(events, "again").some((e) => e.state === "done"), "again done");
  });

  it("stops the kernel's session, and the server with its last kernel", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const a = await s.startKernel("sp1", "/space/a.ipynb");
    const b = await s.startKernel("sp1", "/space/b.ipynb");
    const fake = await f.started[0]!.fake;
    await s.stop(a.kernelId);
    expect(fake.calls.filter((c) => c.startsWith("DELETE /api/sessions/"))).toHaveLength(1);
    expect(f.started[0]!.stopped).toBe(false);
    expect(s.kernels().map((k) => k.kernelId)).toEqual([b.kernelId]);
    await s.stop(b.kernelId);
    expect(f.started[0]!.stopped).toBe(true);
    expect(events.filter((e) => e.event === "notebooks.status" && (e.payload as { state: string }).state === "dead")).toHaveLength(2);
    expect(() => s.run(a.kernelId, "c", "print(x)")).toThrow(/not running/);
  });

  it("stops a kernel nobody has run anything in for the idle time", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s } = service(await withPorts(f.m), { idleMs: 50 });
    await s.startKernel("sp1", "/space/a.ipynb");
    await until(() => s.kernels().length === 0 && f.started[0]!.stopped, "the idle stop to take the server down");
  });

  it("forgets a kernel whose socket went away", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s, events } = service(await withPorts(f.m));
    const k = await s.startKernel("sp1", "/space/a.ipynb");
    (await f.started[0]!.fake).dropSockets();
    await until(() => s.kernels().length === 0, "the kernel to be dropped");
    expect(events.some((e) => e.event === "notebooks.status" && (e.payload as { kernelId: string; state: string }).kernelId === k.kernelId && (e.payload as { state: string }).state === "dead")).toBe(true);
  });

  it("stops every server on close", async () => {
    const f = fakeMachine({ bins: { uv: "/u/uv" } });
    const { s } = service(await withPorts(f.m));
    await s.startKernel("sp1", "/space/a.ipynb");
    await s.startKernel("sp1", "/elsewhere/b.ipynb");
    await s.close();
    expect(f.started.map((x) => x.stopped)).toEqual([true, true]);
  });
});
