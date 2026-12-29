/**
 * Does the strip between the window's edge and the page's edge get smaller with #1504, in a real
 * corner drag on a real Mac?
 *
 *   run.sh plan      the plan and the time budget; starts nothing, writes nothing
 *   run.sh prepare   checks, then seeds a scratch home per build in a hidden app. No pointer, nothing on screen
 *   run.sh run       the test itself: takes the screen and the pointer for about 5 minutes
 *   run.sh clean     removes what prepare made (state/), by the paths it recorded
 *
 * RUN launches the two builds in turn (before, after, after, before, ...), each on a fresh copy of its
 * seeded home, and drags the window's bottom right corner from 1000x640 to 1600x1000 and back with
 * posted mouse events. Main logs the window's size at each `resize`, the page logs its size at each
 * frame; analyze.mjs turns that into the strip. Then one recorded drag per build, of the window's own
 * area only. It stops by itself: at its deadline (and a separate watchdog's), at Esc or any real mouse
 * or key input, and on any exit lets go of the mouse, puts the pointer back and closes only its own app.
 */
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzeRun } from "./analyze.mjs";
import { freePort, makeDir, openState, removeMade, startedAt, startProcess, stopProcess } from "./procs.mjs";
import { CHAT, WIN, cdp, fakeScript, js, rpc, setupSpace, showScene, sleep, until } from "./scene.mjs";

const LIB = path.dirname(fileURLToPath(import.meta.url));
const MT = path.resolve(LIB, "..");
const BUILDS = path.join(MT, "builds");
const STATE = path.join(MT, "state");
const BIN = path.join(STATE, "bin");
const PILOT = path.join(BIN, "pilot");
const ELECTRON = path.join(BUILDS, "electron/Electron.app/Contents/MacOS/Electron");
const MANIFEST = path.join(STATE, "manifest.json");
const env = process.env;

/* ── The plan ─────────────────────────────────────────────────────────────────────────────── */

const ORDER_BASE = ["before", "after", "after", "before"];
const S0 = [1000, 640], S1 = [1600, 1000];
const LEG_MS = 1000, HOLD_MS = 800, CYCLES = 3, REC_CYCLES = 2, LEAD_MS = 400;
/** Measured on the GitHub rehearsal and scaled for this Mac; used only to fit pairs into the budget. */
const LAUNCH_ESTIMATE_S = Number(env.MT_LAUNCH_ESTIMATE_S ?? 9);
const BUDGET_S = Number(env.MT_BUDGET_S ?? 300);
const MAX_PAIRS = Number(env.MT_MAX_PAIRS ?? 8);
const MIN_FREE_GB = 5;
const PORT_BASE = Number(env.MT_PORT_BASE ?? 47310);
const AVOID_PORTS = new Set([18932]);
const dragMs = (cycles) => LEAD_MS + cycles * 2 * (LEG_MS + HOLD_MS) + 200;

function plan(display) {
  const rate = Math.min(120, Math.max(60, Math.round(display?.hz || 60)));
  const launchS = LAUNCH_ESTIMATE_S + dragMs(CYCLES) / 1000;
  const recS = LAUNCH_ESTIMATE_S + dragMs(REC_CYCLES) / 1000 + 4;
  const pairs = Math.max(2, Math.min(MAX_PAIRS, Math.floor((BUDGET_S - 5 - 2 * recS) / (2 * launchS))));
  const order = Array.from({ length: pairs * 2 }, (_, i) => ORDER_BASE[i % 4]);
  const expectS = 5 + order.length * launchS + 2 * recS;
  const deadlineS = Number(env.MT_DEADLINE_S ?? Math.round(Math.min(540, expectS * 1.6 + 30)));
  return { rate, launchS, recS, pairs, order, expectS, deadlineS, pointerS: (order.length * dragMs(CYCLES) + 2 * dragMs(REC_CYCLES)) / 1000 };
}

function printPlan(p, display) {
  console.log(`Screen ${display ? `${display.w}x${display.h} points at ${display.hz} Hz` : "unknown (prepare reads it)"}; drag ${S0.join("x")} -> ${S1.join("x")} and back (the larger size trimmed to fit the screen), ${p.rate} moves a second, ${LEG_MS} ms a leg, ${HOLD_MS} ms holds.`);
  console.log(`Measured: ${p.order.length} launches (${p.pairs} pairs), ${CYCLES} grow+shrink cycles each, no recorder: ${p.order.join(",")}`);
  console.log(`Recorded: 1 launch each of before and after, ${REC_CYCLES} cycles, only the window's area is recorded.`);
  console.log(`Expected: about ${Math.round(p.expectS)} s with the screen (launches estimated at ${LAUNCH_ESTIMATE_S} s each), the pointer moving for ${Math.round(p.pointerS)} s of it.`);
  console.log(`Hard deadline ${p.deadlineS} s after the countdown starts (main script and watchdog). Esc or any real mouse or key input stops it at once.`);
}

/* ── Checks ───────────────────────────────────────────────────────────────────────────────── */

const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { return `ERR ${String(e.message).split("\n")[0]}`; } };
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function filesUnder(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, base, out);
    else if (e.isFile()) out.push(path.relative(base, p));
  }
  return out;
}

/** The builds as GitHub made them: each file's hash against SHAS.json, which the job wrote. */
function checkBuilds() {
  const problems = [];
  const shasFile = path.join(BUILDS, "SHAS.json");
  if (!fs.existsSync(shasFile)) return { problems: [`no ${shasFile}: download the builds first (fetch-builds.sh)`] };
  const shas = JSON.parse(fs.readFileSync(shasFile, "utf8"));
  for (const build of ["before", "after"]) {
    const root = path.join(BUILDS, build);
    const want = shas.files?.[build] ?? {};
    if (!fs.existsSync(root)) { problems.push(`${build} build missing at ${root}`); continue; }
    const built = fs.existsSync(path.join(root, "SHA")) ? fs.readFileSync(path.join(root, "SHA"), "utf8").trim() : null;
    if (built !== shas[build]) problems.push(`${build} was built from ${built}, SHAS.json says ${shas[build]}`);
    const have = filesUnder(root);
    for (const f of Object.keys(want)) if (!have.includes(f)) problems.push(`${build}: ${f} missing`);
    for (const f of have) if (!want[f]) problems.push(`${build}: ${f} is not in SHAS.json`);
    else if (sha256(path.join(root, f)) !== want[f]) problems.push(`${build}: ${f} differs from the build`);
    const link = path.join(root, "apps/server/node_modules");
    if (!fs.existsSync(link) || fs.realpathSync(link) !== fs.realpathSync(path.join(BUILDS, "server-node_modules"))) problems.push(`${build}: apps/server/node_modules is not the shared server-node_modules`);
  }
  const nm = path.join(BUILDS, "server-node_modules");
  const sharedWant = shas.files?.shared ?? {};
  const sharedHave = fs.existsSync(nm) ? filesUnder(nm) : [];
  if (!sharedHave.length) problems.push(`no ${nm}`);
  const wrong = sharedHave.filter((f) => sharedWant[f] !== sha256(path.join(nm, f)));
  const lost = Object.keys(sharedWant).filter((f) => !sharedHave.includes(f));
  if (wrong.length || lost.length) problems.push(`server-node_modules: ${wrong.length} files differ or are extra, ${lost.length} missing (first: ${[...wrong, ...lost][0]})`);
  if (!fs.existsSync(ELECTRON)) problems.push(`no Electron at ${ELECTRON}`);
  else {
    const plist = path.join(BUILDS, "electron/Electron.app/Contents/Info.plist");
    const version = sh("plutil", ["-extract", "CFBundleShortVersionString", "raw", plist]);
    if (version !== shas.electron) problems.push(`Electron is ${version}, the builds were made with ${shas.electron}`);
    const arch = sh("lipo", ["-archs", ELECTRON]);
    if (!/arm64/.test(arch) && process.arch === "arm64") problems.push(`Electron is ${arch}, this Mac is arm64`);
  }
  return { problems, shas };
}

/** Each native module the server would load, loaded here by the same Electron as Node. */
function checkNatives() {
  const nm = path.join(BUILDS, "server-node_modules");
  const natives = fs.existsSync(nm) ? filesUnder(nm).filter((f) => f.endsWith(".node")).filter((f) => !/\/(test|build\/Debug)\//.test(f)) : [];
  const results = [];
  for (const f of natives) {
    const p = path.join(nm, f);
    const arch = sh("lipo", ["-archs", p]);
    if (!arch.includes(process.arch === "arm64" ? "arm64" : "x86_64")) { results.push({ f, arch, loads: "skipped: other arch" }); continue; }
    let out;
    try {
      out = execFileSync(ELECTRON, ["-e", `try { require(${js(p)}); console.log("ok") } catch (e) { console.log("fails: " + e.message.split("\\n")[0]) }`],
        { encoding: "utf8", env: { ...appEnv({}), ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "pipe"] }).trim();
    } catch (e) { out = `fails: ${String(e.message).split("\n")[0]}`; }
    results.push({ f, arch, loads: out });
  }
  return results;
}

function machine() {
  const freeGB = Number(sh("df", ["-k", MT]).split("\n")[1]?.split(/\s+/)[3] ?? 0) / 1024 / 1024;
  const pressure = Number(sh("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]));
  const swap = sh("sysctl", ["-n", "vm.swapusage"]);
  const power = sh("pmset", ["-g", "batt"]);
  const onMains = /AC Power/.test(power) || !/Battery/.test(power);
  const top = sh("top", ["-l", "2", "-n", "0", "-s", "1"]);
  const idle = Number([...top.matchAll(/([\d.]+)% idle/g)].at(-1)?.[1] ?? NaN);
  const lowPower = /lowpowermode\s+1/.test(sh("pmset", ["-g"]));
  return { freeGB: Math.round(freeGB * 10) / 10, pressure, swap, onMains, idle, load: os.loadavg().map((x) => Math.round(x * 10) / 10), cpus: os.cpus().length, lowPower };
}

function grants() {
  if (!fs.existsSync(PILOT)) return null;
  try { return JSON.parse(sh(PILOT, ["check"])); } catch { return null; }
}

function refuseIf(problems) {
  if (!problems.length) return;
  console.log("\nNOT READY:");
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}

function checkMachine(phase) {
  const m = machine();
  const g = grants();
  const problems = [];
  if (m.freeGB < MIN_FREE_GB) problems.push(`only ${m.freeGB} GB free on disk (needs ${MIN_FREE_GB})`);
  if (m.pressure !== 1) problems.push(`memory pressure is not normal (level ${m.pressure})`);
  if (phase === "run" && !m.onMains) problems.push("not on mains power: plug the charger in");
  if (phase === "run" && m.lowPower) problems.push("Low Power Mode is on: turn it off for the run");
  if (phase === "run" && !(m.idle >= 50)) problems.push(`the Mac is busy: ${m.idle}% CPU idle (needs 50); load ${m.load.join(" ")}`);
  if (phase === "run" && g) {
    if (!g.postEvents) problems.push("macOS does not let this app post mouse events: grant Accessibility to the app this runs in");
    if (!g.listenEvents) problems.push("macOS does not let this app watch for a person's input: grant Input Monitoring to the app this runs in");
    if (!g.screenCapture) problems.push("macOS does not let this app record the screen: grant Screen Recording to the app this runs in");
    if (g.leftDown) problems.push("the left mouse button is held down");
  }
  if (g?.display && (g.display.w < S0[0] + 40 || g.display.h < S0[1] + 80)) problems.push(`the screen is ${g.display.w}x${g.display.h}, too small for the drag`);
  return { m, g, problems };
}

/* ── Launching the app ────────────────────────────────────────────────────────────────────── */

/** The environment the app gets: nothing of the shell's Realm, Electron or Node settings, a scratch HOME. */
function appEnv(extra) {
  const base = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(REALM_|ELECTRON_|NODE_|MT_|ANTHROPIC|OPENAI|CLAUDE|CODEX|GEMINI|CURSOR|GITHUB_TOKEN|GH_TOKEN)/.test(k)) continue;
    base[k] = v;
  }
  return { ...base, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", ...extra };
}

/** The entry Electron runs: its user data folder, the hand-offs to the person stubbed, then Realm's main. */
function writeWrapper(file, build, visible) {
  const main = pathToFileURL(path.join(BUILDS, build, "apps/desktop/out/main/index.js")).href;
  fs.writeFileSync(file, `import { app, dialog, globalShortcut, Menu, Notification, shell, systemPreferences } from "electron";
app.setPath("userData", process.env.MT_USER_DATA);
for (const s of ["mute-audio", "use-mock-keychain", "disable-renderer-backgrounding", "disable-background-timer-throttling", "disable-backgrounding-occluded-windows"]) app.commandLine.appendSwitch(s);
// Never a permission prompt, a key taken from the system, a notification, a sound or a dialog.
systemPreferences.isTrustedAccessibilityClient = () => false;
systemPreferences.askForMediaAccess = async () => false;
${visible ? `globalShortcut.register = () => true;
globalShortcut.registerAll = () => {};
Notification.isSupported = () => false;
Notification.prototype.show = function () {};
shell.beep = () => {};
shell.openExternal = async () => {};
shell.openPath = async () => "";
shell.showItemInFolder = () => {};
dialog.showMessageBox = async (...a) => ({ response: typeof a.at(-1)?.cancelId === "number" ? a.at(-1).cancelId : 0, checkboxChecked: false });
dialog.showMessageBoxSync = (...a) => (typeof a.at(-1)?.cancelId === "number" ? a.at(-1).cancelId : 0);
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
dialog.showSaveDialog = async () => ({ canceled: true, filePath: "" });
dialog.showErrorBox = () => {};
Menu.prototype.popup = function () {};` : ""}
await import(${js(main)});
`);
}

/** A stand-in helper that says it is ready and waits for stdin to close, as the real ones do. */
function writeStandIn(file, line) {
  fs.writeFileSync(file, `#!/bin/bash\necho '${line}'\ncat > /dev/null\n`, { mode: 0o755 });
}

/**
 * Start one build on `live` (a folder holding home/, userdata/ and fakehome/), attach to its page and
 * main. `visible` false runs it in Realm's quiet mode, which nobody sees.
 */
async function launch(state, { build, live, scratch, logDir, visible, log }) {
  const ports = { server: await freePort(PORT_BASE, AVOID_PORTS), cdp: await freePort(PORT_BASE, AVOID_PORTS), inspect: await freePort(PORT_BASE, AVOID_PORTS) };
  const wrapper = path.join(scratch, `wrapper-${build}.mjs`);
  writeWrapper(wrapper, build, visible);
  const preload = path.join(scratch, "quiet-preload.cjs");
  fs.writeFileSync(preload, `require(${js(path.join(BUILDS, build, "apps/desktop/out/main/quiet-windows.js"))}).installQuietWindows();\n`);
  const keys = path.join(scratch, "realmkeys"), cal = path.join(scratch, "meetingwatch");
  writeStandIn(keys, '{"ready":true,"active":false}');
  writeStandIn(cal, '{"access":"notDetermined"}');
  const tmp = path.join(scratch, "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const fakeScriptFile = path.join(scratch, "fake-script.json");
  fs.writeFileSync(fakeScriptFile, fakeScript());
  const out = fs.openSync(path.join(logDir ?? scratch, `electron-${build}.log`), "a");
  const args = [`--inspect=127.0.0.1:${ports.inspect}`, ...(visible ? [] : ["-r", preload]), wrapper];
  const appEnvVars = appEnv({
    HOME: path.join(live, "fakehome"), CFFIXED_USER_HOME: path.join(live, "fakehome"), TMPDIR: `${tmp}/`,
    REALM_HOME: path.join(live, "home"), MT_USER_DATA: path.join(live, "userdata"),
    REALM_PORT: String(ports.server), REALM_DEVTOOLS_PORT: String(ports.cdp), REALM_DAEMON: "0",
    REALM_SERVER_ENTRY: path.join(BUILDS, build, "apps/server/dist/main.js"),
    REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_SCRIPT: fakeScriptFile, REALM_LIVE_APP_TOKEN: "1", REALM_HTML_MENUS: "1",
    REALM_KEYS_BIN: keys, REALM_MEETINGWATCH_BIN: cal, REALM_MACHINE_NAME: "MacBook Pro",
    ...(visible ? {} : { REALM_QUIET_WINDOWS: "1" }),
  });
  const t0 = Date.now();
  const { child, entry } = startProcess(state, `app-${build}`, ELECTRON, args, { group: true, env: appEnvVars, stdio: ["ignore", out, out] });
  fs.closeSync(out);
  const app = { build, ports, child, entry, live, page: null, main: null, api: null };
  const exited = new Promise((r) => child.once("exit", (code, sig) => r(`exited ${code ?? sig}`)));
  try {
    const targets = () => fetch(`http://127.0.0.1:${ports.cdp}/json/list`).then((r) => r.json());
    const target = await Promise.race([until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 90_000, "the page"), exited.then((e) => { throw new Error(`the app ${e} (log ${scratch})`); })]);
    app.page = await cdp(target.webSocketDebuggerUrl);
    const mt = await until(async () => (await fetch(`http://127.0.0.1:${ports.inspect}/json/list`).then((r) => r.json()))[0], 30_000, "main's inspector");
    app.main = await cdp(mt.webSocketDebuggerUrl);
    const token = await until(async () => fs.readFileSync(path.join(live, "home/live-app-token"), "utf8").trim() || null, 30_000, "the app token");
    app.api = rpc(ports.server, token);
    await app.api.ready;
    app.bootMs = Date.now() - t0;
    log?.(`  ${build} up in ${app.bootMs} ms (ports ${ports.server}/${ports.cdp}/${ports.inspect})`);
    return app;
  } catch (err) {
    await quit(app);
    throw err;
  }
}

const mainEval = (app, expr) => app.main.eval(expr, { includeCommandLineAPI: true });

/** Ask the app to quit as a SIGTERM would, then its own pid, then its group. */
async function quit(app) {
  if (!app) return "none";
  const how = await stopProcess(app.entry, { ask: app.main ? () => mainEval(app, `(process.emit("SIGTERM", "SIGTERM"), true)`).catch(() => {}) : null });
  for (const c of [app.page, app.main, app.api]) try { c?.close(); } catch { /* gone */ }
  return how;
}

/* ── Prepare ──────────────────────────────────────────────────────────────────────────────── */

function cloneDir(from, to) {
  execFileSync("cp", ["-c", "-R", from, to]);
}

async function prepare() {
  const t0 = Date.now();
  console.log("PREPARE: checks, then one hidden launch per build to seed its home. Nothing on screen, no pointer.");
  if (fs.existsSync(STATE)) refuseIf([`${STATE} is there from an earlier prepare: run.sh clean first`]);
  const builds = checkBuilds();
  refuseIf(builds.problems);
  console.log(`builds: before ${builds.shas.before}, after ${builds.shas.after}, Electron ${builds.shas.electron}; every file matches SHAS.json`);
  const natives = checkNatives();
  for (const n of natives) console.log(`native ${n.f} (${n.arch}): ${n.loads}`);
  refuseIf(natives.filter((n) => !/^ok|skipped/.test(n.loads)).map((n) => `native module ${n.f} does not load in this Electron: ${n.loads}`));

  const stateFile = path.join(os.tmpdir(), `mt-prepare-${process.pid}.json`);
  const state = openState(stateFile, { phase: "prepare", mainPid: process.pid });
  makeDir(state, STATE);
  const manifest = { made: [STATE], builds: { before: builds.shas.before, after: builds.shas.after }, seeds: {} };
  fs.mkdirSync(BIN);
  const swiftc = sh("swiftc", ["-O", "-o", PILOT, path.join(LIB, "pilot.swift")]);
  if (!fs.existsSync(PILOT)) refuseIf([`the drag tool did not compile: ${swiftc}`]);
  const { m, g, problems } = checkMachine("prepare");
  console.log("machine", js(m));
  console.log("grants and screen", js(g));
  if (g && !(g.postEvents && g.listenEvents && g.screenCapture)) console.log("NOTE: grants above are for the app this runs in now; run.sh run must run from an app that has all three.");
  if (problems.length) { removeMade(state.made); refuseIf(problems); }
  const p = plan(g?.display);
  printPlan(p, g?.display);

  const scratch = makeDir(state, path.join(STATE, "scratch"));
  let app = null;
  const onSignal = async () => { await quit(app).catch(() => {}); process.exit(130); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    for (const build of ["before", "after"]) {
      const t1 = Date.now();
      const live = path.join(STATE, `live-${build}`);
      for (const d of ["", "home", "userdata", "fakehome"]) fs.mkdirSync(path.join(live, d));
      app = await launch(state, { build, live, scratch, visible: false, log: console.log });
      const { page, api } = app;
      await mainEval(app, `(() => { const w = ${WIN}; w.setBounds({ x: 0, y: 0, width: ${S0[0]}, height: ${S0[1]} }); return true; })()`);
      await setupSpace(page, "Realm");
      const space = (await api.call("spaces.list", {}))[0];
      await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Warm up" });
      for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
      const mate = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name: "Loader", handle: "loader", brief: "" });
      const { sessionId } = await api.call("teammates.home", { id: mate.id });
      await sleep(1000);
      await api.call("sessions.send", { id: sessionId, text: CHAT.trigger });
      await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === sessionId)?.status === "idle", 600_000, "the long chat streamed");
      const scene = await showScene(page, mate.id);
      console.log(`  ${build} scene`, js(scene));
      if (!scene.wall || !scene.sidePanel) throw new Error(`the scene is not all there: ${js(scene)}`);
      await sleep(1500);
      console.log(`  ${build} quit: ${await quit(app)}`);
      app = null;
      const seed = path.join(STATE, `seed-${build}`);
      fs.renameSync(live, seed);
      manifest.seeds[build] = { seed, live, mateId: mate.id, sessionId, scene, seconds: Math.round((Date.now() - t1) / 1000) };
    }
  } catch (err) {
    console.log(`PREPARE FAILED: ${err?.stack ?? err}`);
    await quit(app).catch(() => {});
    console.log(`app log kept: ${path.join(scratch, "electron-*.log")}; run.sh clean removes ${STATE}`);
    fs.writeFileSync(MANIFEST, JSON.stringify({ ...manifest, failed: String(err) }, null, 2));
    process.exit(1);
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(stateFile, { force: true });
  manifest.preparedAt = new Date().toISOString();
  manifest.seconds = Math.round((Date.now() - t0) / 1000);
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  console.log(`\nPREPARED in ${manifest.seconds} s. ${STATE} holds the seeds (${sh("du", ["-sh", STATE]).split("\t")[0]}). Next: run.sh run`);
}

/* ── Run ──────────────────────────────────────────────────────────────────────────────────── */

async function run() {
  const tRun = Date.now();
  if (!fs.existsSync(MANIFEST)) refuseIf(["not prepared: run.sh prepare first"]);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  if (manifest.failed || !manifest.seeds?.before || !manifest.seeds?.after) refuseIf(["the last prepare did not finish: run.sh clean, then run.sh prepare"]);
  const builds = checkBuilds();
  refuseIf(builds.problems);
  if (builds.shas.before !== manifest.builds.before || builds.shas.after !== manifest.builds.after) refuseIf(["the builds changed since prepare: run.sh clean, then run.sh prepare"]);
  const lockOwner = env.MT_LOCK_DIR ? sh("sed", ["-n", "s/^pid: //p", path.join(env.MT_LOCK_DIR, "owner")]) : null;
  if (env.MT_LOCK_DIR && lockOwner !== String(process.ppid)) refuseIf([`the suite lock is not held for this run (owner pid ${lockOwner}, parent ${process.ppid})`]);
  // Hashing the builds above is a burst of work of its own, so a busy reading gets a few more tries.
  let { m, g, problems } = checkMachine("run");
  for (let i = 0; i < 5 && problems.length === 1 && problems[0].startsWith("the Mac is busy"); i++) {
    await sleep(4000);
    ({ m, g, problems } = checkMachine("run"));
  }
  if (!g) problems.push("the drag tool is missing: run.sh prepare");
  refuseIf(problems);
  const p = plan(g.display);
  printPlan(p, g.display);
  console.log(`builds: before ${builds.shas.before}, after ${builds.shas.after}`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const runsDir = path.join(MT, "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  const OUT = path.join(runsDir, stamp);
  fs.mkdirSync(OUT);
  const deadline = Date.now() + p.deadlineS * 1000;
  const state = openState(path.join(OUT, "state.json"), { phase: "run", mainPid: process.pid, mainStarted: startedAt(process.pid), deadline, pointerHome: g.pointer, pilot: PILOT });
  const scratch = makeDir(state, path.join(OUT, "scratch"));
  const progress = fs.openSync(path.join(OUT, "progress.jsonl"), "a");
  const note = (what, detail = {}) => { fs.writeSync(progress, `${js({ t: Date.now(), what, ...detail })}\n`); };
  const log = (s) => { console.log(s); note("log", { s }); };
  fs.writeFileSync(path.join(OUT, "run.json"), JSON.stringify({ machine: m, grants: g, plan: p, builds: builds.shas, manifest }, null, 2));

  // The watchdog: its own session, so a ^C or a kill of this script's group leaves it to clean up.
  const wdLog = fs.openSync(path.join(OUT, "watchdog.log"), "a");
  const wd = spawn(ELECTRON, [path.join(LIB, "watchdog.mjs"), path.join(OUT, "state.json"), String(deadline + 8000)], {
    detached: true, stdio: ["pipe", wdLog, wdLog], env: { ...appEnv({}), ELECTRON_RUN_AS_NODE: "1" },
  });
  fs.closeSync(wdLog);
  state.watchdogPid = wd.pid;
  state.save();

  // The pilot: drags on command, stops everything at a person's input, its deadline or this script's end.
  const { child: pilot, entry: pilotEntry } = startProcess(state, "pilot", PILOT, ["run", String(deadline)], { group: true, stdio: ["pipe", "pipe", "inherit"] });
  let pilotBuf = "";
  const pilotWaiters = [];
  const pilotLines = [];
  pilot.stdout.on("data", (d) => {
    pilotBuf += d;
    for (let i; (i = pilotBuf.indexOf("\n")) >= 0;) {
      const line = pilotBuf.slice(0, i);
      pilotBuf = pilotBuf.slice(i + 1);
      pilotLines.push(line);
      note("pilot", { line });
      for (const w of [...pilotWaiters]) if (w.re.test(line)) { pilotWaiters.splice(pilotWaiters.indexOf(w), 1); w.resolve(line); }
    }
  });
  const pilotSays = (re, ms) => new Promise((resolve, reject) => {
    const hit = pilotLines.find((l) => re.test(l));
    if (hit) return resolve(hit);
    const w = { re, resolve };
    pilotWaiters.push(w);
    setTimeout(() => { if (pilotWaiters.includes(w)) { pilotWaiters.splice(pilotWaiters.indexOf(w), 1); reject(new Error(`the drag tool said nothing matching ${re} in ${ms} ms`)); } }, ms);
  });

  let app = null, stopping = null, stopReason = null;
  const finish = async (reason, code) => {
    if (stopping) return stopping;
    stopReason = reason;
    stopping = (async () => {
      log(`STOP: ${reason}`);
      if (pilot.exitCode === null && pilot.signalCode === null) {
        try { pilot.stdin.write("stop\n"); } catch { /* gone */ }
        await Promise.race([new Promise((r) => pilot.once("exit", r)), sleep(1500)]);
      }
      if (pilot.exitCode === null && pilot.signalCode === null) log(`pilot: ${await stopProcess(pilotEntry, { termWaitMs: 1500 })}`);
      log(`mouse: ${sh(PILOT, ["release", String(g.pointer[0]), String(g.pointer[1])])}`);
      if (app) log(`app ${app.build}: ${await quit(app)}`);
      for (const e of state.processes) if (!e.ended) log(`${e.name}: ${await stopProcess(e)}`);
      removeMade(state.made, log);
      state.done = true;
      state.stopReason = reason;
      state.save();
      try { wd.stdin.end(); } catch { /* gone */ }
      try { log(`\n${analyzeRun(OUT)}`); } catch (e) { log(`analysis failed: ${e.message}`); }
      log(`\nRESULTS in ${OUT} (${Math.round((Date.now() - tRun) / 1000)} s in all)`);
      fs.closeSync(progress);
      process.exit(code);
    })();
    return stopping;
  };
  pilot.once("exit", (code, sig) => { if (!stopping) void finish(`the drag tool stopped (${pilotLines.findLast((l) => l.startsWith("stopped")) ?? `${code ?? sig}`})`, 2); });
  const deadlineTimer = setTimeout(() => void finish("deadline", 2), Math.max(0, deadline - Date.now()));
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.once(sig, () => void finish(sig, code));
  process.on("uncaughtException", (e) => void finish(`error: ${e?.stack ?? e}`, 1));
  process.on("unhandledRejection", (e) => void finish(`error: ${e?.stack ?? e}`, 1));
  const live = () => { if (stopping) throw new Error("stopping"); };

  const ready = await pilotSays(/^(ready|stopped)/, 10_000);
  if (ready.startsWith("stopped")) return finish(`the drag tool could not start: ${ready}`, 1);
  log(`pointer starts at ${ready.slice(6)}`);

  const display = g.display;
  let grab = null;
  let launches = 0;

  /** One launch: fresh copy of the seed, the scene, a drag (recorded or not), the app quit. */
  async function oneLaunch(li, build, { recorded = false } = {}) {
    const seed = manifest.seeds[build];
    const t0 = Date.now();
    makeDir(state, seed.live);
    for (const d of ["home", "userdata", "fakehome"]) cloneDir(path.join(seed.seed, d), path.join(seed.live, d));
    // The seed's own launch left its token: this launch writes a new one, which is the one to wait for.
    fs.rmSync(path.join(seed.live, "home/live-app-token"), { force: true });
    note("launch", { li, build, recorded });
    app = await launch(state, { build, live: seed.live, scratch, logDir: OUT, visible: true, log });
    live();
    const L = { launch: li, build, recorded, bootMs: app.bootMs, drags: [] };
    const info = await mainEval(app, `(() => { const { screen } = require("electron"); const d = screen.getPrimaryDisplay(); return { workArea: d.workArea, bounds: d.bounds, scale: d.scaleFactor, hz: d.displayFrequency }; })()`);
    const wa = info.workArea;
    const X0 = wa.x + 12, Y0 = wa.y + 8;
    // S0 is never scaled: under about 1000 wide Realm hides the side panel, or the chat behind it.
    const [W0, H0] = S0, W1 = Math.min(S1[0], wa.width - 24), H1 = Math.min(S1[1], wa.height - 24);
    Object.assign(L, { display: info, path: { X0, Y0, W0, H0, W1, H1, rate: p.rate, legMs: LEG_MS, holdMs: HOLD_MS } });
    const colour = recorded ? "#ff00ff" : "#3a3a3a";
    await mainEval(app, `(() => {
      const { BrowserWindow, app } = require("electron");
      const w = ${WIN}; globalThis.__rw = w;
      const b = new BrowserWindow({ ...${js(wa)}, frame: false, focusable: false, hasShadow: false, show: false, skipTaskbar: true, backgroundColor: ${js(colour)}, webPreferences: { sandbox: true } });
      b.__mtBackdrop = true; globalThis.__bd = b;
      b.loadURL("data:text/html," + encodeURIComponent("<body style='margin:0;background:${colour};font:600 22px -apple-system;color:#ddd'><div id=l style='position:fixed;right:28px;bottom:24px;text-align:right'></div></body>"));
      b.showInactive();
      w.setBounds({ x: ${X0}, y: ${Y0}, width: ${W0}, height: ${H0} });
      w.show(); w.moveTop(); app.focus({ steal: true }); w.focus();
      return true; })()`);
    const label = (text) => mainEval(app, `globalThis.__bd.webContents.executeJavaScript(${js(`document.getElementById('l').innerText = ${js(text)}`)}).then(() => true)`).catch(() => {});
    L.scene = await showScene(app.page, seed.mateId, path.join(OUT, "scene-failed.png"));
    L.scene.zoom = await mainEval(app, `globalThis.__rw.webContents.getZoomFactor()`);
    note("scene", { li, scene: L.scene });
    if (!L.scene.wall || !L.scene.sidePanel) throw new Error(`the scene is not all there: ${js(L.scene)}`);
    if (recorded) await app.page.eval(`(() => { for (const [id, css] of [["__edge-r", "right:0;top:0;bottom:0;width:3px"], ["__edge-b", "left:0;right:0;bottom:0;height:3px"]]) {
      const d = document.createElement("div"); d.id = id; d.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:#00ff00;" + css; document.body.append(d); } return true; })()`);
    if (li === 0 && !recorded) {
      await label("Resize test starting.\nHands off the mouse and keyboard.\nEsc stops it.");
      for (let s = 5; s > 0; s--) { console.log(`starting in ${s}...`); await label(`Resize test starts in ${s}\nHands off the mouse and keyboard.\nEsc stops it.`); await sleep(1000); live(); }
    }
    await label(recorded ? "" : `Resize test, launch ${li + 1} of ${p.order.length} (${build})\nEsc stops it.`);
    await mainEval(app, `(() => { const w = globalThis.__rw; w.moveTop(); w.focus(); return true; })()`);
    await sleep(1200);
    live();
    // The logs: main's window size at each resize, the page's size at each frame.
    await mainEval(app, `(() => { const w = globalThis.__rw; const now = () => performance.timeOrigin + performance.now();
      const size = () => { const b = w.getContentBounds(); return [now(), b.width, b.height]; };
      globalThis.__mtb = [size()]; w.on("resize", () => globalThis.__mtb.push(size())); return true; })()`);
    await app.page.eval(`(() => { const f = window.__mtf = []; const tick = (ts) => { f.push([performance.timeOrigin + ts, innerWidth, innerHeight]); requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
    const bounds = () => mainEval(app, `globalThis.__rw.getBounds()`);
    const corner = (W, H, off) => [Math.round(X0 + W + off), Math.round(Y0 + H + off)];
    const drag = async (lines) => {
      const f = path.join(scratch, "plan.txt");
      fs.writeFileSync(f, lines.map((l) => l.join(" ")).join("\n"));
      pilotLines.length = 0;
      pilot.stdin.write(`drag ${f}\n`);
      const start = Number((await pilotSays(/^drag-start/, 5000)).split(" ")[1]);
      const end = Number((await pilotSays(/^drag-end/, lines.at(-1)[0] + 10_000)).split(" ")[1]);
      live();
      return { start, end };
    };
    const reset = async () => { await mainEval(app, `(globalThis.__rw.setBounds({ x: ${X0}, y: ${Y0}, width: ${W0}, height: ${H0} }), true)`); await sleep(700); };

    if (grab === null) {
      for (const off of [2, -2, 0]) {
        await reset();
        const [cx, cy] = corner(W0, H0, off);
        await drag([[0, cx, cy, "move"], [200, cx, cy, "down"], ...Array.from({ length: 10 }, (_, i) => [300 + i * 16, cx + (i + 1) * 4, cy + (i + 1) * 3, "drag"]), [500, cx + 40, cy + 30, "drag"], [560, cx + 40, cy + 30, "up"]]);
        await sleep(300);
        const b = await bounds();
        note("probe", { off, b });
        if (b.width > W0 + 20) { grab = off; break; }
      }
      if (grab === null) throw new Error("a posted drag on the corner did not resize the window");
      log(`corner grabbed at offset ${grab}`);
      await reset();
    }

    const cycles = recorded ? REC_CYCLES : CYCLES;
    const step = 1000 / p.rate, n = Math.round(LEG_MS / step);
    const lines = [[0, ...corner(W0, H0, grab), "move"], [LEAD_MS - 200, ...corner(W0, H0, grab), "down"]];
    const legs = [];
    let t = LEAD_MS;
    for (let c = 0; c < cycles; c++) {
      for (const [kind, a, b] of [["grow", [W0, H0], [W1, H1]], ["shrink", [W1, H1], [W0, H0]]]) {
        for (let i = 1; i <= n; i++) lines.push([Math.round(t + i * step), ...corner(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, grab), "drag"]);
        legs.push({ kind, offset: t, ms: LEG_MS, hold: HOLD_MS });
        t += LEG_MS + HOLD_MS;
      }
    }
    lines.push([Math.round(t), ...corner(W0, H0, grab), "up"]);
    let rec = null, recFile = null;
    if (recorded) {
      recFile = path.join(OUT, `recording-${build}.mov`);
      const rx = X0 - 8, ry = Y0 - 6, rw = Math.min(wa.width - 4, W1 + 40), rh = Math.min(wa.height - 2, H1 + 40);
      rec = startProcess(state, `recorder-${build}`, "screencapture", ["-v", "-x", "-C", "-V", String(Math.ceil(t / 1000) + 3), `-R${rx},${ry},${rw},${rh}`, recFile], { group: true, stdio: "ignore" });
      L.recording = { file: path.basename(recFile), rect: [rx, ry, rw, rh] };
      await sleep(1500);
    }
    await mainEval(app, `(globalThis.__mtb = [globalThis.__mtb.at(-1)], true)`);
    await app.page.eval(`(window.__mtf.length = 0, true)`);
    const d = await drag(lines);
    await sleep(300);
    const logged = { bounds: await mainEval(app, `globalThis.__mtb`), frames: await app.page.eval(`window.__mtf`) };
    const widest = Math.max(...logged.bounds.map((b) => b[1]));
    L.drags.push({ n: 0, start: d.start, end: d.end, valid: widest >= W1 - 4, widest, legs: legs.map((l) => ({ kind: l.kind, start: d.start + l.offset, end: d.start + l.offset + l.ms, hold: l.hold })), ...logged });
    if (rec) { await Promise.race([new Promise((r) => rec.child.once("exit", r)), sleep(8000)]); L.recording.bytes = fs.existsSync(recFile) ? fs.statSync(recFile).size : 0; }
    L.quit = await quit(app);
    app = null;
    L.seconds = Math.round((Date.now() - t0) / 100) / 10;
    fs.writeFileSync(path.join(OUT, `launch-${li}.json`), JSON.stringify(L));
    log(`launch ${li} ${build}${recorded ? " (recorded)" : ""}: ${L.seconds} s, boot ${L.bootMs} ms, widest ${widest}${L.drags[0].valid ? "" : " (DID NOT REACH THE FULL SIZE)"}, ${L.quit}`);
    fs.rmSync(seed.live, { recursive: true, force: true });
    launches++;
    return L.seconds;
  }

  try {
    log(`RUN: ${p.order.length} measured launches, then 2 recorded. Deadline in ${p.deadlineS} s.`);
    const spent = [];
    const measureEnd = tRun + (BUDGET_S - 2 * p.recS) * 1000;
    for (let li = 0; li < p.order.length; li++) {
      // Whole pairs only: a pair is started only if both of its launches fit.
      if (li % 2 === 0 && li > 0) {
        const per = spent.reduce((a, b) => a + b, 0) / spent.length;
        if (Date.now() + 2 * per * 1000 > measureEnd) { log(`budget: stopping measured launches after ${li / 2} pairs (${Math.round(per)} s a launch)`); break; }
      }
      spent.push(await oneLaunch(li, p.order[li]));
    }
    const base = launches;
    await oneLaunch(base, "before", { recorded: true });
    await oneLaunch(base + 1, "after", { recorded: true });
  } catch (err) {
    if (!stopping) return finish(`error: ${err?.stack ?? err}`, 1);
    return stopping;
  }
  clearTimeout(deadlineTimer);
  return finish("done", 0);
}

/* ── Clean ────────────────────────────────────────────────────────────────────────────────── */

function clean() {
  if (!fs.existsSync(MANIFEST)) {
    if (fs.existsSync(STATE)) console.log(`${STATE} has no manifest; it was not made by a prepare that got far enough. Left alone.`);
    else console.log("nothing to clean");
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  for (const dir of manifest.made ?? []) if (dir === STATE && fs.existsSync(dir)) { fs.rmSync(dir, { recursive: true, force: true }); console.log(`removed ${dir}`); }
}

const cmd = process.argv[2];
if (cmd === "plan") {
  const g = fs.existsSync(PILOT) ? grants() : null;
  printPlan(plan(g?.display), g?.display);
  console.log("\nprepare: checks + one hidden launch per build to seed (a minute or two each). run: the above. Nothing was started or written.");
} else if (cmd === "prepare") await prepare();
else if (cmd === "run") await run();
else if (cmd === "clean") clean();
else { console.log("usage: run.sh plan | prepare | run | clean"); process.exit(64); }
