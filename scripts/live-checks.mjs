#!/usr/bin/env node
/**
 * The two halves of the Live check workflow (.github/workflows/live-check.yml).
 *
 *   node scripts/live-checks.mjs plan   turns the inputs into jobs, at most one per OS, for $GITHUB_OUTPUT
 *   node scripts/live-checks.mjs run    runs one job's checks in turn, from the root of a built checkout
 *
 * `run` is the workflow's own copy, and the checkout it runs in can be of any branch, so this file
 * imports nothing from the repo.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, createWriteStream, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Getting a runner from checkout to built app takes 2 to 5 minutes. */
const SETUP_MINUTES = 8;

/** Holds usercustomize.py, which python3 loads as it starts. */
const PYTHON_DIR = fileURLToPath(new URL("live-checks-python", import.meta.url));

/** The checks the workflow offers: the options of its `script` input. */
export function allowedChecks(workflow) {
  const input = /^ {6}script:\n((?: {8}.*\n)+)/m.exec(workflow)?.[1] ?? "";
  return [...input.matchAll(/^ {10}- (\S+)$/gm)].map((m) => m[1]);
}

/** The jobs for a run. `scripts` wins over `script`, which GitHub's form always fills in. */
export function planJobs({ script = "", scripts = "", parts = "", os = "auto", allowed, linux, checkMinutes }) {
  const names = (list) => [...new Set(list.split(/[\s,]+/).filter(Boolean))];
  const checks = names(scripts).length ? names(scripts) : names(script);
  if (!checks.length) throw new Error("Name a check in script, or several in scripts");
  const unknown = checks.filter((c) => !allowed.includes(c));
  if (unknown.length) throw new Error(`Not a check this workflow lists: ${unknown.join(", ")}`);
  if (parts && checks.length > 1) throw new Error("parts goes with a single check; run that one on its own");

  const onLinux = (check) => os === "linux" || (os !== "macos" && linux.includes(check));
  const batch = checks.length > 1;
  return ["Linux", "macOS"].flatMap((name) => {
    const own = checks.filter((c) => onLinux(c) === (name === "Linux"));
    if (!own.length) return [];
    return [{
      os: name,
      checks: own.join(","),
      label: batch ? `${name}, ${own.length} check${own.length === 1 ? "" : "s"}` : own[0],
      artifact: batch ? `live-batch-${name.toLowerCase()}` : `live-${own[0]}`,
      folders: batch,
      minutes: Math.min(SETUP_MINUTES + own.length * checkMinutes, 360),
    }];
  });
}

/** Every process as { pid, ppid, env }, where `env` is text its environment can be found in. */
function processes() {
  if (process.platform === "linux") {
    return readdirSync("/proc").filter((d) => /^\d+$/.test(d)).flatMap((pid) => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
        let env = "";
        try { env = readFileSync(`/proc/${pid}/environ`, "utf8"); } catch { /* another user's */ }
        return [{ pid: Number(pid), ppid, env }];
      } catch {
        return []; // it ended while the list was read
      }
    });
  }
  return execFileSync("ps", ["-axwwE", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\n").flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), env: m[3] }] : [];
    });
}

/** The pids a check started: whatever carries its id in its environment, and their children. A server the
 *  app detached has a process group of its own, so the group is not enough; and macOS hides the
 *  environment of its own programs, such as the shell in a terminal, so the children are followed too. */
export function startedBy(id, list = processes()) {
  const found = new Set(list.filter((p) => p.env.includes(`LIVE_CHECK_ID=${id}`)).map((p) => p.pid));
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const p of list) if (found.has(p.ppid)) found.add(p.pid);
  }
  return [...found];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Kill whatever a check started, by its id or the start of one. */
export async function killStartedBy(id) {
  for (let pass = 0; pass < 20; pass++) {
    const pids = startedBy(id);
    if (!pids.length) return;
    for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    await sleep(100);
  }
  console.log("::warning::Something this check started is still running");
}

/** Run `command` with a temp folder of its own, its output in `<out>/console.txt` as well as here, and
 *  nothing it started left behind. `base` is the environment it starts from, `quiet` keeps its
 *  output to the file, and `signal` stops it early.
 *  Resolves to { result: "passed" | "failed" | "timed out" | "stopped", seconds }. */
export async function runCheck(command, { out, env = {}, base = process.env, limitMs, graceMs = 5000, signal, quiet = false }) {
  const unique = randomUUID();
  // Led by this process's pid, so another run can find what it left if it is killed.
  const id = `${process.pid}-${unique}`;
  const temp = join(tmpdir(), `lc-${unique.slice(0, 6)}`);
  mkdirSync(temp, { recursive: true });
  mkdirSync(out, { recursive: true });
  const log = createWriteStream(join(out, "console.txt"));
  const start = Date.now();
  const child = spawn(command[0], command.slice(1), {
    detached: true, // a process group of its own, for the SIGTERM below
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...base, PYTHONPATH: PYTHON_DIR, PYTHONDONTWRITEBYTECODE: "1", ...env, TMPDIR: temp, LIVE_CHECK_ID: id },
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => { if (!quiet) process.stdout.write(chunk); log.write(chunk); });
  }
  const closed = new Promise((resolve) => child.once("close", resolve));
  const exited = new Promise((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
    child.once("error", (err) => { console.log(String(err)); resolve(1); });
  });
  let timer;
  const cut = new Promise((resolve) => {
    timer = setTimeout(resolve, limitMs, "timed out");
    if (signal?.aborted) resolve("stopped");
    signal?.addEventListener("abort", () => resolve("stopped"), { once: true });
  });
  const code = await Promise.race([exited, cut]);
  clearTimeout(timer);
  if (typeof code === "string") {
    // SIGTERM first: live-app.mjs stops the app and its server on it.
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ }
    await Promise.race([exited, sleep(graceMs)]);
  }
  const seconds = Math.round((Date.now() - start) / 1000);
  await killStartedBy(id);
  await Promise.race([closed, sleep(graceMs)]);
  await new Promise((resolve) => log.end(resolve));
  try { rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); } catch (err) { console.log(`::warning::${err.message}`); }
  return { result: typeof code === "string" ? code : code === 0 ? "passed" : "failed", seconds };
}

const time = (seconds) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

/** Run each check, whatever became of the one before. Resolves to whether all of them passed. */
export async function runChecks(checks, { commandFor, outFor, envFor = () => ({}), limitMs, graceMs, summary }) {
  const write = (line) => { console.log(line); if (summary) appendFileSync(summary, `${line}\n`); };
  const rows = [];
  for (const check of checks) {
    console.log(`::group::${check}`);
    const { result, seconds } = await runCheck(commandFor(check), { out: outFor(check), env: envFor(check), limitMs, graceMs });
    console.log("::endgroup::");
    rows.push({ check, result, time: time(seconds) });
  }
  write("| Check | Result | Time |\n| --- | --- | --- |");
  for (const r of rows) write(`| ${r.check} | ${r.result === "passed" ? r.result : `**${r.result}**`} | ${r.time} |`);
  // One note for all of them: GitHub keeps ten a step.
  const bad = rows.filter((r) => r.result !== "passed");
  if (bad.length) console.log(`::error::${bad.length} of ${rows.length} did not pass: ${bad.map((r) => `${r.check} ${r.result}`).join(", ")}`);
  return bad.length === 0;
}

export const checkCommand = (check) => [
  // Xvfb is the screen the app draws on.
  ...(process.platform === "linux" ? ["xvfb-run", "-a", "-s", "-screen 0 1920x1080x24"] : []),
  process.execPath, `apps/desktop/scripts/${check}`,
];

/** What a check is told of where to put its captures, and which of its parts to run. */
export const checkEnv = (out, parts) => ({
  // Some checks read LIVE_OUT and others LIVE_OUT_DIR, so both name the one folder.
  LIVE_OUT: out, LIVE_OUT_DIR: out, LIVE_SHOT_DIR: join(out, "shots"),
  // An empty LIVE_PARTS would run no parts at all, so a blank input leaves it unset.
  ...(parts ? { LIVE_PARTS: parts } : {}),
});

function plan() {
  const { SCRIPT, SCRIPTS, PARTS, WHERE, LINUX_CHECKS = "", CHECK_MINUTES, GITHUB_OUTPUT } = process.env;
  const workflow = readFileSync(join(fileURLToPath(import.meta.url), "../../.github/workflows/live-check.yml"), "utf8");
  const jobs = planJobs({
    script: SCRIPT, scripts: SCRIPTS, parts: PARTS, os: WHERE || "auto",
    allowed: allowedChecks(workflow), linux: LINUX_CHECKS.split(/\s+/), checkMinutes: Number(CHECK_MINUTES),
  });
  console.log(JSON.stringify(jobs, null, 2));
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `jobs=${JSON.stringify(jobs)}\n`);
}

async function run() {
  const { CHECKS = "", OUT, FOLDERS, PARTS, CHECK_MINUTES, GITHUB_STEP_SUMMARY } = process.env;
  const outFor = (check) => FOLDERS === "true" ? join(OUT, check) : OUT;
  const passed = await runChecks(CHECKS.split(",").filter(Boolean), {
    outFor,
    commandFor: checkCommand,
    envFor: (check) => ({
      ...checkEnv(outFor(check), PARTS),
      // real-screen-live.mjs takes the screen: fine on a runner no one is at.
      ...(check === "real-screen-live.mjs" ? { LIVE_FRONT: "1", REALM_LIVE_SEEN_OK: "CI runner, nobody at the screen" } : {}),
    }),
    limitMs: Number(CHECK_MINUTES) * 60_000,
    summary: GITHUB_STEP_SUMMARY,
  });
  process.exit(passed ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = { plan, run }[process.argv[2]];
  try {
    if (!command) throw new Error("usage: node scripts/live-checks.mjs plan|run");
    await command();
  } catch (err) {
    console.log(`::error::${err.message}`);
    process.exit(1);
  }
}
