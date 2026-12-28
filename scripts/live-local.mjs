#!/usr/bin/env node
/**
 * Runs hidden live checks (apps/desktop/scripts/*-live.mjs) on this machine, one at a time across every
 * worktree of the repo, on a build it makes only when the source changed.
 *
 *   pnpm live icon-row                     one check: icon-row-live.mjs
 *   pnpm live icon-row web-loading         two, from one build
 *   pnpm live library-flip --parts mid     for a check that reads LIVE_PARTS
 *   pnpm live icon-row --verbose           with all the check prints, not just what failed
 *   pnpm live icon-row --max-wait 30       minutes to wait for a turn (10 unless given)
 *
 * It runs on the worktree it is called from, uncommitted changes included. Exits 0 when every check
 * passed, 1 when one did not, and 75 when this machine had no room for it, with the command that runs it
 * on GitHub instead.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, statfsSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { checkCommand, checkEnv, killStartedBy, runCheck } from "./live-checks.mjs";

const NO_ROOM = 75;
const CHECK_MINUTES = 12;
/** A build and a check write about 1 GB between them, and swap grows into what is left. */
const MIN_FREE_GB = 3;
/** A ticket nobody has touched for this long belongs to a run that is gone. */
const TICKET_MS = 30_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd, args, env = process.env) => execFileSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return null; } };

/** `icon-row`, `icon-row-live.mjs` or a path to it, as the file's name. */
export function checkFile(root, name) {
  const file = `${basename(name).replace(/(-live)?(\.mjs)?$/, "")}-live.mjs`;
  if (!existsSync(join(root, "apps/desktop/scripts", file))) throw new Error(`There is no apps/desktop/scripts/${file} here`);
  return file;
}

/* ── The queue ────────────────────────────────────────────────────────────────────────────── */

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; } };

function ancestors() {
  const parents = new Map(execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number)));
  const found = [];
  for (let pid = process.ppid; pid > 1 && !found.includes(pid); pid = parents.get(pid)) found.push(pid);
  return found;
}

function holder(lock) {
  const note = read(join(lock, "owner")) ?? "";
  return { who: /^owner: (.*)$/m.exec(note)?.[1] ?? (note.split("\n")[0] || "another run"), pid: Number(/^pid: (\d+)$/m.exec(note)?.[1]) || null };
}

/**
 * Waits for this machine's turn, first come, first served. Resolves to the function that ends the turn, or
 * to null once `maxWaitMs` has gone by.
 *
 * `queue` is a folder of tickets, which decide who is next. `lock` is a folder that whoever has the turn
 * makes, and other heavy work (a full suite) may take the same one without a ticket.
 */
export async function takeTurn({ queue, lock, who, maxWaitMs, signal, pollMs = 1000, say = console.log, above = ancestors() }) {
  // Started by whoever has the turn, so waiting for them to finish would never end.
  if (existsSync(lock) && above.includes(holder(lock).pid)) return () => {};

  mkdirSync(queue, { recursive: true });
  const start = Date.now();
  const ticket = `${start}-${process.pid}`;
  const file = join(queue, ticket);
  let told = "";
  try {
    while (!signal?.aborted) {
      // Written again when it is gone: after a sleep, another run can take it for a dead one's.
      if (existsSync(file)) utimesSync(file, new Date(), new Date());
      else writeFileSync(file, who);
      const line = readdirSync(queue).sort().filter((t) => {
        const touched = statSync(join(queue, t), { throwIfNoEntry: false })?.mtimeMs ?? 0;
        if (Date.now() - touched < TICKET_MS) return true;
        rmSync(join(queue, t), { force: true });
        return false;
      });
      const ahead = line.indexOf(ticket);
      if (ahead === 0) {
        try {
          mkdirSync(lock);
          writeFileSync(join(lock, "owner"), `owner: ${who}\npid: ${process.pid}\nwhen: ${new Date()}\n`);
          return () => { if (holder(lock).pid === process.pid) rmSync(lock, { recursive: true, force: true }); };
        } catch (err) {
          if (err.code !== "EEXIST") throw err;
        }
        // Killed before it could end its turn. Only the first in line gets here, so no two runs clear it.
        const { who: gone, pid } = holder(lock);
        if (pid && !alive(pid)) {
          say(`${gone} is gone without ending its turn; taking over`);
          await killStartedBy(`${pid}-`);
          rmSync(lock, { recursive: true, force: true });
          continue;
        }
      }
      if (Date.now() - start >= maxWaitMs) return null;
      const news = `Waiting for ${holder(lock).who}${ahead > 0 ? `, and ${ahead} ahead in line` : ""}`;
      if (news !== told) say(told = news);
      await sleep(pollMs);
    }
    return null;
  } finally {
    rmSync(file, { force: true });
  }
}

/* ── The build ────────────────────────────────────────────────────────────────────────────── */

const SOURCE = ["apps/desktop", "apps/server", "packages", "patches", ":(glob)*.json", ":(glob)*.yaml"];
/** Source that no build reads, so editing a check does not cost one. */
const UNBUILT = /(-live\.[cm]js|\.test\.tsx?|\.md)$|^apps\/desktop\/scripts\/fixtures\//;
const BUILT = ["apps/desktop/out/main/index.js", "apps/desktop/out/renderer/index.html", "apps/server/dist/main.js"];

/** A hash of what the build reads, as it is on disk: committed, changed and new files alike. */
export function sourceKey(root) {
  const index = join(tmpdir(), `realm-live-index-${process.pid}`);
  try {
    // A copy of the index, so nothing here stages the person's work. It keeps its time, which git reads to
    // tell that a file may have changed in the second the index was written.
    const original = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    const { atime, mtime } = statSync(original);
    copyFileSync(original, index);
    utimesSync(index, atime, mtime);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    git(root, ["add", "-A", "--", ...SOURCE], env);
    const files = git(root, ["ls-files", "-s", "--", ...SOURCE], env).split("\n").filter((l) => !UNBUILT.test(l.split("\t")[1]));
    return createHash("sha256").update(files.join("\n")).digest("hex");
  } finally {
    rmSync(index, { force: true });
  }
}

/** The key with when each built file was written, so a build made by hand since is not taken for this one. */
const buildMark = (root, key) => JSON.stringify([key, ...BUILT.map((f) => statSync(join(root, f), { throwIfNoEntry: false })?.mtimeMs ?? null)]);

/** Builds unless the last build here was of the same source. Resolves to whether it built. */
export async function ensureBuild(root, stamp, build) {
  const key = sourceKey(root);
  if (BUILT.every((f) => existsSync(join(root, f))) && read(stamp) === buildMark(root, key)) return false;
  await build();
  if (sourceKey(root) === key) writeFileSync(stamp, buildMark(root, key));
  else console.log("The source changed while it was building, so the next run builds again");
  return true;
}

/** Runs a command with its output in `log`, and shows the end of it only when it fails. */
async function step(command, { cwd, log, signal }) {
  const child = spawn(command[0], command.slice(1), { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { out += chunk; });
  const stop = () => { try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ } };
  signal.addEventListener("abort", stop, { once: true });
  const code = await new Promise((resolve, reject) => { child.once("close", resolve); child.once("error", reject); });
  signal.removeEventListener("abort", stop);
  writeFileSync(log, out);
  if (code !== 0 && !signal.aborted) throw new Error(`${command.join(" ")} failed\n${out.trim().split("\n").slice(-40).join("\n")}`);
}

/* ── The run ──────────────────────────────────────────────────────────────────────────────── */

/** Why a build and a check should not start here now, or null. */
export function noRoom({ freeBytes, pressure }) {
  const free = freeBytes / 1e9;
  if (free < MIN_FREE_GB) return `Only ${free.toFixed(1)} GB of disk is free`;
  if (pressure >= 4) return "This Mac is critically short of memory";
  return null;
}

function room(root) {
  const { bavail, bsize } = statfsSync(root);
  const pressure = process.platform === "darwin" ? Number(execFileSync("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { encoding: "utf8" })) : 1;
  return noRoom({ freeBytes: bavail * bsize, pressure });
}

const KEPT = /^(USER|LOGNAME|SHELL|LANG|LC_\w+|TERM|TZ|DISPLAY|XAUTHORITY|LIVE_\w+|REALM_AGENT_SHELL|REALM_LIVE_SEEN_OK)$/;
/** What checks use that the system does not come with. */
const TOOLS = ["npm", "npx", "ffmpeg", "ffprobe"];

/** What a check starts from: `home`, an empty folder, and the system's own programs, as on a runner. With the
 *  person's, the app finds the agents they have installed and starts them on their accounts and their data. */
export function cleanEnv(env, home) {
  const bin = join(home, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  for (const tool of TOOLS) {
    const from = (env.PATH ?? "").split(delimiter).map((dir) => join(dir, tool)).find((file) => existsSync(file));
    if (from) symlinkSync(from, join(bin, tool));
  }
  const kept = Object.entries(env).filter(([name]) => KEPT.test(name));
  return { ...Object.fromEntries(kept), HOME: home, PATH: [bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter) };
}

export function gitHubCommand({ branch, checks, parts }) {
  const which = checks.length > 1 ? `-f scripts=${checks.join(",")}` : `-f script=${checks[0]}`;
  return `gh workflow run live-check.yml --ref ${branch} -f ref=${branch} ${which}${parts ? ` -f parts=${parts}` : ""}`;
}

/** The lines that say what failed, or the end of the output when none do. */
export function failedLines(output) {
  const lines = output.split("\n").filter((l) => l.trim()).map((l) => l.slice(0, 400));
  const failed = lines.filter((l) => /^\s*(FAIL|FATAL|not ok|✗|\S*Error:)/.test(l));
  return failed.length ? failed.slice(0, 30) : lines.slice(-15);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { parts: { type: "string" }, verbose: { type: "boolean", default: false }, "max-wait": { type: "string", default: "10" } },
  });
  const { parts, verbose } = values;
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  const checks = [...new Set(positionals.map((name) => checkFile(root, name)))];
  if (!checks.length) throw new Error("Name a check: pnpm live icon-row");
  if (parts && checks.length > 1) throw new Error("--parts goes with a single check; run that one on its own");
  const maxWait = Number(values["max-wait"]);
  if (!(maxWait >= 0)) throw new Error("--max-wait takes minutes");

  const stopping = new AbortController();
  const { signal } = stopping;
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => stopping.abort());

  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const insteadOnGitHub = (why) => {
    console.log(`${why}. Push the branch and run it on GitHub:\n  ${gitHubCommand({ branch, checks, parts })}`);
    return NO_ROOM;
  };

  const endTurn = await takeTurn({
    queue: join(common, "realm-live-queue"),
    // `git config realm.heavyLock <folder>` shares the turn with whatever else takes that folder.
    lock: git(root, ["config", "--path", "--default", join(common, "realm-live.lock"), "--get", "realm.heavyLock"]),
    who: `${branch}: pnpm live ${checks.join(" ")}`, maxWaitMs: maxWait * 60_000, signal,
  });
  if (signal.aborted) return 130;
  if (!endTurn) return insteadOnGitHub(`No turn came in ${maxWait} min`);
  try {
    const short = room(root);
    if (short) return insteadOnGitHub(short);

    const start = Date.now();
    // Under node_modules, which every branch ignores and no package ships.
    const home = join(root, "node_modules/.cache/realm-live");
    const install = join(tmpdir(), `realm-live-install-${process.pid}.txt`);
    await step(["pnpm", "install", "--frozen-lockfile", "--prefer-offline"], { cwd: root, log: install, signal });
    rmSync(install, { force: true });
    mkdirSync(home, { recursive: true });
    const built = !signal.aborted && await ensureBuild(root, join(home, "build.json"), () => step(["nice", "pnpm", "build"], { cwd: root, log: join(home, "build.txt"), signal }));
    if (signal.aborted) return 130;
    console.log(built ? `Built in ${Math.round((Date.now() - start) / 1000)} s` : "Nothing the build reads has changed; using the last build");

    process.chdir(root);
    let passed = true;
    for (const check of checks) {
      const out = join(home, check);
      rmSync(out, { recursive: true, force: true });
      const scratch = mkdtempSync(join(tmpdir(), "live-home-"));
      const { result, seconds } = await runCheck(checkCommand(check), {
        out, env: checkEnv(out, parts), base: cleanEnv(process.env, scratch), limitMs: CHECK_MINUTES * 60_000, signal, quiet: !verbose,
      });
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
      if (signal.aborted) return 130;
      console.log(`${check} ${result} in ${seconds} s  ${out}`);
      if (result === "passed") continue;
      passed = false;
      if (!verbose) console.log(failedLines(readFileSync(join(out, "console.txt"), "utf8")).map((l) => `  ${l}`).join("\n"));
    }
    return passed ? 0 : 1;
  } finally {
    endTurn();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(await main());
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
