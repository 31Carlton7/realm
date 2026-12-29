// Measures one dev server per variant for one sample app (X2_APP = vite | next).
// Env: X2_ROOT work folder (wiped), X2_SRC this x2 folder, X2_UBYTES extent tool, X2_OUT results folder,
// X2_RUNS runs (default 5), X2_PHASES comma list (default alone,both,hosts).
import { execFileSync, spawn } from "node:child_process";
import { closeSync, cpSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const APP = process.env.X2_APP;
const ROOT = process.env.X2_ROOT;
const SRC = process.env.X2_SRC;
const UBYTES = process.env.X2_UBYTES;
const OUT = process.env.X2_OUT;
const RUNS = Number(process.env.X2_RUNS ?? 5);
const PHASES = (process.env.X2_PHASES ?? "alone,both,hosts").split(",");
const IDLE_MS = 10_000;

const main = join(ROOT, "main");
const variants = { A: join(ROOT, "A"), B: join(ROOT, "B") };
const ports = { A: 41000, B: 41010 };
const VISIT = ["about", "settings", "list", "form", "chart"];
const cacheDir = (dir) => (APP === "next" ? join(dir, ".next") : join(dir, "node_modules", ".vite"));
const homeFile = (dir) => (APP === "next" ? join(dir, "app", "page.jsx") : join(dir, "src", "Home.jsx"));
const origin = (v, host = "127.0.0.1") => `http://${host}:${ports[v]}`;

const out = { app: APP, env: {}, setup: {}, runs: [], hosts: [], disk: [] };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
const now = () => performance.now();
const save = () => writeFileSync(join(OUT, `results-${APP}.json`), JSON.stringify(out, null, 1));

function setup() {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  cpSync(join(SRC, "apps", APP), main, { recursive: true });
  let t = now();
  sh("pnpm", ["install"], main);
  out.setup.installMs = now() - t;
  sh("git", ["init", "-q", "-b", "main"], main);
  sh("git", ["add", "-A"], main);
  sh("git", ["-c", "user.name=x2", "-c", "user.email=x2@example.invalid", "commit", "-qm", "sample"], main);
  // As Realm does: `git worktree add`, then the source's node_modules cloned with `cp -c -R`
  // (apps/server/src/workspace/node-modules-seed.ts) because the pnpm lockfiles are identical.
  for (const v of ["A", "B"]) {
    sh("git", ["worktree", "add", "-q", "-b", `variant-${v}`, variants[v]], main);
    t = now();
    sh("cp", ["-c", "-R", join(main, "node_modules"), join(variants[v], "node_modules")], variants[v]);
    out.setup[`seed${v}Ms`] = now() - t;
  }
  out.setup.store = sh("pnpm", ["store", "path"], main);
  const pkg = (name) => JSON.parse(readFileSync(join(main, "node_modules", name, "package.json"), "utf8")).version;
  out.env.packages = Object.fromEntries(
    (APP === "next" ? ["next", "react", "react-dom", "recharts"] : ["vite", "@vitejs/plugin-react", "react", "react-dom", "react-router", "recharts"]).map((n) => [n, pkg(n)]),
  );
  out.env.node = process.version;
  out.env.pnpm = sh("pnpm", ["--version"]);
  out.env.macos = sh("sw_vers", []).replace(/\s+/g, " ");
  out.env.machine = sh("sysctl", ["-n", "hw.model", "machdep.cpu.brand_string", "hw.ncpu", "hw.memsize"]).split("\n").join(" | ");
}

function ub(target, keep = [main, out.setup.store]) {
  return JSON.parse(sh(UBYTES, [target, "--keep", ...keep], ROOT));
}

function disk(label) {
  const r = { label };
  for (const v of ["A", "B"]) {
    r[v] = {
      variant: ub(variants[v]),
      nodeModules: ub(join(variants[v], "node_modules")),
      cache: ub(cacheDir(variants[v])),
    };
  }
  r.main = ub(main, [out.setup.store]);
  out.disk.push(r);
  log("disk", label, JSON.stringify(r));
}

function tree(rootPid) {
  const rows = sh("ps", ["-axo", "pid=,ppid=,rss=,comm="])
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .map(([pid, ppid, rss, ...c]) => ({ pid: +pid, ppid: +ppid, rss: +rss * 1024, comm: basename(c.join(" ")) }));
  const set = new Set([rootPid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!set.has(r.pid) && set.has(r.ppid)) (set.add(r.pid), (grew = true));
  }
  return rows.filter((r) => set.has(r.pid));
}

function footprints(pids) {
  const args = ["--noCategories", "-f", "bytes", ...pids.map(String)];
  let txt;
  try {
    txt = execFileSync("footprint", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    txt = execFileSync("sudo", ["-n", "footprint", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  }
  const m = {};
  for (const x of txt.matchAll(/\[(\d+)\]: [^\n]*?Footprint: (\d+) B/g)) m[+x[1]] = +x[2];
  return m;
}

function memory(proc) {
  const procs = tree(proc.pid);
  const fp = footprints(procs.map((p) => p.pid));
  return {
    rss: procs.reduce((s, p) => s + p.rss, 0),
    footprint: procs.reduce((s, p) => s + (fp[p.pid] ?? 0), 0),
    procs: procs.map((p) => ({ comm: p.comm, rss: p.rss, footprint: fp[p.pid] ?? null })),
  };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const portOpen = (port) =>
  new Promise((res) => {
    const s = connect(port, "127.0.0.1");
    s.once("connect", () => (s.destroy(), res(true)));
    s.once("error", () => res(false));
  });

async function start(v, extraEnv = {}) {
  for (let i = 0; i < 100 && (await portOpen(ports[v])); i++) await sleep(100);
  const args =
    APP === "next"
      ? ["dev", "--port", String(ports[v]), "--hostname", "127.0.0.1"]
      : ["dev", "--port", String(ports[v]), "--strictPort", "--host", "127.0.0.1"];
  const logFile = join(OUT, "logs", `${v}-${Date.now()}.log`);
  const fd = openSync(logFile, "w");
  const t0 = now();
  // Its own process group, so stop() signals exactly the tree this script started.
  const child = spawn("pnpm", args, { cwd: variants[v], detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", ...extraEnv } });
  closeSync(fd);
  return { v, pid: child.pid, t0, logFile };
}

async function stop(proc) {
  const pids = tree(proc.pid).map((p) => p.pid);
  try {
    process.kill(-proc.pid, "SIGTERM");
  } catch {}
  for (let i = 0; i < 100 && pids.some(alive); i++) await sleep(100);
  for (const p of pids.filter(alive)) {
    try {
      process.kill(p, "SIGKILL");
    } catch {}
  }
  await sleep(300);
}

async function first200(proc, path, limitMs = 240_000) {
  const url = origin(proc.v) + path;
  while (now() - proc.t0 < limitMs) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(limitMs) });
      await r.arrayBuffer();
      if (r.status === 200) return now() - proc.t0;
    } catch {}
    await sleep(20);
  }
  throw new Error(`no 200 from ${url}`);
}

let browser;
async function draw(page, url, name) {
  await page.goto(url, { waitUntil: "load", timeout: 240_000 });
  await page.waitForSelector(`body[data-ready="${name}"]`, { timeout: 240_000 });
}

async function visitAll(v) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const ms = {};
  for (const r of VISIT) {
    const t = now();
    await draw(page, `${origin(v)}/${r}`, r);
    ms[r] = now() - t;
  }
  return { ctx, ms };
}

async function alone(v, run) {
  const r = { variant: v };
  rmSync(cacheDir(variants[v]), { recursive: true, force: true });

  let p = await start(v);
  r.coldNoCache200 = await first200(p, "/");
  let ctx = await browser.newContext();
  await draw(await ctx.newPage(), origin(v) + "/", "home");
  r.coldNoCacheDrawn = now() - p.t0;
  await ctx.close();
  await sleep(IDLE_MS);
  r.memIdle = memory(p);
  const visit = await visitAll(v);
  r.firstVisitMs = visit.ms;
  await sleep(IDLE_MS);
  r.memVisited = memory(p);
  await visit.ctx.close();
  await stop(p);

  // Wake: stop, start again, the route last shown.
  p = await start(v);
  r.wake200 = await first200(p, "/chart");
  ctx = await browser.newContext();
  await draw(await ctx.newPage(), origin(v) + "/chart", "chart");
  r.wakeDrawn = now() - p.t0;
  await ctx.close();
  await stop(p);

  // Start with the cache left by the earlier runs, home route.
  p = await start(v);
  r.cached200 = await first200(p, "/");
  ctx = await browser.newContext();
  await draw(await ctx.newPage(), origin(v) + "/", "home");
  r.cachedDrawn = now() - p.t0;
  await ctx.close();
  await stop(p);
  log(run, "alone", v, JSON.stringify({ ...r, memIdle: r.memIdle.footprint, memVisited: r.memVisited.footprint }));
  return r;
}

async function both(run) {
  const r = {};
  const ps = { A: await start("A"), B: await start("B") };
  const t = await Promise.all(["A", "B"].map((v) => first200(ps[v], "/")));
  r.start200 = { A: t[0], B: t[1] };
  for (const v of ["A", "B"]) {
    const ctx = await browser.newContext();
    await draw(await ctx.newPage(), origin(v) + "/", "home");
    await ctx.close();
  }
  await sleep(IDLE_MS);
  r.memIdle = { A: memory(ps.A), B: memory(ps.B) };
  const visits = await Promise.all(["A", "B"].map(visitAll));
  await sleep(IDLE_MS);
  r.memVisited = { A: memory(ps.A), B: memory(ps.B) };
  await Promise.all(visits.map((x) => x.ctx.close()));

  // Edits in A, with both variants' home pages open and connected for hot reload.
  const pages = {};
  const frames = { A: [], B: [] };
  const loads = { A: 0, B: 0 };
  for (const v of ["A", "B"]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("websocket", (ws) => ws.on("framereceived", (f) => frames[v].push({ t: now(), d: String(f.payload).slice(0, 100) })));
    page.on("load", () => loads[v]++);
    await draw(page, origin(v) + "/", "home");
    pages[v] = { ctx, page };
  }
  await sleep(2000);
  const file = homeFile(variants.A);
  const original = readFileSync(file, "utf8");
  r.edits = [];
  for (const mark of [`HOME-MARK-${run}1`, "HOME-MARK-0", `HOME-MARK-${run}2`, "HOME-MARK-0"]) {
    const loadsBefore = { ...loads };
    const t0 = now();
    writeFileSync(file, original.replace(/HOME-MARK-\d+/, mark));
    let ms = null;
    try {
      await pages.A.page.waitForFunction((m) => document.getElementById("mark")?.textContent === m, mark, { timeout: 60_000 });
      ms = now() - t0;
    } catch {}
    await sleep(3000);
    r.edits.push({
      mark,
      ms,
      aReloaded: loads.A > loadsBefore.A,
      bReloaded: loads.B > loadsBefore.B,
      bMark: await pages.B.page.textContent("#mark"),
      bFrames: frames.B.filter((f) => f.t >= t0).map((f) => f.d),
      aFrames: frames.A.filter((f) => f.t >= t0).length,
    });
  }
  r.bClean = sh("git", ["status", "--porcelain"], variants.B) === "";
  for (const v of ["A", "B"]) await pages[v].ctx.close();
  await Promise.all(["A", "B"].map((v) => stop(ps[v])));
  log(run, "both", JSON.stringify({ start200: r.start200, idle: [r.memIdle.A.footprint, r.memIdle.B.footprint], visited: [r.memVisited.A.footprint, r.memVisited.B.footprint], edits: r.edits.map((e) => [e.ms, e.bReloaded, e.bMark, e.bFrames.length]) }));
  return r;
}

function curlStatus(host, path, headers = []) {
  try {
    return sh("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "60", "-H", `Host: ${host}:${ports.A}`, ...headers.flatMap((h) => ["-H", h]), `${origin("A")}${path}`]);
  } catch (e) {
    return `error ${e.status}`;
  }
}

function curlUpgrade(host, path, originHeader) {
  let txt = "";
  try {
    txt = sh("curl", ["-s", "-i", "--max-time", "3", "-H", `Host: ${host}:${ports.A}`, "-H", `Origin: ${originHeader}`, "-H", "Connection: Upgrade", "-H", "Upgrade: websocket", "-H", "Sec-WebSocket-Version: 13", "-H", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", `${origin("A")}${path}`]);
  } catch (e) {
    txt = String(e.stdout ?? "");
  }
  return txt.split("\n")[0]?.trim() || "no response";
}

async function hostCheck(label, host, extraEnv = {}) {
  const p = await start("A", extraEnv);
  await first200(p, "/");
  const o = `http://${host}:${ports.A}`;
  const res = { label, host, env: extraEnv, doc: null, assets: {}, assetErrors: [], failed: [], ws: [], console: [], drawn: false, click: false, hmr: false };
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("response", (r) => {
    const t = r.request().resourceType();
    if (r.status() >= 400 && res.assetErrors.length < 8) res.assetErrors.push(`${r.status()} ${t} ${r.url().slice(0, 120)}`);
    if (t !== "script" && t !== "fetch" && t !== "stylesheet") return;
    res.assets[r.status()] = (res.assets[r.status()] ?? 0) + 1;
  });
  page.on("requestfailed", (r) => res.failed.length < 5 && res.failed.push(`${r.failure()?.errorText} ${r.url().slice(0, 120)}`));
  page.on("websocket", (ws) => {
    const w = { url: ws.url().replace(/token=[^&]+/, "token=…"), frames: 0, closed: false };
    res.ws.push(w);
    ws.on("framereceived", () => w.frames++);
    ws.on("close", () => (w.closed = true));
    ws.on("socketerror", (e) => (w.error = String(e)));
  });
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && res.console.length < 8 && res.console.push(m.text().slice(0, 240)));
  try {
    const resp = await page.goto(o + "/", { waitUntil: "load", timeout: 120_000 });
    res.doc = resp?.status() ?? null;
  } catch (e) {
    res.doc = String(e).slice(0, 160);
  }
  try {
    await page.waitForSelector('body[data-ready="home"]', { timeout: 30_000 });
    res.drawn = true;
    await page.click("#inc");
    res.click = (await page.textContent("#inc")).includes("1");
  } catch {}
  await sleep(2000);
  const file = homeFile(variants.A);
  const original = readFileSync(file, "utf8");
  const t0 = now();
  writeFileSync(file, original.replace(/HOME-MARK-\d+/, "HOME-MARK-77"));
  try {
    await page.waitForFunction(() => document.getElementById("mark")?.textContent === "HOME-MARK-77", null, { timeout: 20_000 });
    res.hmr = true;
    res.hmrMs = now() - t0;
  } catch {}
  writeFileSync(file, original);
  await sleep(2000);
  await ctx.close();
  res.curl = {
    page: curlStatus(host, "/"),
    pageWrongHost: curlStatus("evil.example", "/"),
  };
  if (APP === "next") {
    res.curl.hmrSocketSameOrigin = curlUpgrade(host, "/_next/hmr", o);
    res.curl.hmrSocketOtherOrigin = curlUpgrade(host, "/_next/hmr", "http://evil.example");
  }
  res.serverLog = readFileSync(p.logFile, "utf8")
    .split("\n")
    .filter((l) => /cross|origin|allowed|block|host/i.test(l))
    .slice(0, 12);
  await stop(p);
  log("host", label, JSON.stringify(res));
  out.hosts.push(res);
  save();
}

mkdirSync(join(OUT, "logs"), { recursive: true });
setup();
disk("after seed, before any start");
save();
browser = await chromium.launch({ channel: "chrome", headless: true });
out.env.chrome = browser.version();
try {
  for (let run = 1; run <= RUNS; run++) {
    const r = { run };
    if (PHASES.includes("alone")) {
      r.A = await alone("A", run);
      r.B = await alone("B", run);
      if (run === 1) disk("after run 1 alone phases (visits done)");
    }
    if (PHASES.includes("both")) r.both = await both(run);
    out.runs.push(r);
    save();
  }
  disk("after all runs");
  if (PHASES.includes("hosts")) {
    const h = "a.b1.app-frame.localhost";
    await hostCheck("baseline 127.0.0.1", "127.0.0.1");
    await hostCheck("no config", h);
    await hostCheck("no config, one label", "a.app-frame.localhost");
    if (APP === "next") {
      for (const allowed of [["*.app-frame.localhost"], ["**.app-frame.localhost"], ["*.*.app-frame.localhost"], [h]]) {
        await hostCheck(`allowedDevOrigins ${JSON.stringify(allowed)}`, h, { X2_ALLOWED: JSON.stringify(allowed) });
      }
      await hostCheck('allowedDevOrigins ["*.app-frame.localhost"], one label', "a.app-frame.localhost", { X2_ALLOWED: JSON.stringify(["*.app-frame.localhost"]) });
    } else {
      await hostCheck('allowedHosts [".app-frame.localhost"]', h, { X2_VITE_HOSTS: JSON.stringify([".app-frame.localhost"]) });
    }
  }
} finally {
  save();
  await browser.close();
}
log("done");
