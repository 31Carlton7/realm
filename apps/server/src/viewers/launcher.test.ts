import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { HiddenApps } from "./hidden-apps";
import { HiddenAppLauncher, electronOf } from "./launcher";

const servers: Server[] = [];
const launchers: HiddenAppLauncher[] = [];
afterEach(async () => {
  for (const l of launchers.splice(0)) l.closeAll();
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** What an Electron app does as it starts: answers DevTools on the port it was handed. */
function answerDevtools(args: string[]): void {
  const port = Number(/--remote-debugging-port=(\d+)/.exec(args.join(" "))![1]);
  const server = createServer((req, res) => { res.writeHead(req.url === "/json/version" ? 200 : 404).end("{}"); });
  servers.push(server);
  server.listen(port, "127.0.0.1");
}

/** An app folder with an Electron in its node_modules, as `npm i electron` leaves one. */
function appFolder(withElectron = true): string {
  const root = tempDir("launcher-test-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "widgets", main: "main.js" }));
  writeFileSync(join(root, "main.js"), "");
  if (withElectron) {
    const pkg = join(root, "node_modules/electron");
    mkdirSync(join(pkg, "dist/Electron.app/Contents/MacOS"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "electron", main: "index.js" }));
    writeFileSync(join(pkg, "path.txt"), "Electron.app/Contents/MacOS/Electron");
    writeFileSync(join(pkg, "dist/Electron.app/Contents/MacOS/Electron"), "");
  }
  return root;
}

type Spawned = { binary: string; args: string[]; env: NodeJS.ProcessEnv; child: EventEmitter & { pid: number; killed: string[]; kill(s: string): void } };

function launcherWith(opts: { quietMain?: string | null; answers?: boolean; startMs?: number } = {}) {
  const apps = new HiddenApps();
  const spawned: Spawned[] = [];
  const quietMain = opts.quietMain === undefined ? join(appFolder(false), "quiet-windows.js") : opts.quietMain;
  if (quietMain && opts.quietMain === undefined) writeFileSync(quietMain, "");
  const launcher = new HiddenAppLauncher({
    apps, quietMain, cacheDir: join(tmpdir(), "unused"), startMs: opts.startMs,
    binaryFor: (e) => `${e} (quiet)`,
    spawn: ((binary: string, args: string[], o: { env: NodeJS.ProcessEnv }) => {
      const child = Object.assign(new EventEmitter(), { pid: 4000 + spawned.length, killed: [] as string[], kill(s: string) { this.killed.push(s); } });
      spawned.push({ binary, args, env: o.env, child });
      if (opts.answers !== false) answerDevtools(args);
      return child;
    }) as never,
  });
  launchers.push(launcher);
  return { apps, launcher, spawned, quietMain };
}

describe("electronOf", () => {
  it("reads the binary an app's own Electron package points at", () => {
    const root = appFolder();
    expect(electronOf(root)).toBe(join(realpathSync(root), "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    expect(electronOf(appFolder(false))).toBeNull();
  });
});

describe("HiddenAppLauncher", () => {
  it("runs the app on its own Electron, quiet, with a DevTools port it records and RPC never sees", async () => {
    const { apps, launcher, spawned, quietMain } = launcherWith();
    const root = appFolder();
    const app = await launcher.launch({ path: root });
    expect(app).toEqual({ id: expect.any(String), title: expect.stringMatching(/^launcher-test-/), pid: 4000 });
    const [{ binary, args, env }] = spawned as [Spawned];
    expect(binary).toBe(`${electronOf(root)} (quiet)`);
    const record = apps.get(app.id)!;
    expect(args).toContain(`--remote-debugging-port=${record.cdpPort}`);
    expect(record.cdpPort).toBeGreaterThan(0);
    // Quiet mode goes in ahead of the app's own main.
    expect(args.slice(0, 3)).toEqual(["-r", expect.stringMatching(/quiet\.cjs$/), root]);
    expect(readFileSync(args[1]!, "utf8")).toBe(`require(${JSON.stringify(quietMain)}).installQuietWindows();\n`);
    expect(args.find((a) => a.startsWith("--user-data-dir="))).toBeTruthy();
    expect(env).toMatchObject({ REALM_QUIET_WINDOWS: "1", REALM_AGENT_SHELL: "1" });
    expect(apps.list()).toEqual([app]);
    expect(JSON.stringify(apps.list())).not.toContain(String(record.cdpPort));
  });

  it("forgets the app, and its folder, when the process ends", async () => {
    const { apps, launcher, spawned } = launcherWith();
    const app = await launcher.launch({ path: appFolder(), title: "Widgets" });
    expect(app.title).toBe("Widgets");
    const dir = spawned[0]!.args[1]!.replace(/\/quiet\.cjs$/, "");
    expect(existsSync(dir)).toBe(true);
    spawned[0]!.child.emit("exit", 0, null);
    expect(apps.get(app.id)).toBeUndefined();
    expect(apps.list()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
  });

  it("forgets an app whose process fails", async () => {
    const { apps, launcher, spawned } = launcherWith();
    const app = await launcher.launch({ path: appFolder() });
    spawned[0]!.child.emit("error", new Error("EACCES"));
    expect(apps.get(app.id)).toBeUndefined();
  });

  it("records an app only once its DevTools answers, and never one that quit first", async () => {
    const { apps, launcher, spawned } = launcherWith({ answers: false });
    const launching = launcher.launch({ path: appFolder() });
    await new Promise((r) => setTimeout(r, 250));
    expect(apps.list()).toEqual([]);
    spawned[0]!.child.emit("exit", 1, null);
    await expect(launching).rejects.toThrow(/quit before it started/);
    expect(apps.list()).toEqual([]);
  });

  it("gives up on an app whose DevTools never answers, and ends it", async () => {
    const { apps, launcher, spawned } = launcherWith({ answers: false, startMs: 300 });
    await expect(launcher.launch({ path: appFolder() })).rejects.toThrow(/never answered/);
    expect(spawned[0]!.child.killed).toEqual(["SIGTERM"]);
    expect(apps.list()).toEqual([]);
  });

  it("takes a main script as well as a folder, and runs it from its folder's Electron", async () => {
    const { launcher, spawned } = launcherWith();
    const root = appFolder();
    await launcher.launch({ path: join(root, "main.js") });
    expect(spawned[0]!.binary).toBe(`${electronOf(root)} (quiet)`);
    expect(spawned[0]!.args[2]).toBe(join(root, "main.js"));
  });

  it("refuses a folder with no Electron, a path with nothing at it, and a Realm with no quiet module", async () => {
    const { launcher, spawned } = launcherWith();
    await expect(launcher.launch({ path: appFolder(false) })).rejects.toThrow(/no Electron installed/);
    await expect(launcher.launch({ path: "/nowhere/at/all" })).rejects.toThrow(/nothing at/);
    await expect(launcherWith({ quietMain: null }).launcher.launch({ path: appFolder() })).rejects.toThrow(/cannot run an app quietly/);
    expect(spawned).toEqual([]);
  });

  it("ends what it started when Realm's server goes, and takes its folders with it", async () => {
    const { launcher, spawned } = launcherWith();
    await launcher.launch({ path: appFolder() });
    await launcher.launch({ path: appFolder() });
    launcher.closeAll();
    expect(spawned.map((s) => s.child.killed)).toEqual([["SIGTERM"], ["SIGTERM"]]);
    expect(spawned.map((s) => existsSync(s.args[1]!))).toEqual([false, false]);
  });
});
