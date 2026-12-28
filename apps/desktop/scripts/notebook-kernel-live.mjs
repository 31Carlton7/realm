/**
 * Live check: realm-server runs a notebook's cells in a real Jupyter kernel.
 *
 *   pnpm build && node apps/desktop/scripts/notebook-kernel-live.mjs
 *
 * Runs on a CI runner only. It installs uv when the runner has no way to start Jupyter, starts a real
 * Jupyter Server and ipykernel through it, and SIGKILLs the realm-server it booted: nothing here is
 * for a person's Mac.
 *
 * Boots the built app quietly on a scratch home with the scripted agent, makes a space, writes a
 * notebook into its folder and drives `notebooks.*` over the app's own socket. Each row is checked
 * against what the kernel and the process table show. Rows go to results.json in LIVE_OUT_DIR and
 * LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

if (!process.env.CI) {
  console.error("notebook-kernel-live.mjs installs uv and starts Python: it runs on a CI runner only.");
  process.exit(2);
}

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-notebook-kernel-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });

const rows = [];
const writeRows = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeRows();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (typeof msg.event === "string" && msg.event.startsWith("notebooks.")) events.push(msg);
  });
  return {
    events,
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(Object.assign(new Error(`${method}: ${msg.error?.message}`), { code: msg.error?.code }))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** Every process whose command line names `needle`, as `pid args`. */
const processes = (needle) => execFileSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8" })
  .split("\n").filter((l) => l.includes(needle) && !l.includes("ps -A"));

const NOTEBOOK = {
  nbformat: 4, nbformat_minor: 5,
  metadata: { kernelspec: { name: "python3", display_name: "Python 3 (ipykernel)", language: "python" } },
  cells: [{ id: "c1", cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: ["print(\"hello\")"] }],
};

const app = await launchLiveApp({ name: "notebook-kernel", timeoutMs: 60_000 });
let api = null;
try {
  await setupLiveSpace(app.page, "Notebooks");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {})).find((s) => s.name === "Notebooks");
  const folder = space.folderPath;
  const notebook = path.join(folder, "analysis.ipynb");
  fs.writeFileSync(notebook, JSON.stringify(NOTEBOOK, null, 1) + "\n");

  const cellsOf = (cellId) => api.events.filter((e) => e.event === "notebooks.cell" && e.payload.cellId === cellId).map((e) => e.payload);
  const outputsOf = (cellId) => api.events.filter((e) => e.event === "notebooks.output" && e.payload.cellId === cellId).map((e) => e.payload);
  const settled = (cellId, ms = 60_000) => until(async () => cellsOf(cellId).find((c) => ["done", "failed", "aborted"].includes(c.state)), ms, `cell ${cellId} to finish`);

  const before = await api.call("notebooks.setup", { path: notebook });
  row("notebooks.setup reports what this runner has, and starts nothing", processes(`--ServerApp.root_dir=${folder}`).length === 0, before);

  const unconfirmed = await api.call("notebooks.installUv", { path: notebook }).then(() => "installed", (e) => e.code ?? e.message);
  row("installUv without confirm: true is refused before anything runs", unconfirmed !== "installed", { answer: unconfirmed });

  if (before.canInstallUv) {
    const after = await api.call("notebooks.installUv", { path: notebook, confirm: true });
    const changes = api.events.filter((e) => e.event === "notebooks.setup.changed").map((e) => e.payload.installing);
    row("installUv with confirm installs uv, and Jupyter is then found through it", after.server === "uv" && after.installError === null && changes.join() === "true,false", { after, changes });
  } else {
    row("installUv: not exercised, this runner already has a way to start Jupyter", true, before);
  }

  const t0 = Date.now();
  const kernel = await api.call("notebooks.kernel.start", { spaceId: space.id, path: notebook });
  row("kernel.start starts a Jupyter Server and a kernel for the notebook", typeof kernel.kernelId === "string" && kernel.path === notebook, { kernel, ms: Date.now() - t0 });

  const server = processes(`--ServerApp.root_dir=${folder}`);
  const runtime = fs.existsSync(path.join(app.home, "jupyter", "runtime")) ? fs.readdirSync(path.join(app.home, "jupyter", "runtime")) : [];
  row("the server listens on loopback with no token on its command line, its runtime files in Realm's home",
    server.length > 0 && server.every((l) => l.includes("--ServerApp.ip=127.0.0.1") && !/token/i.test(l)) && runtime.some((f) => f.startsWith("jpserver-")),
    { server, runtime });

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "print", code: "print(\"hello\")" });
  await settled("print");
  row("a print streams to stdout and the cell gets its count", cellsOf("print").at(-1).state === "done" && cellsOf("print").at(-1).count === 1
    && outputsOf("print").map((o) => o.output.text).join("") === "hello\n", { cells: cellsOf("print"), outputs: outputsOf("print") });

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "result", code: "6 * 7" });
  await settled("result");
  row("an expression's value comes back as its execute_result", outputsOf("result")[0]?.output.output_type === "execute_result" && outputsOf("result")[0]?.output.data["text/plain"] === "42", outputsOf("result"));

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "show", code: "from IPython.display import display, update_display\ndisplay('a', display_id='d1')" });
  await settled("show");
  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "update", code: "update_display('b', display_id='d1')" });
  await settled("update");
  row("a display carries its id, and update_display replaces it", outputsOf("show")[0]?.displayId === "d1" && outputsOf("show")[0]?.replace === false
    && outputsOf("update")[0]?.displayId === "d1" && outputsOf("update")[0]?.replace === true && outputsOf("update")[0]?.output.data["text/plain"] === "'b'",
    { show: outputsOf("show"), update: outputsOf("update") });

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "token", code: "import os\nprint(os.environ.get('REALM_JUPYTER_TOKEN'), os.environ.get('JUPYTER_TOKEN'))" });
  await settled("token");
  row("the kernel's environment holds no server token", outputsOf("token").map((o) => o.output.text).join("") === "None None\n", outputsOf("token"));

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "zero", code: "1/0" });
  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "behind", code: "print('never')" });
  await settled("zero");
  await settled("behind");
  row("an error fails its cell, and the cell queued behind it is aborted",
    cellsOf("zero").at(-1).state === "failed" && outputsOf("zero")[0]?.output.ename === "ZeroDivisionError" && cellsOf("behind").at(-1).state === "aborted" && outputsOf("behind").length === 0,
    { zero: cellsOf("zero"), error: outputsOf("zero").map((o) => o.output.ename), behind: cellsOf("behind") });

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "sleep", code: "import time\ntime.sleep(120)" });
  await until(async () => cellsOf("sleep").some((c) => c.state === "running"), 30_000, "the sleep to start");
  const asked = Date.now();
  await api.call("notebooks.interrupt", { kernelId: kernel.kernelId });
  await settled("sleep", 30_000);
  row("interrupt stops a running cell with KeyboardInterrupt", outputsOf("sleep")[0]?.output.ename === "KeyboardInterrupt", { ms: Date.now() - asked, cells: cellsOf("sleep") });

  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "set", code: "x = 1" });
  await settled("set");
  await api.call("notebooks.restart", { kernelId: kernel.kernelId });
  await until(async () => api.events.some((e) => e.event === "notebooks.status" && e.payload.state === "restarting"), 30_000, "restarting");
  await api.call("notebooks.run", { kernelId: kernel.kernelId, cellId: "read", code: "x" });
  await settled("read");
  row("restart forgets the kernel's state", outputsOf("read")[0]?.output.ename === "NameError", { read: cellsOf("read"), outputs: outputsOf("read").map((o) => o.output.ename) });

  await api.call("notebooks.stop", { kernelId: kernel.kernelId });
  await until(async () => processes(`--ServerApp.root_dir=${folder}`).length === 0, 20_000, "the server to stop").catch(() => null);
  row("stopping the last kernel stops the server", processes(`--ServerApp.root_dir=${folder}`).length === 0 && (await api.call("notebooks.kernels", {})).kernels.length === 0,
    { left: processes(`--ServerApp.root_dir=${folder}`) });

  // Last: realm-server dies without stopping anything, and the server config's watchdog must notice.
  await api.call("notebooks.kernel.start", { spaceId: space.id, path: notebook });
  const { pid } = await api.call("daemon.info", {});
  const started = processes(`--ServerApp.root_dir=${folder}`);
  api.close();
  api = null;
  process.kill(pid, "SIGKILL");
  const killedAt = Date.now();
  await until(async () => processes(`--ServerApp.root_dir=${folder}`).length === 0, 30_000, "the orphaned server to stop").catch(() => null);
  await sleep(500);
  row("a SIGKILLed realm-server leaves no Jupyter Server running", started.length > 0 && processes(`--ServerApp.root_dir=${folder}`).length === 0 && processes("ipykernel_launcher").length === 0,
    { started, ms: Date.now() - killedAt, left: processes(`--ServerApp.root_dir=${folder}`), kernels: processes("ipykernel_launcher") });
} catch (e) {
  row("the check ran to the end", false, { error: e instanceof Error ? e.message : String(e) });
} finally {
  api?.close();
  writeRows();
  await app.stop();
}
