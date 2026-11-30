import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { HiddenAppLaunchSchema, type HiddenAppInfo, type HiddenAppLaunch } from "@realm/contracts";
import { RpcError } from "../store/rows";
import type { HiddenApp, HiddenApps } from "./hidden-apps";

/** The Electron an app's own `node_modules` holds, nearest first as Node looks for a package: what
 *  `require("electron")` hands its scripts, read the way that package's `index.js` reads it. Walked
 *  by hand rather than with `createRequire`, which the server bundle's banner already declares. */
export function electronOf(root: string): string | null {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    const pkg = join(dir, "node_modules", "electron");
    if (existsSync(join(pkg, "path.txt"))) {
      const real = realpathSync(pkg);
      const binary = join(real, "dist", readFileSync(join(real, "path.txt"), "utf8").trim());
      return existsSync(binary) ? binary : null;
    }
    if (dirname(dir) === dir) return null;
  }
}

/**
 * The same Electron marked an agent app (`LSUIElement`), so the Dock never shows it, not even for the
 * moment between launch and the quiet module's `app.dock.hide()` that the stock binary spends as a
 * regular app. An APFS clone, re-signed ad hoc as the stock one is, made once per Electron build:
 * `quietElectronBinary` in the live checks' launcher, for an app Realm itself starts.
 */
export function quietClone(binary: string, cacheDir: string): string {
  if (process.platform !== "darwin") return binary;
  const bundle = resolve(binary, "../../..");
  const version = execFileSync("plutil", ["-extract", "CFBundleVersion", "raw", join(bundle, "Contents/Info.plist")], { encoding: "utf8" }).trim();
  const quiet = join(cacheDir, version, basename(bundle));
  const out = join(quiet, relative(bundle, binary));
  if (existsSync(out)) return out;
  const staging = `${dirname(quiet)}.tmp-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const copy = join(staging, basename(bundle));
  execFileSync("cp", ["-cR", bundle, copy]);
  execFileSync("plutil", ["-replace", "LSUIElement", "-bool", "true", join(copy, "Contents/Info.plist")]);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", copy], { stdio: "ignore" });
  mkdirSync(dirname(quiet), { recursive: true });
  try { renameSync(copy, quiet); } catch { /* another launch made it first */ }
  rmSync(staging, { recursive: true, force: true });
  return out;
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => res(port));
    });
  });
}

/** How long an app has to open its DevTools port, which an Electron app does as it starts. */
const START_MS = 20_000;

/**
 * Realm's launcher for quiet apps: an Electron app run with no window anyone can see, no Dock icon
 * and no focus taken, and a DevTools port only Realm knows, recorded in `HiddenApps` so a viewer can
 * show it. The record goes when the process does, however it ends.
 *
 * Quiet is Realm's own quiet mode (`main/quiet-windows.ts`), preloaded ahead of the app's main as the
 * live checks preload it, so it holds for any Electron app and not only for a Realm build. Each app
 * gets a user-data folder of its own, so it never shares a single-instance lock with a copy someone is
 * using, and `REALM_AGENT_SHELL` puts a Realm build on a home of its own as well.
 */
export class HiddenAppLauncher {
  /** Each app started and not yet ended, with the folder it was given. */
  private readonly children = new Map<ChildProcess, string>();

  constructor(private readonly opts: {
    apps: HiddenApps;
    /** The built quiet-windows module (`out/main/quiet-windows.js`), which main hands the server. */
    quietMain: string | null;
    /** Where the Dock-less Electron clones are kept. */
    cacheDir: string;
    /** Stands in for `quietClone` and the spawn, for a test. */
    binaryFor?: (electron: string) => string;
    spawn?: typeof spawn;
    startMs?: number;
  }) {}

  async launch(input: HiddenAppLaunch): Promise<HiddenAppInfo> {
    const { path, title } = HiddenAppLaunchSchema.parse(input);
    if (!this.opts.quietMain || !existsSync(this.opts.quietMain)) {
      throw new RpcError("UNAVAILABLE", "This Realm cannot run an app quietly: its quiet-windows module is missing.");
    }
    let root: string;
    try { root = statSync(path).isDirectory() ? path : dirname(path); } catch {
      throw new RpcError("NOT_FOUND", `There is nothing at ${path}.`);
    }
    const electron = electronOf(root);
    if (!electron) throw new RpcError("NOT_FOUND", `${root} has no Electron installed in its node_modules.`);
    const binary = (this.opts.binaryFor ?? ((e) => quietClone(e, this.opts.cacheDir)))(electron);
    const dir = mkdtempSync(join(tmpdir(), "realm-hidden-app-"));
    const preload = join(dir, "quiet.cjs");
    writeFileSync(preload, `require(${JSON.stringify(this.opts.quietMain)}).installQuietWindows();\n`);
    const port = await freePort();
    const child = (this.opts.spawn ?? spawn)(binary, [
      "-r", preload, path, `--remote-debugging-port=${port}`, `--user-data-dir=${join(dir, "user-data")}`,
    ], {
      cwd: root,
      env: { ...process.env, REALM_QUIET_WINDOWS: "1", REALM_AGENT_SHELL: "1" },
      stdio: "ignore",
    });
    this.children.set(child, dir);
    let ended = false;
    let app: HiddenApp | null = null;
    const end = () => {
      if (ended) return;
      ended = true;
      this.children.delete(child);
      if (app) this.opts.apps.forget(app.id);
      rmSync(dir, { recursive: true, force: true });
    };
    child.once("exit", end);
    child.once("error", end);
    // Recorded once its DevTools answers, so every app a pane is offered is one it can open.
    if (!(await this.answering(port, () => ended))) {
      if (!ended) child.kill("SIGTERM");
      throw new RpcError("UNAVAILABLE", ended ? "The app quit before it started." : "The app started, but its DevTools never answered.");
    }
    app = this.opts.apps.record({ cdpPort: port, pid: child.pid ?? null, title: title ?? basename(root) });
    return { id: app.id, title: app.title, pid: app.pid };
  }

  private async answering(port: number, ended: () => boolean): Promise<boolean> {
    const until = Date.now() + (this.opts.startMs ?? START_MS);
    while (Date.now() < until && !ended()) {
      const ok = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) }).then((r) => r.ok, () => false);
      if (ok) return !ended();
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }

  /** Ends every app this launcher started, as Realm's server goes. The folders go now: the server
   *  may be gone before an app's exit would have removed its own. */
  closeAll(): void {
    for (const [child, dir] of this.children) {
      child.kill("SIGTERM");
      rmSync(dir, { recursive: true, force: true });
    }
    this.children.clear();
  }
}
