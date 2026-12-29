/**
 * The run's second deadline, in a process of its own session. It acts when the run's own deadline
 * has passed by a margin, or when the main script goes away without saying it is done (its pipe to
 * here closes): it lets go of the mouse and puts the pointer back, stops what the run started by the
 * pids in its state file, removes the folders it made, and at the deadline stops the main script too.
 *
 *   watchdog.mjs <state.json> <deadline-epoch-ms>
 */
import { execFileSync } from "node:child_process";
import { readState, removeMade, sleep, startedAt, stillOurs, stopProcess } from "./procs.mjs";

const [stateFile, deadlineArg] = process.argv.slice(2);
const deadline = Number(deadlineArg);
const parent = process.ppid;
const log = (s) => console.log(`${new Date().toISOString()} ${s}`);
log(`watching main ${parent} until ${new Date(deadline).toISOString()}`);

let acting = false;
async function act(why) {
  if (acting) return;
  acting = true;
  let state;
  try { state = readState(stateFile); } catch (e) { log(`no state (${e.message}); nothing to do`); process.exit(0); }
  if (state.done) { log(`main finished (${state.stopReason}); nothing to do`); process.exit(0); }
  log(`ACTING: ${why}`);
  const pilot = state.processes.find((p) => p.name === "pilot");
  if (pilot && stillOurs(pilot)) log(`pilot: ${await stopProcess(pilot, { termWaitMs: 1500 })}`);
  try { log(`mouse: ${execFileSync(state.pilot, ["release", String(state.pointerHome[0]), String(state.pointerHome[1])], { encoding: "utf8" }).trim()}`); } catch (e) { log(`mouse: ${e.message}`); }
  // At the deadline the main script may still be at it: it goes first, so it starts nothing more.
  // The main script is this process's parent, and is only signalled while it still is and still has the
  // pid and start time it wrote in the state file.
  const mainIsOurs = () => process.ppid === parent && parent === state.mainPid && startedAt(parent) === state.mainStarted;
  if (why === "deadline" && mainIsOurs()) {
    try { process.kill(parent, "SIGTERM"); } catch { /* gone */ }
    for (let i = 0; i < 30 && process.ppid === parent; i++) await sleep(200);
    if (mainIsOurs()) { try { process.kill(parent, "SIGKILL"); } catch { /* gone */ } log("main killed"); }
    else log("main stopped");
    try { state = readState(stateFile); } catch { /* keep the last */ }
    if (state.done) { log("main cleaned up after itself"); process.exit(0); }
  }
  for (const p of state.processes) if (p.name !== "pilot") log(`${p.name} ${p.pid}: ${await stopProcess(p)}`);
  removeMade(state.made, log);
  log("done");
  process.exit(0);
}

process.stdin.on("data", () => {});
process.stdin.on("end", () => void act("main script gone"));
process.stdin.on("error", () => void act("main script gone"));
setTimeout(() => void act("deadline"), Math.max(0, deadline - Date.now()));
for (const sig of ["SIGINT", "SIGHUP"]) process.on(sig, () => {});
