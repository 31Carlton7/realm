import { spawn, type ChildProcess } from "node:child_process";
import { app } from "electron";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { APP_TOKEN_STDIN_ENV } from "@realm/contracts";
import { phoneScreenEnv } from "./phone-screen";
import { quietAppEnv } from "./quiet-app-env";
import { videoMetadataEnv } from "./video-metadata";
import { storageEnv, symbolDrawEnv } from "./storage-env";

export type ServerInfo = { port: number; home: string };
export type ServerLine = { type: "ready"; port: number; home: string } | { type: "error"; message: string };

const READY_TIMEOUT_MS = 15_000;

/** Parse one stdout line from realm-server. Returns null for anything that isn't a ready/error announcement. */
export function parseServerLine(line: string): ServerLine | null {
  let msg: unknown;
  try { msg = JSON.parse(line); } catch { return null; }
  if (typeof msg !== "object" || msg === null) return null;
  const m = msg as Record<string, unknown>;
  if (m.type === "ready" && typeof m.port === "number" && typeof m.home === "string") return { type: "ready", port: m.port, home: m.home };
  if (m.type === "error") return { type: "error", message: typeof m.message === "string" ? m.message : "unknown error" };
  return null;
}

/** Accumulates stdout chunks and yields the first ready/error line seen; unrelated lines are skipped. */
export class ReadyLineParser {
  private buf = "";
  feed(chunk: string): ServerLine | null {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      const parsed = parseServerLine(line);
      if (parsed) return parsed;
    }
    return null;
  }
}

/**
 * The environment the server starts from. A packaged app drops REALM_FAKE_CLOUD and
 * REALM_FAKE_CLOUD_TROUBLE, which only live checks set: a stood-in provider says a real machine is
 * already gone, so Remove would forget a machine that keeps billing. It drops REALM_FAKE_FIGMA too,
 * so a Figma token is only ever sent to Figma.
 */
export function inheritedEnv(d: { packaged: boolean; env: NodeJS.ProcessEnv }): NodeJS.ProcessEnv {
  if (!d.packaged) return d.env;
  const { REALM_FAKE_CLOUD: _providers, REALM_FAKE_CLOUD_TROUBLE: _trouble, REALM_FAKE_FIGMA: _figma, ...env } = d.env;
  return env;
}

/**
 * Where `realm-server`'s bundle lives. Dev: `apps/server/dist/main.js`, built by `pnpm dev` /
 * `pnpm build` (appPath is `apps/desktop`). Packaged: `Resources/server/dist/main.js`, staged by
 * `apps/desktop/scripts/stage-pack.mjs` into electron-builder's `extraResources` — real files on
 * disk, never inside the asar, because the bundle's externals (`node-pty`'s native prebuilds,
 * the agent SDKs) resolve from a sibling `node_modules` and cannot load from an archive.
 * Pure so both branches are unit-testable; `startServer` feeds it the live Electron values.
 */
export function resolveServerEntry(d: { override: string | undefined; packaged: boolean; appPath: string; resourcesPath: string }): string {
  if (d.override) return d.override;
  return d.packaged
    ? join(d.resourcesPath, "server", "dist", "main.js")
    : join(d.appPath, "..", "server", "dist", "main.js");
}

/** The bundle this app would run, checked to exist. Shared by both spawn shapes below, and by the
 *  launcher, which needs to stat it to know whether an adopted daemon is running the same code. */
export function serverEntry(): string {
  const entry = resolveServerEntry({
    override: process.env.REALM_SERVER_ENTRY,
    packaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  });
  if (!existsSync(entry)) throw new Error(`realm-server bundle not found at ${entry} — run \`pnpm build\` (dev) or re-package (dist)`);
  return entry;
}

/** Write the app's token as the first line of the server's stdin, and close it. A pipe is the one
 *  channel to the child that another process running as this user cannot read: `ps -axww` shows a
 *  command line, and `ps -E` an environment. */
function handOver(child: ChildProcess, appToken: string): void {
  child.stdin?.on("error", () => { /* a server that died at once says so on its own */ });
  child.stdin?.end(`${appToken}\n`);
}

/**
 * Start realm-server as a DETACHED daemon: its own session and process group, output on a log file,
 * and unreferenced so this process can exit without waiting for it.
 *
 * `detached: true` is load-bearing twice over. A child in our process group receives the ⌃C a
 * developer types in the terminal that started `pnpm dev`, and it receives SIGHUP when that terminal
 * goes away — either one would kill the very thing this feature exists to keep alive. `setsid` puts
 * it out of reach of both.
 *
 * There is no ready promise, because there is no pipe to read one from: stdout is the log file. The
 * caller learns the daemon is up the same way a launcher that did not spawn it does — by watching for
 * the state file and probing the port. One readiness path instead of two.
 */
export function spawnDaemon(d: { home: string; logFd: number; appToken: string }): ChildProcess {
  const entry = serverEntry();
  const env = { ...inheritedEnv({ packaged: app.isPackaged, env: process.env }), ...phoneScreenEnv(), ...quietAppEnv(), ...storageEnv(), ...symbolDrawEnv(), ...videoMetadataEnv(), REALM_HOME: d.home, [APP_TOKEN_STDIN_ENV]: "1" };
  const stdio: ["pipe", number, number] = ["pipe", d.logFd, d.logFd];
  const nodeBin = process.env.REALM_NODE;
  const child = nodeBin
    ? spawn(nodeBin, [entry], { env, stdio, detached: true, windowsHide: true })
    : spawn(process.execPath, [entry], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, stdio, detached: true, windowsHide: true });
  handOver(child, d.appToken);
  // Without this, Electron's event loop is held open by a child it no longer wants to own, and quit
  // waits on a process that is meant to outlive it.
  child.unref();
  return child;
}

export function startServer(opts: { home?: string; appToken: string }): { child: ChildProcess; ready: Promise<ServerInfo> } {
  const entry = serverEntry();
  // Electron's own binary IS a Node runtime under ELECTRON_RUN_AS_NODE — the packaged app depends on
  // no system node at all (a Finder launch has launchd's minimal PATH: no node, no Homebrew).
  // apps/server/src/main.ts drops the variable from its own env first thing, so terminals, probes and
  // agent CLIs spawned downstream never inherit it. REALM_NODE stays as an escape hatch: point it at
  // a specific node binary and the old spawn shape is used unchanged.
  const nodeBin = process.env.REALM_NODE;
  const env = { ...inheritedEnv({ packaged: app.isPackaged, env: process.env }), ...phoneScreenEnv(), ...quietAppEnv(), ...storageEnv(), ...symbolDrawEnv(), ...videoMetadataEnv(), ...(opts.home ? { REALM_HOME: opts.home } : {}), [APP_TOKEN_STDIN_ENV]: "1" };
  const child = nodeBin
    ? spawn(nodeBin, [entry], { env, stdio: ["pipe", "pipe", "inherit"], windowsHide: true })
    : spawn(process.execPath, [entry], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  handOver(child, opts.appToken);
  const ready = new Promise<ServerInfo>((resolve, reject) => {
    const parser = new ReadyLineParser();
    const stdout = child.stdout!;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdout.off("data", onData);
      child.off("error", onError);
      child.off("exit", onExit);
      fn();
    };
    const onData = (d: Buffer | string) => {
      const line = parser.feed(d.toString());
      if (!line) return;
      if (line.type === "ready") finish(() => resolve({ port: line.port, home: line.home }));
      else finish(() => reject(new Error(`realm-server failed to start: ${line.message}`)));
    };
    const onError = (e: Error) => finish(() => reject(e));
    const onExit = (code: number | null) => finish(() => reject(new Error(`realm-server exited early with code ${code} (entry: server bundle; see stderr above)`)));
    const timer = setTimeout(() => finish(() => reject(new Error(`realm-server did not report ready within ${READY_TIMEOUT_MS / 1000}s`))), READY_TIMEOUT_MS);
    stdout.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
  });
  return { child, ready };
}
