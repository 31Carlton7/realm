/**
 * Starting and stopping what the Mac test runs, by the pid and process group it kept from spawn and
 * nothing else: no process list, no port lookup, no name match.
 *
 * Every process the test starts is written to the run's state file with its pid, whether it leads its
 * own group, and its start time as `ps -o lstart= -p <pid>` gave it right after spawn. Before a signal
 * goes to a pid, its start time is read again: a pid that has since been reused by somebody else's
 * process has another one, and is left alone.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** When `pid` started, or null when there is no such process. Reads one pid, never a list. */
export function startedAt(pid) {
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; }
}

/** Whether the process the entry names is still the one we started. */
export const stillOurs = (entry) => entry?.pid > 0 && startedAt(entry.pid) === entry.started;

/** Whether any process is left in the group `pgid` leads. */
export function groupAlive(pgid) {
  try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

function signal(target, sig) {
  try { process.kill(target, sig); return true; } catch { return false; }
}

/**
 * spawn(), recorded. `group: true` starts it as the leader of a process group of its own (detached), so
 * everything it starts, unless that sets up a session of its own, can be stopped with it.
 */
export function startProcess(state, name, cmd, args, { group = false, ...options } = {}) {
  const child = spawn(cmd, args, { ...options, detached: group });
  if (!child.pid) throw new Error(`${name} did not start`);
  const entry = { name, pid: child.pid, group, started: startedAt(child.pid), at: Date.now(), ended: false };
  state.processes.push(entry);
  state.save();
  child.on("exit", () => { entry.ended = true; state.save(); });
  return { child, entry };
}

async function gone(entry, ms) {
  const until = Date.now() + ms;
  for (;;) {
    const alive = entry.group ? groupAlive(entry.pid) : startedAt(entry.pid) === entry.started;
    if (!alive) return true;
    if (Date.now() > until) return false;
    await sleep(100);
  }
}

/**
 * Stop one recorded process: `ask` first (whatever the caller has to ask it with), then SIGTERM to the
 * process itself, then SIGKILL to its group (or to it alone when it leads none). Each step waits for it
 * to leave. Says what it took.
 */
export async function stopProcess(entry, { ask = null, askWaitMs = 6000, termWaitMs = 3000 } = {}) {
  const now = startedAt(entry.pid);
  // The pid is somebody else's now: nothing of ours can be left in a group by that number either, since
  // a pid is not handed out again while a group of that id has members.
  if (now !== null && now !== entry.started) { entry.ended = true; return "already gone"; }
  // Leader gone: only its group, if anything is left in it.
  if (now === null && !(entry.group && groupAlive(entry.pid))) { entry.ended = true; return "already gone"; }
  if (ask && now !== null) {
    try { await ask(); } catch { /* it may be past answering */ }
    if (await gone(entry, askWaitMs)) { entry.ended = true; return "quit when asked"; }
  }
  if (stillOurs(entry)) signal(entry.pid, "SIGTERM");
  if (await gone(entry, termWaitMs)) { entry.ended = true; return "quit on SIGTERM"; }
  // A group is ours while its leader is ours, or gone with members left (its number is not handed out
  // again until they are). A leader with another start time means the number is somebody else's.
  const leader = startedAt(entry.pid);
  if (entry.group && (leader === null || leader === entry.started)) signal(-entry.pid, "SIGKILL");
  else if (stillOurs(entry)) signal(entry.pid, "SIGKILL");
  const ok = await gone(entry, 2000);
  entry.ended = ok;
  return ok ? "killed (group)" : "STILL RUNNING";
}

/** A free port on loopback from `from` up, skipping `avoid` and anything somebody listens on. Never frees one. */
export async function freePort(from, avoid = new Set()) {
  for (let port = from; port < from + 400; port++) {
    if (avoid.has(port)) continue;
    const ok = await new Promise((resolve) => {
      const s = net.createServer();
      s.once("error", () => resolve(false));
      s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
    });
    if (ok) { avoid.add(port); return port; }
  }
  throw new Error(`no free port from ${from}`);
}

/** The run's state: what it started and what it made, written on every change so the watchdog can read it. */
export function openState(file, initial) {
  const state = { ...initial, processes: [], made: [], save() { fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...state, save: undefined }, null, 2)); fs.renameSync(`${file}.tmp`, file); } };
  state.save();
  return state;
}

export function readState(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Make a folder and record it, so only folders this run made are ever removed. Refuses one that exists. */
export function makeDir(state, dir) {
  fs.mkdirSync(dir, { recursive: false });
  state.made.push(dir);
  state.save();
  return dir;
}

/** Remove the folders this run recorded making, newest first, each by its exact path. */
export function removeMade(made, log = () => {}) {
  for (const dir of [...made].reverse()) {
    if (!fs.existsSync(dir)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    log(`removed ${dir}`);
  }
}
