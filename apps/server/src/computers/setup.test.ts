import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAEMON_PROTOCOL, type ComputerSetup, type SetupStep, type SetupStepId } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CtlError } from "../ctl/errors";
import type { Shell, ShellResult } from "./driver";
import { COMPUTER_FETCH_SECONDS, DOWNLOAD_PAUSED, installFileName, macAppFileName, type ServerInstall } from "./install-file";
import { ComputerLog } from "./log";
import { busyThrough, MAC_PROBE, serveInSandbox, SetupRunner, STEP_TIMEOUT_MS, switchVersion, unpack, unzipApp, type SetupDeps, type SetupStore } from "./setup";
import type { TunnelManager } from "./tunnels";

const VERSION = "3.2.0";
/** Shaped as `realm token create` makes them: `rlm_` and 43 base64url characters. */
const TOKEN = `rlm_${"Qx7_k2-Zp9".repeat(4)}abc`;
const tarball = Buffer.from("tarball bytes");
const claudeTgz = Buffer.from("claude package bytes");
const files: ServerInstall = {
  sha256: { [installFileName(VERSION, "x64")]: createHash("sha256").update(tarball).digest("hex") },
  claude: { "linux-x64": { package: "@anthropic-ai/claude-agent-sdk-linux-x64", version: "0.2.1", integrity: `sha512-${createHash("sha512").update(claudeTgz).digest("base64")}` } },
};

const PROBE_OUT = [
  "Linux x86_64", "---", 'PRETTY_NAME="Debian GNU/Linux 12"\nID=debian', "---", "1000", "---",
  "/dev/sda1 100000000 2000000 90000000 3% /home", "---", "ldd (Debian GLIBC 2.36-9) 2.36", "---", "/usr/bin/systemctl", "",
].join("\n");

type Reply = Partial<ShellResult> | Promise<ShellResult>;
type Rule = [RegExp, (cmd: string, signal?: AbortSignal) => Reply];

/** A computer that answers each command by the first rule it matches, and records what it ran. */
function fakeShell(rules: Rule[]) {
  const ran: string[] = [];
  const put: Array<[string, string]> = [];
  const defaults: Rule[] = [
    [/^uname -sm/, () => ({ stdout: PROBE_OUT })],
    [/^printf %s "\$HOME"/, () => ({ stdout: "/home/realm" })],
    [/^test -x/, () => ({ code: 1 })],
    [/sha(256|512)sum -c/, () => ({ code: 0 })],
    [/service install/, () => ({ stdout: JSON.stringify({ file: "/home/realm/.config/systemd/user/realm.service", linger: "on" }) })],
    [/token create/, () => ({ stdout: `${JSON.stringify({ id: "t1", name: "mac-h1", token: TOKEN, createdAt: 1 })}\n` })],
    [/claude --version/, () => ({ stdout: "2.1.0 (Claude Code)\n" })],
  ];
  const shell: Shell = {
    async run(cmd, o) {
      ran.push(cmd);
      const rule = [...rules, ...defaults].find(([re]) => re.test(cmd));
      const reply = await (rule ? rule[1](cmd, o?.signal) : {});
      return { code: 0, stdout: "", stderr: "", ...reply };
    },
    async put(local, remote) { put.push([local, remote]); },
    async close() {},
  };
  return { shell, ran, put };
}

function memoryStore(): SetupStore & { rows: Map<string, SetupStep>; state: ComputerSetup["state"]; f: { os?: string; arch?: string; remotePort?: number } } {
  const s = {
    rows: new Map<string, SetupStep>(),
    state: "not-set-up" as ComputerSetup["state"],
    f: {} as { os?: string; arch?: string; remotePort?: number },
    setup: (hostId: string): ComputerSetup => ({ hostId, state: s.state, steps: [...s.rows.values()].map((r) => ({ ...r })) }),
    begin(_hostId: string, steps: SetupStepId[], fresh: boolean) {
      if (fresh) s.rows.clear();
      for (const step of steps) s.rows.set(step, { step, state: "waiting", startedAt: null, endedAt: null, error: null, fix: null });
      s.state = "setting-up";
    },
    step(_hostId: string, step: SetupStepId, row: Omit<SetupStep, "step">) { s.rows.set(step, { step, ...row }); },
    setState(_hostId: string, state: ComputerSetup["state"]) { s.state = state; },
    facts: () => ({ os: s.f.os ?? null, arch: s.f.arch ?? null, remotePort: s.f.remotePort ?? null }),
    setFacts(_hostId: string, facts: { os?: string; arch?: string; remotePort?: number }) { Object.assign(s.f, facts); },
  };
  return s;
}

/** A runner on a fake computer whose own downloads fail, with a Mac whose downloads give `macFiles`. */
function setup(rules: Rule[] = [], o: { macFiles?: Record<string, Buffer>; deps?: Partial<SetupDeps> } = {}) {
  const fake = fakeShell(rules);
  const store = memoryStore();
  const events: ComputerSetup[] = [];
  const computerLog = new ComputerLog(tempDir("realm-computer-log-"));
  const saved: string[] = [];
  const fetched: string[] = [];
  const macFiles = o.macFiles ?? { tar: tarball, tgz: claudeTgz };
  const deps: SetupDeps = {
    store,
    shell: async () => fake.shell,
    publicKey: async () => "ssh-ed25519 AAAAC3Nza realm-h1\n",
    install: {
      version: VERSION, files, base: "https://downloads.invalid/realm/", registry: "https://registry.invalid", cacheDir: tempDir("realm-setup-cache-"),
      fetch: (async (url: string) => {
        fetched.push(url);
        const body = url.endsWith(".tgz") ? macFiles.tgz : macFiles.tar;
        return body ? new Response(new Uint8Array(body)) : new Response("refused", { status: 403 });
      }) as unknown as typeof fetch,
    },
    saveToken: async (_id, token) => { saved.push(token); },
    check: async () => ({ version: VERSION, protocol: DAEMON_PROTOCOL }),
    emit: (e) => events.push(structuredClone(e)),
    log: (id, text) => computerLog.write(id, text),
    ...o.deps,
  };
  // The computer cannot download: every file comes from the Mac.
  fake.ran.length = 0;
  const runner = new SetupRunner(deps);
  const logFile = () => readFileSync(computerLog.file("h1"), "utf8");
  return { runner, store, deps, events, logFile, saved, fetched, ...fake };
}

const stateOf = (store: ReturnType<typeof memoryStore>) => Object.fromEntries([...store.rows.values()].map((r) => [r.step, r.state]));
const ran = (cmds: string[], re: RegExp) => cmds.filter((c) => re.test(c));
const computerFetch: Rule = [/curl -fsSL/, () => ({ code: 127, stderr: "neither curl nor wget is installed" })];

describe("SetupRunner", () => {
  it("runs a computer the person has from Connect to Check, in order, and ends ready", async () => {
    const { runner, store, events, ran: cmds, put } = setup([computerFetch]);
    runner.start("h1", "attach");
    await runner.settled("h1");

    expect(store.state).toBe("ready");
    expect([...store.rows.keys()]).toEqual(["connect", "add-key", "install", "claude", "packages", "start", "token", "check"]);
    expect(Object.values(stateOf(store)).every((s) => s === "done")).toBe(true);
    // Each step is seen running before it is done, one after the other.
    const order = events.flatMap((e) => e.steps.filter((s) => s.state === "running").map((s) => s.step));
    expect([...new Set(order)]).toEqual(["connect", "add-key", "install", "claude", "packages", "start", "token", "check"]);
    expect(store.f).toEqual({ os: "linux", arch: "x64", remotePort: 8787 });
    expect(put.map(([, remote]) => remote)).toEqual(expect.arrayContaining([
      `/home/realm/.realm/download/${installFileName(VERSION, "x64")}`, "/home/realm/.realm/download/claude-0.2.1-linux-x64.tgz",
    ]));
    expect(ran(cmds, /authorized_keys/)[0]).toContain("'ssh-ed25519 AAAAC3Nza realm-h1'");
    expect(ran(cmds, /ln -sfn "\$PWD\/"3\.2\.0 current/)).toHaveLength(1);
    expect(cmds.filter((c) => c.includes("ln -sfn /home/realm/.realm/claude/0.2.1/claude /home/realm/.realm/bin/claude"))).toHaveLength(1);
  });

  it("runs a computer it makes from Create and Wait, and never adds a key there", async () => {
    const made: string[] = [];
    const { runner, store } = setup([computerFetch], { deps: { machine: { create: async () => { made.push("create"); }, wait: async () => { made.push("wait"); } } } });
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect([...store.rows.keys()]).toEqual(["create", "wait", "connect", "install", "claude", "packages", "start", "token", "check"]);
    expect(made).toEqual(["create", "wait"]);
    expect(store.state).toBe("ready");
  });

  it("starts realm serve with ~/.realm/bin first on PATH, where claude is linked, so the server finds it", async () => {
    const { runner, ran: cmds } = setup([computerFetch]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(ran(cmds, /service install/)).toEqual([
      'PATH="$HOME/.realm/bin:$PATH" "$HOME/.realm/app/current/bin/realm" service install --listen 127.0.0.1:8787 --json',
    ]);
  });

  it("stores the token read from `token create --json`, and it reaches no event, log line, step or command", async () => {
    const { runner, store, events, logFile, saved, ran: cmds } = setup([computerFetch]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(saved).toEqual([TOKEN]);
    expect(ran(cmds, /token create/)).toEqual(['"$HOME/.realm/app/current/bin/realm" token revoke mac-h1 >/dev/null 2>&1; "$HOME/.realm/app/current/bin/realm" token create mac-h1 --json']);
    expect(logFile()).toContain("token create mac-h1 --json\n    exit 0\n    {\"id\":\"t1\",\"name\":\"mac-h1\",\"token\":\"[redacted]\"");
    const everything = JSON.stringify({ events, log: logFile(), rows: [...store.rows.values()], cmds });
    expect(everything).not.toContain(TOKEN);
  });

  it("does not put the output of a token create that went wrong into the error", async () => {
    const { runner, store, saved, logFile } = setup([computerFetch, [/token create/, () => ({ code: 1, stdout: `${TOKEN} half-written`, stderr: "database is locked" })]]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("token")).toMatchObject({ state: "failed", error: "Realm on that computer did not answer: database is locked" });
    expect(JSON.stringify([...store.rows.values()])).not.toContain(TOKEN);
    expect(logFile()).toContain("exit 1\n    [redacted] half-written\n    database is locked");
    expect(logFile()).not.toContain(TOKEN.slice(4, 20));
    expect(saved).toEqual([]);
    expect(store.state).toBe("failed");
  });

  it("fails a step that runs past its time, stops it, and leaves the steps after it waiting", async () => {
    let stoppedBy: AbortSignal | undefined;
    const hang: Rule = [/apt-get/, (_cmd, signal) => { stoppedBy = signal; return new Promise<ShellResult>(() => {}); }];
    const { runner, store, ran: cmds } = setup([computerFetch, hang], { deps: { timeouts: { packages: 30 } } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("packages")).toMatchObject({ state: "failed", error: expect.stringMatching(/^Took longer than/), fix: "Try again." });
    expect(stoppedBy?.aborted).toBe(true);
    expect(stateOf(store)).toMatchObject({ install: "done", start: "waiting", token: "waiting", check: "waiting" });
    expect(ran(cmds, /service install/)).toEqual([]);
    expect(store.state).toBe("failed");
  });

  it("stops a run still going when Realm closes, and has written its last row by the time close resolves", async () => {
    let release!: () => void;
    const hang: Rule = [/apt-get/, () => new Promise<ShellResult>((res) => { release = () => res({ code: 0, stdout: "", stderr: "" }); })];
    const { runner, store } = setup([computerFetch, hang]);
    runner.start("h1", "attach");
    await vi.waitFor(() => expect(store.rows.get("packages")?.state).toBe("running"));
    await runner.close();
    // Nothing is written after close resolves: the app closes its database next.
    const after = JSON.stringify([...store.rows.values()]) + store.state;
    expect(store.rows.get("packages")).toMatchObject({ state: "failed", error: "Realm closed before this step finished" });
    expect(store.state).toBe("failed");
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(JSON.stringify([...store.rows.values()]) + store.state).toBe(after);
  });

  it("gives every step its own time limit from the spec", () => {
    expect(STEP_TIMEOUT_MS).toMatchObject({ create: 180_000, wait: 180_000, connect: 30_000, "add-key": 15_000, install: 360_000, packages: 240_000, start: 60_000, token: 15_000, check: 30_000 });
  });

  it("tries again from the step it is given, keeping the steps before it done and not running them", async () => {
    let lingers = false;
    const { runner, store, ran: cmds, events } = setup([computerFetch, [/service install/, () => ({ stdout: JSON.stringify({ linger: lingers ? "on" : "off" }) })]]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("start")).toMatchObject({ state: "failed", fix: 'Run `sudo loginctl enable-linger "$USER"` there, then Try again.' });
    expect(store.state).toBe("failed");

    lingers = true;
    cmds.length = 0;
    events.length = 0;
    const answered = runner.start("h1", "attach", "start");
    expect(answered.steps.filter((s) => ["start", "token"].includes(s.step)).map((s) => s.state)).toEqual(["running", "waiting"]);
    await runner.settled("h1");
    expect(store.state).toBe("ready");
    expect(stateOf(store)).toMatchObject({ connect: "done", install: "done", start: "done", token: "done", check: "done" });
    expect(ran(cmds, /^uname/)).toEqual([]);
    expect(ran(cmds, /authorized_keys|tar -xzf/)).toEqual([]);
    expect(events.flatMap((e) => e.steps.filter((s) => s.state === "running").map((s) => s.step)).filter((s, i, a) => a.indexOf(s) === i)).toEqual(["start", "token", "check"]);
  });

  it("leaves a setup that is running alone when asked to start it again", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { runner, ran: cmds } = setup([computerFetch, [/^uname/, async () => { await gate; return { code: 0, stdout: PROBE_OUT, stderr: "" }; }]]);
    runner.start("h1", "attach");
    runner.start("h1", "attach");
    release();
    await runner.settled("h1");
    expect(ran(cmds, /^uname/)).toHaveLength(1);
  });

  it("refuses a step the computer's kind does not have", () => {
    const { runner } = setup();
    expect(() => runner.start("h1", "attach", "create")).toThrow(/has no create step/);
  });

  it("shows only the steps of the run it starts from the first step, not those an earlier run left", async () => {
    const { runner, store } = setup([computerFetch], { deps: { busy: async () => false } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    runner.start("h1", "update");
    await runner.settled("h1");
    expect([...store.rows.keys()]).toEqual(["install", "claude", "idle", "start", "check", "rollback"]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect([...store.rows.keys()]).toEqual(["connect", "add-key", "install", "claude", "packages", "start", "token", "check"]);
  });

  it("tries a setup again only as a setup, and an update only as an update", async () => {
    const { runner, store } = setup([computerFetch], { deps: { busy: async () => false } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(() => runner.start("h1", "update", "start")).toThrow(/No update has run on this computer/);
    runner.start("h1", "update");
    await runner.settled("h1");
    expect(() => runner.start("h1", "attach", "start")).toThrow(/try it again with computers\.update/);
    store.rows.get("idle")!.state = "failed";
    runner.start("h1", "update", "idle");
    await runner.settled("h1");
    expect(stateOf(store)).toMatchObject({ install: "done", idle: "done", start: "done", check: "done" });
    expect(store.state).toBe("ready");
  });

  it("fails clearly and installs nothing when the tarball's SHA-256 is not the one this build expects", async () => {
    const { runner, store, ran: cmds, put } = setup([[/curl -fsSL/, () => ({ code: 1, stderr: "checksum mismatch" })]], { macFiles: { tar: Buffer.from("a tampered tarball"), tgz: claudeTgz } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("install")).toMatchObject({ state: "failed", error: "Realm's download is paused. Try again later." });
    expect(put.filter(([, remote]) => remote.includes("realm-server"))).toEqual([]);
    expect(ran(cmds, /tar -xzf '\/home\/realm\/.realm\/download\/realm-server/)).toEqual([]);
    expect(ran(cmds, /\.realm\/app\/current/)).toEqual([]);
    expect(store.state).toBe("failed");
  });

  it("stops the claude download Install started when Install fails, so it never outlives the run", async () => {
    let stoppedBy: AbortSignal | undefined;
    const claudeHangs: Rule = [/curl -fsSL.*claude/s, (_cmd, signal) => { stoppedBy = signal; return new Promise<ShellResult>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("stopped")))); }];
    const { runner, store } = setup([claudeHangs, [/curl -fsSL/, () => ({ code: 1 })]], { macFiles: { tar: Buffer.from("a tampered tarball"), tgz: claudeTgz } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("install")?.state).toBe("failed");
    expect(stoppedBy?.aborted).toBe(true);
  });

  it("stops the Mac's download of the tarball when Install runs past its time", async () => {
    let stoppedBy: AbortSignal | undefined;
    const stalls = ((url: string, init?: RequestInit) => {
      if (url.includes("realm-server")) stoppedBy = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    }) as unknown as typeof fetch;
    const { runner, store, deps } = setup([computerFetch], { deps: { timeouts: { install: 50 } } });
    deps.install.fetch = stalls;
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("install")).toMatchObject({ state: "failed", error: expect.stringMatching(/^Took longer than/) });
    expect(stoppedBy?.aborted).toBe(true);
  });

  it("gives the computer's own fetch under half of Install's and Claude's time, so the Mac's copy has the rest", () => {
    expect(COMPUTER_FETCH_SECONDS * 1000 * 2).toBeLessThanOrEqual(Math.min(STEP_TIMEOUT_MS.install, STEP_TIMEOUT_MS.claude));
  });

  it("fails Claude clearly and links no claude when its SHA-512 is not the pinned one, and still finishes setup", async () => {
    const { runner, store, ran: cmds, put } = setup([computerFetch], { macFiles: { tar: tarball, tgz: Buffer.from("a tampered claude") } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("claude")).toMatchObject({ state: "failed", error: "Realm's download is paused. Try again later." });
    expect(put.filter(([, remote]) => remote.includes("claude"))).toEqual([]);
    expect(ran(cmds, /ln -sfn .*\.realm\/bin\/claude/)).toEqual([]);
    expect(stateOf(store)).toMatchObject({ packages: "done", start: "done", token: "done", check: "done" });
    expect(store.state).toBe("ready");
  });

  it("checks claude's SHA-512 on the computer, as sha512sum prints it", async () => {
    const { runner, ran: cmds } = setup();
    runner.start("h1", "attach");
    await runner.settled("h1");
    const hex = createHash("sha512").update(claudeTgz).digest("hex");
    expect(ran(cmds, /sha512sum -c/)[0]).toContain(`echo "${hex}  $part" | sha512sum -c --status`);
    expect(ran(cmds, /curl -fsSL/).find((c) => c.includes("claude"))).toContain("https://registry.invalid/@anthropic-ai/claude-agent-sdk-linux-x64/-/claude-agent-sdk-linux-x64-0.2.1.tgz");
  });

  it("joins a download base that ends in a slash with one slash", async () => {
    const { runner, ran: cmds } = setup();
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(ran(cmds, /curl -fsSL/).find((c) => c.includes("realm-server"))).toContain(`https://downloads.invalid/realm/server-v${VERSION}/realm-server-${VERSION}-linux-x64.tar.gz`);
  });

  it.each([
    ["an Alpine computer", PROBE_OUT.replace("ID=debian", "ID=alpine"), /musl/],
    ["one with no systemd", PROBE_OUT.replace("/usr/bin/systemctl", ""), /no systemd/],
    ["a 32-bit one", PROBE_OUT.replace("x86_64", "i686"), /not i686/],
    ["one with under 5 GB free", PROBE_OUT.replace("90000000", "4000000"), /Only 3\.8 GB is free/],
  ])("refuses %s at Connect, with the reason", async (_what, probe, error) => {
    const { runner, store } = setup([[/^uname/, () => ({ stdout: probe })]]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("connect")?.error).toMatch(error);
    expect(stateOf(store)["add-key"]).toBe("waiting");
  });

  it("stops at Connect when the computer's host key changed", async () => {
    const { runner, store } = setup([[/^uname/, () => Promise.reject(new CtlError("HOST_IDENTITY_CHANGED", "This computer's identity changed"))]]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("connect")).toMatchObject({ state: "failed", error: "This computer's identity changed, so Realm will not log in to it" });
  });

  it("gives Realm there its stop-when-idle minutes at Check, once it answers as this Mac's version", async () => {
    const told: string[] = [];
    const { runner, store, logFile } = setup([computerFetch], { deps: { idleStop: async (id) => { told.push(id); return 30; } } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.state).toBe("ready");
    expect(told).toEqual(["h1"]);
    expect(logFile()).toContain("check: stops itself after 30 min with no turn and no client");
  });

  it("fails Check when Realm there cannot be told its idle stop, and says never when it has none", async () => {
    const off = setup([computerFetch], { deps: { idleStop: async () => null } });
    off.runner.start("h1", "attach");
    await off.runner.settled("h1");
    expect(off.logFile()).toContain("check: never stops itself when idle");
    const down = setup([computerFetch], { deps: { idleStop: async () => { throw new Error("Realm there did not answer"); } } });
    down.runner.start("h1", "attach");
    await down.runner.settled("h1");
    expect(down.store.rows.get("check")).toMatchObject({ state: "failed", error: "Realm there did not answer" });
  });

  it("fails Check when Realm there is not this Mac's version", async () => {
    const told: string[] = [];
    const { runner, store } = setup([computerFetch], { deps: { check: async () => ({ version: "3.1.9", protocol: DAEMON_PROTOCOL }), idleStop: async (id) => { told.push(id); return 30; } } });
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(store.rows.get("check")).toMatchObject({ state: "failed", error: "Realm there is 3.1.9, and this Mac's is 3.2.0" });
    expect(told).toEqual([]);
  });

  it("emits the whole setup on every change, ending with its final state", async () => {
    const { runner, events } = setup([computerFetch]);
    runner.start("h1", "attach");
    await runner.settled("h1");
    expect(events[0]).toMatchObject({ hostId: "h1", state: "setting-up" });
    expect(events.at(-1)).toMatchObject({ hostId: "h1", state: "ready" });
    expect(events.length).toBeGreaterThanOrEqual(1 + 8 * 2);
  });
});

/** A Blaxel sandbox through its exec API: no systemd, Realm's process logging switch set, a private
 *  address, and files read without a process. `token create` writes where it is sent, not to stdout. */
function sandbox(rules: Rule[] = [], o: { deps?: Partial<SetupDeps>; env?: string; address?: string } = {}) {
  const files = new Map<string, string>();
  const spawned: Array<[string, string]> = [];
  const t = setup([
    computerFetch,
    ...rules,
    [/^uname -sm/, () => ({ stdout: PROBE_OUT.replace("/usr/bin/systemctl", "") })],
    [/SANDBOX_DISABLE_PROCESS_LOGGING/, () => ({ stdout: o.env ?? "true" })],
    [/hostname -I/, () => ({ stdout: o.address ?? "10.0.0.5" })],
    [/token create mac-h1 --json > /, (cmd) => {
      files.set(/> '?([^' ]+)'?$/.exec(cmd)![1]!, `${JSON.stringify({ id: "t1", name: "mac-h1", token: TOKEN, createdAt: 1 })}\n`);
      return { stdout: "" };
    }],
    [/^rm -f /, (cmd) => { files.delete(/'?([^' ]+)'?$/.exec(cmd)![1]!); return {}; }],
  ], { deps: { sandbox: () => true, machine: { create: async () => {}, wait: async () => {} }, ...o.deps } });
  t.shell.spawn = async (name, cmd) => { spawned.push([name, cmd]); };
  t.shell.running = async () => true;
  const stdins: Array<[string, string]> = [];
  const run = t.shell.run.bind(t.shell);
  t.shell.run = async (cmd, ro) => { if (ro?.stdin !== undefined) stdins.push([cmd, ro.stdin]); return run(cmd, ro); };
  t.shell.read = async (path) => {
    const text = files.get(path);
    if (text === undefined) throw new Error(`no ${path}`);
    return text;
  };
  return { ...t, files, spawned, stdins };
}

/** What the shared probe prints on a Mac: no os-release, ldd or systemctl. */
const macUname = (uname = "Darwin arm64") => [uname, "---", "", "---", "501", "---", "/dev/disk3s5 482000000 300000000 90000000 77% /System/Volumes/Data", "---", "zsh: command not found: ldd", "---", ""].join("\n");
/** A recorded MAC_PROBE, with made-up names: an Apple silicon Mac that never sleeps and logs devuser in. */
const macOut = (o: Partial<Record<"version" | "df" | "atScreen" | "fileVault" | "autoLogin" | "pmset" | "xcode", string>> = {}) => {
  const m = {
    version: "15.2", df: "/dev/disk3s5 482000000 300000000 90000000 77% /System/Volumes/Data", atScreen: "devuser", fileVault: "FileVault is Off.", autoLogin: "devuser",
    pmset: "System-wide power settings:\n SleepDisabled\t\t0\nCurrently in use:\n standby              1\n disksleep            10\n sleep                0\n displaysleep         10",
    xcode: "/Library/Developer/CommandLineTools", ...o,
  };
  return `${[m.version, m.df, m.atScreen, m.fileVault, m.autoLogin, m.pmset, m.xcode].join("\n---\n")}\n`;
};
const onMac = (out: string | Partial<ShellResult> = macOut(), uname?: string): Rule[] => [
  [/^uname -sm/, () => ({ stdout: macUname(uname) })],
  [/^sw_vers/, () => (typeof out === "string" ? { stdout: out } : out)],
];
describe("Connect on another Mac", () => {
  beforeEach(() => { vi.stubEnv("REALM_MAC_HOSTS", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  const connect = async (rules: Rule[]) => {
    const run = setup(rules);
    run.runner.start("h1", "attach");
    await run.runner.settled("h1");
    return { ...run, row: run.store.rows.get("connect") };
  };

  it("reads an Apple silicon Mac on macOS 14 or newer and passes Connect as macos, with nothing to warn of", async () => {
    const { row, store, ran: cmds } = await connect(onMac());
    expect(row).toMatchObject({ state: "done", error: null, fix: null });
    expect(store.f).toMatchObject({ os: "macos", arch: "arm64" });
    expect(cmds).toContain(MAC_PROBE);
  });

  it("asks only read-only commands, none with sudo", () => {
    expect(MAC_PROBE).not.toMatch(/sudo|defaults write|pmset -[abcu]|systemsetup|launchctl/);
  });

  it("refuses another Mac at Connect with REALM_MAC_HOSTS off, as before, and reads nothing more", async () => {
    vi.stubEnv("REALM_MAC_HOSTS", undefined);
    const { row, store, ran: cmds } = await connect(onMac());
    expect(row).toMatchObject({ state: "failed", error: "This Realm cannot set up another Mac yet" });
    expect(cmds).not.toContain(MAC_PROBE);
    expect(store.f.os).toBeUndefined();
  });

  it.each([
    ["an Intel Mac", macOut(), "Darwin x86_64", "Realm needs a Mac with Apple silicon, and this Mac has an Intel processor"],
    ["a Mac on macOS 13", macOut({ version: "13.6.1" }), undefined, "Realm needs macOS 14 or newer, and this Mac runs macOS 13.6.1"],
  ])("refuses %s, saying what is needed and what it found", async (_what, out, uname, error) => {
    const { row, store } = await connect(onMac(out, uname));
    expect(row).toMatchObject({ state: "failed", error });
    expect(stateOf(store)["add-key"]).toBe("waiting");
  });

  it("refuses a Mac with under 5 GB free, as it does Linux", async () => {
    const { row } = await connect(onMac(macOut({ df: "/dev/disk3s5 482000000 478000000 4000000 99% /System/Volumes/Data" })));
    expect(row).toMatchObject({ state: "failed", error: expect.stringMatching(/Only 3\.8 GB is free/) });
  });

  it.each([
    ["FileVault on", { fileVault: "FileVault is On." }, "FileVault is on, so after a restart this Mac cannot be reached until someone unlocks it at its screen."],
    ["a Mac that sleeps", { pmset: " SleepDisabled\t\t0\n sleep                10\n displaysleep         10" }, "This Mac sleeps after 10 idle minutes, and Realm cannot reach it while it sleeps. Set it never to sleep in System Settings, Energy."],
    ["no auto-login", { autoLogin: "Error: Could not find key 'autoLoginUser' in domain 'com.apple.loginwindow'." }, "Nobody logs in to this Mac automatically, so after a restart Realm does not run there until someone logs in at its screen."],
    ["nobody at the screen", { atScreen: "root" }, "Nobody is logged in at this Mac's screen, and Realm runs there only while someone is."],
  ])("passes Connect with %s, warning of it on the step", async (_what, o, warning) => {
    const { row, store, logFile } = await connect(onMac(macOut(o)));
    expect(row).toMatchObject({ state: "done", error: null, fix: warning });
    expect(store.f.os).toBe("macos");
    expect(logFile()).toContain(warning);
  });

  it("does not warn of sleep when it is switched off for the whole Mac", async () => {
    const { row } = await connect(onMac(macOut({ pmset: " SleepDisabled\t\t1\n sleep                10" })));
    expect(row).toMatchObject({ state: "done", fix: null });
  });

  it("reads a command that is missing or refused as not known: no failure, and no good answer either", async () => {
    const { row, store } = await connect(onMac(macOut({ fileVault: "", pmset: "zsh: command not found: pmset" })));
    expect(row).toMatchObject({ state: "done", error: null, fix: "Realm could not read whether FileVault is on, when it sleeps there." });
    expect(store.f.os).toBe("macos");
  });

  it("passes Connect saying nothing is known when the whole read fails", async () => {
    const { row, store } = await connect(onMac({ code: 255, stdout: "", stderr: "refused" }));
    expect(row).toMatchObject({ state: "done", error: null });
    expect(row?.fix).toBe("Realm could not read its macOS version, its free space, who is logged in at its screen, whether FileVault is on, whether anyone logs in automatically, when it sleeps there.");
    expect(store.f.os).toBe("macos");
  });

  it("reads a Linux computer as before with the switch on, asking none of the Mac's commands", async () => {
    const { row, store, ran: cmds } = await connect([computerFetch]);
    expect(row).toMatchObject({ state: "done", fix: null });
    expect(store.f).toMatchObject({ os: "linux", arch: "x64" });
    expect(cmds).not.toContain(MAC_PROBE);
  });
});

describe("setting Realm up on another Mac", () => {
  beforeEach(() => { vi.stubEnv("REALM_MAC_HOSTS", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  const macRealm = '"$HOME/.realm/app/current/Realm.app/Contents/Resources/bin/realm"';
  /** This Mac's Realm.app, zipped: what `install.macApp` answers. */
  const appZip = Buffer.from("this Mac's Realm.app, zipped");
  const zipped = () => {
    const file = join(tempDir("realm-mac-app-"), macAppFileName(VERSION));
    writeFileSync(file, appZip);
    return file;
  };
  /** A Mac at Connect onward, answering what setup asks there as a Mac would: no systemctl, no journalctl. */
  const onAnotherMac = (rules: Rule[] = []): Rule[] => [
    ...rules,
    ...onMac(),
    [/^printf %s "\$HOME"/, () => ({ stdout: "/Users/devuser" })],
    [/nc -z -G 2 127\.0\.0\.1/, () => ({ stdout: "8788" })],
    [/claude-agent-sdk-darwin-arm64/, () => ({ stdout: "2.1.0 (Claude Code)\n" })],
    [/service install/, () => ({ stdout: JSON.stringify({ file: "/Users/devuser/Library/LaunchAgents/co.charmtechnologies.realm.server.1a2b3c4d.plist", linger: null }) })],
  ];
  const setUp = async (rules: Rule[] = [], deps: Partial<SetupDeps> = {}) => {
    const run = setup(onAnotherMac(rules), { deps: { ...deps, install: { ...setup().deps.install, macApp: async () => zipped(), ...deps.install } } });
    run.runner.start("h1", "attach");
    await run.runner.settled("h1");
    return run;
  };

  it("reaches Check with no systemctl, journalctl, linger or pinned claude, on a home and a free port of its own", async () => {
    const { store, ran: cmds, put } = await setUp();
    expect(store.state).toBe("ready");
    expect(Object.values(stateOf(store)).every((s) => s === "done")).toBe(true);
    expect(store.f).toEqual({ os: "macos", arch: "arm64", remotePort: 8788 });
    // Connect's shared probe only asks whether systemctl is there.
    expect(ran(cmds.filter((c) => !c.startsWith("uname")), /systemctl|journalctl|loginctl|apt-get|curl|linux/)).toEqual([]);
    expect(ran(cmds, /service install/)).toEqual([`PATH="$HOME/.realm/bin:$PATH" REALM_HOME="$HOME/.realm/home" ${macRealm} service install --listen 127.0.0.1:8788 --json`]);
    expect(ran(cmds, /token create/)).toEqual([`REALM_HOME="$HOME/.realm/home" ${macRealm} token revoke mac-h1 >/dev/null 2>&1; REALM_HOME="$HOME/.realm/home" ${macRealm} token create mac-h1 --json`]);
    expect(put.map(([, remote]) => remote)).toEqual([`/Users/devuser/.realm/download/${macAppFileName(VERSION)}`]);
    expect(store.rows.get("claude")).toMatchObject({ state: "done" });
  });

  it("never names ~/Realm or realm serve's own port there, where a Realm the person runs may be", async () => {
    const { ran: cmds } = await setUp();
    expect(cmds.filter((c) => /bin\/realm" (service|token|status)/.test(c) && !c.includes('REALM_HOME="$HOME/.realm/home"'))).toEqual([]);
    expect(cmds.join("\n")).not.toMatch(/\$HOME\/Realm|127\.0\.0\.1:8787/);
  });

  it("checks the copy of this Mac's Realm.app there against its SHA-256, and unpacks nothing that does not match", async () => {
    const sha256 = createHash("sha256").update(appZip).digest("hex");
    const { store, ran: cmds } = await setUp([[/shasum -a 256 -c/, () => ({ code: 1, stderr: "FAILED" })]]);
    expect(ran(cmds, /shasum -a 256 -c/)).toEqual([`echo '${sha256}  /Users/devuser/.realm/download/${macAppFileName(VERSION)}' | shasum -a 256 -c --status`]);
    expect(store.rows.get("install")).toMatchObject({ state: "failed", error: "The copy of this Mac's Realm.app changed on its way there: FAILED" });
    expect(ran(cmds, /ditto -x/)).toEqual([]);
  });

  it("removes the zip of this Mac's Realm.app once it is sent, and when sending it fails", async () => {
    const zips: string[] = [];
    const macApp = async () => { zips.push(zipped()); return zips.at(-1)!; };
    const install = { ...setup().deps.install, macApp };
    expect((await setUp([], { install })).store.state).toBe("ready");
    const cut = setup(onAnotherMac(), { deps: { install } });
    const open = cut.deps.shell;
    cut.deps.shell = async (id) => ({ ...(await open(id)), put: async () => { throw new Error("the connection dropped"); } });
    cut.runner.start("h1", "attach");
    await cut.runner.settled("h1");
    expect(cut.store.rows.get("install")).toMatchObject({ state: "failed" });
    expect(zips).toHaveLength(2);
    expect(zips.filter((z) => existsSync(z))).toEqual([]);
  });

  it("checks the release's zip against the hash this build was given when this Mac runs no Realm.app", async () => {
    const good = Buffer.from("the release's zip");
    const fromRelease = (body: Buffer) => {
      const fetched: string[] = [];
      const install = {
        ...setup().deps.install, macApp: undefined, files: { ...files, sha256: { [macAppFileName(VERSION)]: createHash("sha256").update(good).digest("hex") } },
        fetch: (async (url: string) => { fetched.push(url); return new Response(new Uint8Array(body)); }) as unknown as typeof fetch,
      };
      return { fetched, run: setup(onAnotherMac([computerFetch]), { deps: { install } }) };
    };
    const tampered = fromRelease(Buffer.from("something else"));
    tampered.run.runner.start("h1", "attach");
    await tampered.run.runner.settled("h1");
    expect(tampered.fetched).toEqual([`https://downloads.invalid/realm/v${VERSION}/${macAppFileName(VERSION)}`]);
    expect(ran(tampered.run.ran, /curl -fsSL/)[0]).toContain("shasum -a 256 -c --status");
    expect(tampered.run.store.rows.get("install")).toMatchObject({ state: "failed", error: DOWNLOAD_PAUSED });
    expect(ran(tampered.run.ran, /ditto -x/)).toEqual([]);

    const whole = fromRelease(good);
    whole.run.runner.start("h1", "attach");
    await whole.run.runner.settled("h1");
    expect(whole.run.store.rows.get("install")).toMatchObject({ state: "done" });
    expect(ran(whole.run.ran, /ditto -x/)).toHaveLength(1);
  });

  it("refuses the release's zip when this build has no hash for it", async () => {
    const { store, fetched } = await setUp([], { install: { ...setup().deps.install, macApp: undefined } });
    expect(store.rows.get("install")).toMatchObject({ state: "failed", error: `This build of Realm has no checksum for ${macAppFileName(VERSION)}, so it cannot install Realm there` });
    expect(fetched).toEqual([]);
  });

  it("says to log in at that Mac's screen when its launchd agent cannot start, with the home's own service.log", async () => {
    const said = "Nobody is logged in at this Mac's screen, so its launchd agent cannot start. Log in at devuser's screen once, then try again.";
    const { store, ran: cmds } = await setUp([
      [/service install/, () => ({ code: 1, stdout: JSON.stringify({ error: { code: "SERVICE", message: said } }) })],
      [/^tail -n 20/, () => ({ stdout: "realm serve: listening\n" })],
    ]);
    expect(store.rows.get("start")).toMatchObject({ state: "failed", error: `Realm's service did not start: ${said}\nrealm serve: listening` });
    expect(ran(cmds, /service\.log/)).toEqual(['tail -n 20 "$HOME/.realm/home/logs/service.log" 2>&1']);
  });

  it("asks for the Command Line Tools in place of installing packages", async () => {
    const { store, ran: cmds } = await setUp([[/^xcode-select -p$/, () => ({ code: 2, stderr: "xcode-select: error: unable to get active developer directory" })]]);
    expect(store.rows.get("packages")).toMatchObject({ state: "failed", fix: "Run `xcode-select --install` at that Mac's screen, then Try again." });
    expect(ran(cmds, /apt-get|dnf|pacman|sudo/)).toEqual([]);
  });

  it("unpacks Realm.app in place only once its signature checks", () => {
    const script = unzipApp("/Users/devuser/.realm/download/r.zip", "/Users/devuser/.realm/app/3.2.0");
    const at = (s: string) => script.indexOf(s);
    expect(at("ditto -x -k")).toBeGreaterThan(-1);
    expect(at("codesign --verify --deep --strict /Users/devuser/.realm/app/3.2.0.part/Realm.app")).toBeGreaterThan(at("ditto -x -k"));
    expect(at("rm -rf /Users/devuser/.realm/app/3.2.0 ")).toBeGreaterThan(at("codesign"));
  });

  it("goes back to the Realm.app it had when an update's new one fails its check", async () => {
    const home = tempDir("realm-mac-update-home-");
    const app = join(home, ".realm", "app");
    for (const [v, says] of [["3.1.0", "3.1.0"], [VERSION, "3.1.0"]] as const) {
      const resources = join(app, v, "Realm.app", "Contents", "Resources");
      mkdirSync(join(resources, "bin"), { recursive: true });
      writeFileSync(join(resources, "bin", "realm"), "#!/bin/sh\n[ \"$1\" = service ] && echo '{\"linger\":null}'\nexit 0\n");
      chmodSync(join(resources, "bin", "realm"), 0o755);
      writeFileSync(join(resources, "VERSION"), says);
      const sdk = join(resources, "server", "node_modules", "@anthropic-ai", "claude-agent-sdk-darwin-arm64");
      mkdirSync(sdk, { recursive: true });
      writeFileSync(join(sdk, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
      chmodSync(join(sdk, "claude"), 0o755);
    }
    symlinkSync(join(app, "3.1.0"), join(app, "current"));
    const shell: Shell = {
      async run(cmd) {
        if (cmd === "xcode-select -p") return { code: 0, stdout: "/Library/Developer/CommandLineTools", stderr: "" };
        const r = spawnSync("sh", ["-c", cmd], { encoding: "utf8", env: { ...process.env, HOME: home } });
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      async put() { throw new Error("nothing is uploaded: this version is already there"); },
      async close() {},
    };
    const pointsAt = () => readlinkSync(join(app, "current")).split("/").pop();
    const u = setup([], { deps: {
      shell: async () => shell, busy: async () => false,
      check: async () => ({ version: readFileSync(join(app, "current", "Realm.app", "Contents", "Resources", "VERSION"), "utf8"), protocol: DAEMON_PROTOCOL }),
    } });
    u.store.f = { os: "macos", arch: "arm64", remotePort: 8788 };
    u.store.state = "needs-update";
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.store.state).toBe("rolled-back");
    expect(stateOf(u.store)).toMatchObject({ install: "done", claude: "done", start: "done", check: "failed", rollback: "done" });
    expect(pointsAt()).toBe("3.1.0");
    expect(readdirSync(app).sort()).toEqual(["3.1.0", "current"]);
  });
});

describe("setting Realm up in a sandbox", () => {
  it("reaches Check with no systemd: realm serve runs as the named process realm-serve on the sandbox's private address", async () => {
    const { runner, store, ran: cmds, spawned } = sandbox();
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect(store.state).toBe("ready");
    expect(stateOf(store)).toMatchObject({ connect: "done", start: "done", token: "done", check: "done" });
    // Connect's probe only asks whether systemctl is there.
    expect(ran(cmds.filter((c) => !c.startsWith("uname")), /systemctl|journalctl|service install|loginctl/)).toEqual([]);
    expect(spawned).toEqual([["realm-serve", 'PATH="$HOME/.realm/bin:$PATH" exec "$HOME/.realm/app/current/bin/realm" serve --listen 10.0.0.5:8787 --allow-plaintext']]);
    expect(store.f.remotePort).toBe(8787);
  });

  it("refuses to listen in plaintext on an address that is not private or the sandbox's own IPv6, and starts nothing", async () => {
    for (const address of ["0.0.0.0", "::", "203.0.113.9", "::ffff:203.0.113.9", "", "not an address"]) {
      const { runner, store, spawned } = sandbox([], { address });
      runner.start("h1", "machine");
      await runner.settled("h1");
      expect(store.rows.get("start")?.error).toMatch(/is not a private one/);
      expect(spawned).toEqual([]);
    }
  });

  it("on the sandbox's own IPv6 address, writes a grant for exactly it over stdin, then starts realm serve there", async () => {
    const { runner, store, spawned, stdins, ran: cmds } = sandbox([], { address: "2001:db8:1::5" });
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect(store.state).toBe("ready");
    expect(stdins).toEqual([[
      'umask 077 && h="${REALM_HOME:-$HOME/Realm}" && mkdir -p "$h" && cat > "$h/listen-grant.json.part" && mv -f "$h/listen-grant.json.part" "$h/listen-grant.json"',
      JSON.stringify({ host: "2001:db8:1::5", port: 8787 }),
    ]]);
    expect(cmds.indexOf(stdins[0]![0])).toBeGreaterThan(cmds.findIndex((c) => /SANDBOX_DISABLE_PROCESS_LOGGING/.test(c)));
    expect(spawned).toEqual([["realm-serve", 'PATH="$HOME/.realm/bin:$PATH" exec "$HOME/.realm/app/current/bin/realm" serve --listen [2001:db8:1::5]:8787 --allow-plaintext']]);
    expect([...cmds, ...spawned.map(([, c]) => c)].join("\n")).not.toContain('"host"');
  });

  it("writes a new grant on every start, and none on a private address", async () => {
    const v6 = sandbox([], { address: "2001:db8:1::5" });
    await serveInSandbox(v6.shell, new AbortController().signal);
    await serveInSandbox(v6.shell, new AbortController().signal);
    expect(v6.stdins).toHaveLength(2);
    const v4 = sandbox();
    await serveInSandbox(v4.shell, new AbortController().signal);
    expect(v4.stdins).toEqual([]);
  });

  it("never lets the token reach stdout there: it is written to a private file, read without a process, then removed", async () => {
    const { runner, saved, ran: cmds, files } = sandbox();
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect(saved).toEqual([TOKEN]);
    expect(ran(cmds, /token create/)).toEqual([
      `umask 077; "$HOME/.realm/app/current/bin/realm" token revoke mac-h1 >/dev/null 2>&1; "$HOME/.realm/app/current/bin/realm" token create mac-h1 --json > /home/realm/.realm/mac-token.json`,
    ]);
    expect(ran(cmds, /^rm -f \/home\/realm\/.realm\/mac-token.json$/)).toHaveLength(1);
    expect(files.size).toBe(0);
    expect(cmds.join("\n")).not.toContain(TOKEN);
  });

  it("removes the token file even when reading it fails", async () => {
    const t = sandbox();
    t.shell.read = async () => { throw new Error("the sandbox did not answer"); };
    t.runner.start("h1", "machine");
    await t.runner.settled("h1");
    expect(t.store.rows.get("token")).toMatchObject({ state: "failed", error: "the sandbox did not answer" });
    expect(t.files.size).toBe(0);
  });

  it.each([["missing", ""], ["off", "false"]])("stops at Connect, before anything secret runs, when the process logging switch is %s, and says why", async (_what, env) => {
    const { runner, store, ran: cmds } = sandbox([], { env });
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect(store.rows.get("connect")?.error).toMatch(/SANDBOX_DISABLE_PROCESS_LOGGING is not set in this sandbox/);
    expect(ran(cmds, /token create/)).toEqual([]);
  });

  it("checks the switch again when it is tried again from Token, and makes no token without it", async () => {
    const { runner, store, ran: cmds, saved } = sandbox([], { env: "" });
    store.f.arch = "x64";
    runner.start("h1", "machine", "token");
    await runner.settled("h1");
    expect(store.rows.get("token")?.error).toMatch(/SANDBOX_DISABLE_PROCESS_LOGGING is not set/);
    expect(ran(cmds, /token create/)).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("starts no realm serve again in a sandbox whose process logging came back on", async () => {
    const off = sandbox();
    await serveInSandbox(off.shell, new AbortController().signal);
    expect(off.spawned).toHaveLength(1);
    const on = sandbox([], { env: "" });
    await expect(serveInSandbox(on.shell, new AbortController().signal)).rejects.toThrow(/SANDBOX_DISABLE_PROCESS_LOGGING is not set/);
    expect(on.spawned).toEqual([]);
  });

  it("still refuses a musl sandbox at Connect, with the reason", async () => {
    const { runner, store } = sandbox([[/^uname -sm/, () => ({ stdout: PROBE_OUT.replace("ID=debian", "ID=alpine").replace("GLIBC 2.36-9", "musl libc") })]]);
    runner.start("h1", "machine");
    await runner.settled("h1");
    expect(store.rows.get("connect")?.error).toMatch(/uses musl, and Realm needs glibc/);
  });
});

describe("SetupRunner.version", () => {
  it.each([
    ["the same version", { version: VERSION, protocol: DAEMON_PROTOCOL }, "same", "ready"],
    ["an older version", { version: "3.1.4", protocol: DAEMON_PROTOCOL }, "older", "needs-update"],
    ["a newer version on this Mac's protocol", { version: "3.3.0", protocol: DAEMON_PROTOCOL }, "newer", "ready"],
    ["a newer version on another protocol", { version: "3.3.0", protocol: DAEMON_PROTOCOL + 1 }, "update-mac", "ready"],
    ["an older version on an older protocol", { version: "3.1.4", protocol: DAEMON_PROTOCOL - 1 }, "older", "needs-update"],
  ])("says how %s there fits this Mac's, and marks a set-up computer that is older", async (_what, there, fit, state) => {
    const { runner, store } = setup([], { deps: { check: async () => there } });
    store.state = "ready";
    expect(await runner.version("h1")).toEqual({ ...there, fit });
    expect(store.state).toBe(state);
  });

  it("keeps saying an update was rolled back while the computer is still older", async () => {
    const { runner, store } = setup([], { deps: { check: async () => ({ version: "3.1.4", protocol: DAEMON_PROTOCOL }) } });
    store.state = "rolled-back";
    expect(await runner.version("h1")).toMatchObject({ fit: "older" });
    expect(store.state).toBe("rolled-back");
  });

  it("marks a computer that has caught up ready again", async () => {
    const { runner, store } = setup();
    store.state = "needs-update";
    expect(await runner.version("h1")).toMatchObject({ fit: "same" });
    expect(store.state).toBe("ready");
  });
});

describe("updating Realm on a computer", () => {
  const sh = (script: string, env: NodeJS.ProcessEnv = {}) => spawnSync("sh", ["-c", script], { encoding: "utf8", env: { ...process.env, ...env } });

  /** A tarball shaped like realm-server's, whose `realm` answers what setup runs and whose VERSION is
   *  what Check reads back. `serviceFails` makes `realm service install` exit 1. */
  function tarballOf(says: string, o: { serviceFails?: boolean } = {}): Buffer {
    const root = tempDir("realm-update-tar-");
    const bin = join(root, "realm-server", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "realm"), o.serviceFails
      ? "#!/bin/sh\n[ \"$1\" = service ] && { echo 'unit failed' >&2; exit 1; }\nexit 0\n"
      : "#!/bin/sh\n[ \"$1\" = service ] && echo '{\"linger\":\"on\"}'\nexit 0\n");
    chmodSync(join(bin, "realm"), 0o755);
    writeFileSync(join(root, "realm-server", "VERSION"), says);
    const file = join(root, "server.tar.gz");
    expect(spawnSync("tar", ["-czf", file, "-C", root, "realm-server"]).status).toBe(0);
    return readFileSync(file);
  }

  /** A computer that runs every command in a real sh with its own HOME, on Realm 3.1.0 with 3.0.0 kept
   *  from the update before, and claude 0.2.0 linked with the pinned 0.2.1 already unpacked beside it.
   *  Its own downloads fail, so files come from the Mac. */
  function computer(newTarball: Buffer, o: { busy?: boolean[] } = {}) {
    const home = tempDir("realm-update-home-");
    const app = join(home, ".realm", "app");
    for (const v of ["3.0.0", "3.1.0"]) {
      mkdirSync(join(app, v, "bin"), { recursive: true });
      writeFileSync(join(app, v, "VERSION"), v);
      writeFileSync(join(app, v, "bin", "realm"), "#!/bin/sh\n[ \"$1\" = service ] && echo '{\"linger\":\"on\"}'\nexit 0\n");
      chmodSync(join(app, v, "bin", "realm"), 0o755);
    }
    symlinkSync(join(app, "3.1.0"), join(app, "current"));
    symlinkSync(join(app, "3.0.0"), join(app, "previous"));
    for (const v of ["0.2.0", "0.2.1"]) {
      mkdirSync(join(home, ".realm", "claude", v), { recursive: true });
      writeFileSync(join(home, ".realm", "claude", v, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n");
      chmodSync(join(home, ".realm", "claude", v, "claude"), 0o755);
    }
    mkdirSync(join(home, ".realm", "bin"));
    symlinkSync(join(home, ".realm", "claude", "0.2.0", "claude"), join(home, ".realm", "bin", "claude"));
    const claudeAt = () => readlinkSync(join(home, ".realm", "bin", "claude")).split("/").at(-2);

    const order: string[] = [];
    const busy = [...(o.busy ?? [false])];
    const shell: Shell = {
      async run(cmd) {
        if (/curl -fsSL/.test(cmd)) return { code: 127, stdout: "", stderr: "neither curl nor wget is installed" };
        if (/service install/.test(cmd)) order.push(`service install ${readlinkSync(join(app, "current")).split("/").pop()}`);
        const r = sh(cmd, { HOME: home });
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      async put(local, remote) { mkdirSync(join(remote, ".."), { recursive: true }); copyFileSync(local, remote); },
      async close() {},
    };
    const sha = createHash("sha256").update(newTarball).digest("hex");
    const fetched: string[] = [];
    const deps: Partial<SetupDeps> = {
      shell: async () => shell,
      install: {
        version: VERSION, files: { ...files, sha256: { [installFileName(VERSION, "x64")]: sha } }, base: "https://downloads.invalid/realm/",
        registry: "https://registry.invalid", cacheDir: tempDir("realm-update-cache-"),
        fetch: (async (url: string) => { fetched.push(url); return new Response(new Uint8Array(url.endsWith(".tgz") ? claudeTgz : newTarball)); }) as unknown as typeof fetch,
      },
      check: async () => ({ version: readFileSync(join(app, "current", "VERSION"), "utf8"), protocol: DAEMON_PROTOCOL }),
      busy: async () => { const now = busy.shift() ?? false; order.push(`busy ${now}, claude ${claudeAt()}`); return now; },
      idlePollMs: 1,
    };
    const versions = () => readdirSync(app).sort();
    const pointsAt = (link: string) => existsSync(join(app, link)) ? readlinkSync(join(app, link)).split("/").pop() : null;
    return { home, app, deps, order, fetched, versions, pointsAt, claudeAt };
  }

  function update(newTarball: Buffer, o: { busy?: boolean[] } = {}) {
    const box = computer(newTarball, o);
    const run = setup([], { deps: box.deps });
    run.store.f = { os: "linux", arch: "x64", remotePort: 8787 };
    run.store.state = "needs-update";
    return { ...box, ...run };
  }

  it("installs this Mac's version, moves to it, and keeps only the version it had before", async () => {
    const u = update(tarballOf(VERSION));
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.store.state).toBe("ready");
    expect(stateOf(u.store)).toEqual({ install: "done", claude: "done", idle: "done", start: "done", check: "done", rollback: "skipped" });
    expect(u.pointsAt("current")).toBe(VERSION);
    expect(u.pointsAt("previous")).toBe("3.1.0");
    expect(u.versions()).toEqual(["3.1.0", VERSION, "current", "previous"]);
    expect(u.claudeAt()).toBe("0.2.1");
    expect(u.logFile()).toContain("start: Realm 3.2.0 in place of 3.1.0, which is kept to go back to");
  });

  it("fetches claude again only when its pinned version changed", async () => {
    const u = update(tarballOf(VERSION));
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.fetched.filter((url) => url.endsWith(".tgz"))).toEqual([]);
    expect(u.store.rows.get("claude")?.state).toBe("done");
  });

  it("goes back to the version it had when the new one fails its check, and says so", async () => {
    const u = update(tarballOf("3.1.0"));
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.store.state).toBe("rolled-back");
    expect(u.store.rows.get("check")).toMatchObject({ state: "failed", error: "Realm there is 3.1.0, and this Mac's is 3.2.0" });
    expect(u.store.rows.get("rollback")).toMatchObject({ state: "done", error: null });
    expect(u.pointsAt("current")).toBe("3.1.0");
    expect(u.versions()).toEqual(["3.1.0", "current"]);
    expect(u.claudeAt()).toBe("0.2.0");
    expect(u.order.filter((o) => o.startsWith("service install"))).toEqual([`service install ${VERSION}`, "service install 3.1.0"]);
    expect(u.logFile()).toMatch(/check: failed: Realm there is 3\.1\.0, and this Mac's is 3\.2\.0\n[\s\S]*rollback: done, back on Realm 3\.1\.0/);
    expect(u.events.at(-1)).toMatchObject({ state: "rolled-back" });
  });

  it("runs the whole update again when one that went back is tried again from the step that failed", async () => {
    const u = update(tarballOf("3.1.0"));
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(() => u.runner.start("h1", "attach", "start")).toThrow(/try it again with computers\.update/);
    expect(() => u.runner.start("h1", "update", "rollback")).toThrow(/has no rollback step/);
    u.runner.start("h1", "update", "check");
    await u.runner.settled("h1");
    expect(u.store.state).toBe("rolled-back");
    expect(stateOf(u.store)).toEqual({ install: "done", claude: "done", idle: "done", start: "done", check: "failed", rollback: "done" });
    expect(u.order.filter((o) => o.startsWith("service install"))).toEqual([`service install ${VERSION}`, "service install 3.1.0", `service install ${VERSION}`, "service install 3.1.0"]);
    expect(u.pointsAt("current")).toBe("3.1.0");
  });

  it("goes back when the new version's service will not start, and never checks the new one", async () => {
    const u = update(tarballOf(VERSION, { serviceFails: true }));
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.store.state).toBe("rolled-back");
    expect(stateOf(u.store)).toMatchObject({ start: "failed", check: "skipped", rollback: "done" });
    expect(u.store.rows.get("start")?.error).toMatch(/^Realm's service did not start: unit failed/);
    expect(u.pointsAt("current")).toBe("3.1.0");
  });

  it("waits for the turns there to end before it restarts Realm", async () => {
    const u = update(tarballOf(VERSION), { busy: [true, true, false] });
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.order).toEqual(["busy true, claude 0.2.0", "busy true, claude 0.2.0", "busy false, claude 0.2.0", `service install ${VERSION}`]);
    expect(u.logFile()).toContain("idle: a turn is running there, so the update waits for it to end");
    expect(u.store.state).toBe("ready");
  });

  it("leaves Realm as it was when it cannot tell whether a turn is running there", async () => {
    const u = update(tarballOf(VERSION));
    u.deps.busy = async () => { throw new CtlError("HOST_UNREACHABLE", "the tunnel is down"); };
    u.runner.start("h1", "update");
    await u.runner.settled("h1");
    expect(u.store.rows.get("idle")).toMatchObject({ state: "failed", error: "the tunnel is down" });
    expect(stateOf(u.store)).toMatchObject({ start: "waiting", rollback: "waiting" });
    expect(u.order.filter((o) => o.startsWith("service install"))).toEqual([]);
    expect(u.pointsAt("current")).toBe("3.1.0");
    expect(u.claudeAt()).toBe("0.2.0");
    expect(u.store.state).toBe("failed");
  });
});

describe("busyThrough", () => {
  /** Tunnels whose one client answers `daemon.info` with `info`. */
  const tunnels = (info: { working: number; needsYou: number; activeRuns: number }, called: string[] = []) => ({
    dialThrough: async () => ({ call: async (method: string) => { called.push(method); return info; }, close() {}, onClose() {} }),
  }) as unknown as TunnelManager;
  const idle = { working: 0, needsYou: 0, activeRuns: 0 };

  it("is not busy when nothing there is working, waiting on someone or running", async () => {
    const called: string[] = [];
    expect(await busyThrough(tunnels(idle, called), "h1", TOKEN)).toBe(false);
    expect(called).toEqual(["daemon.info"]);
  });

  it.each(["working", "needsYou", "activeRuns"] as const)("is busy while %s is above 0", async (field) => {
    expect(await busyThrough(tunnels({ ...idle, [field]: 1 }), "h1", TOKEN)).toBe(true);
  });
});

describe("switchVersion", () => {
  const sh = (script: string) => spawnSync("sh", ["-c", script], { encoding: "utf8" });

  it("changes nothing when it already points at the version, so Start can run again", () => {
    const app = tempDir("realm-switch-");
    for (const v of ["3.1.0", VERSION]) mkdirSync(join(app, v));
    symlinkSync(join(app, VERSION), join(app, "current"));
    symlinkSync(join(app, "3.1.0"), join(app, "previous"));
    const r = sh(switchVersion(app, VERSION));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(VERSION);
    expect(readlinkSync(join(app, "previous"))).toBe(join(app, "3.1.0"));
    expect(readdirSync(app).sort()).toEqual(["3.1.0", VERSION, "current", "previous"]);
  });

  it("keeps no previous version on a first install", () => {
    const app = tempDir("realm-switch-");
    mkdirSync(join(app, VERSION));
    const r = sh(switchVersion(app, VERSION));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(readdirSync(app).sort()).toEqual([VERSION, "current"]);
  });
});

describe("unpack", () => {
  const sh = (script: string) => spawnSync("sh", ["-c", script], { encoding: "utf8" });

  it("leaves the install that is there in place when tar fails", () => {
    const root = tempDir("realm-unpack-");
    const dir = join(root, "app", VERSION);
    mkdirSync(join(dir, "bin"), { recursive: true });
    writeFileSync(join(dir, "bin", "realm"), "the install before");
    const file = join(root, "broken.tar.gz");
    writeFileSync(file, "not a tarball");
    expect(sh(unpack(file, dir)).status).not.toBe(0);
    expect(readFileSync(join(dir, "bin", "realm"), "utf8")).toBe("the install before");
  });

  it("replaces the install with a whole tarball's, and removes the tarball", () => {
    const root = tempDir("realm-unpack-");
    mkdirSync(join(root, "src", "realm-server", "bin"), { recursive: true });
    writeFileSync(join(root, "src", "realm-server", "bin", "realm"), "the new install");
    const file = join(root, "server.tar.gz");
    expect(spawnSync("tar", ["-czf", file, "-C", join(root, "src"), "realm-server"]).status).toBe(0);
    const dir = join(root, "app", VERSION);
    mkdirSync(dir, { recursive: true });
    expect(sh(unpack(file, dir)).status).toBe(0);
    expect(readFileSync(join(dir, "bin", "realm"), "utf8")).toBe("the new install");
    expect(sh(`test -e '${file}'`).status).not.toBe(0);
  });
});
