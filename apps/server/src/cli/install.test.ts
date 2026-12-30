import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { AGENT_INSTALL_ROUTES, AgentKindSchema, type AgentKind, type CliJobEnd, type CliJobOutput } from "@realm/contracts";
import { CodexDownloadError, type CodexDownloader } from "./codex-download";
import { CliInstaller, commandSpec, specFor, updateSpecFor, type CommandSpec } from "./install";

type ArgvSpec = Extract<CommandSpec, { file: string }>;
/** Every route in the table spawns a process; only Realm's Codex download does not, and it is not in it. */
const argvSpec = (...a: Parameters<typeof commandSpec>): ArgvSpec | null => commandSpec(...a) as ArgvSpec | null;
const argvUpdateSpec = (...a: Parameters<typeof updateSpecFor>): ArgvSpec | null => updateSpecFor(...a) as ArgvSpec | null;

/**
 * A child process that never was. Every install test runs against this — a real package manager must
 * never be invoked by the suite, and the machine the suite runs on is not a fixture.
 */
function fakeSpawn() {
  const calls: { file: string; args: string[]; opts: Record<string, unknown> }[] = [];
  const children: (EventEmitter & { stdout: Readable; stderr: Readable; kill: ReturnType<typeof vi.fn> })[] = [];
  const impl = ((file: string, args: string[], opts: Record<string, unknown>) => {
    calls.push({ file, args, opts });
    const child = Object.assign(new EventEmitter(), {
      stdout: new Readable({ read() {} }),
      stderr: new Readable({ read() {} }),
      kill: vi.fn(),
    });
    children.push(child);
    return child as unknown as ChildProcess;
  }) as unknown as typeof nodeSpawn;
  return { impl, calls, children, last: () => children[children.length - 1]! };
}

function harness() {
  const output: CliJobOutput[] = [];
  const done: CliJobEnd[] = [];
  const probes: number[] = [];
  const spawner = fakeSpawn();
  const installer = new CliInstaller({
    onOutput: (e) => output.push(e),
    onDone: (e) => done.push(e),
    afterRun: async () => { probes.push(done.length); },
    spawnImpl: spawner.impl,
    env: { PATH: "/stub" },
  });
  return { installer, output, done, probes, spawner };
}

/** Resolves once the installer's post-run probe and done callback have both flushed. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("commandSpec", () => {

  it("spawns uv as argv too, with the interpreter pin the route carries", () => {
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:openhands"], "install", null)).toEqual({
      display: "uv tool install --python 3.12 openhands",
      file: "uv", args: ["tool", "install", "--python", "3.12", "openhands"],
    });
  });

  it("runs a vendor pipeline through a plain non-login, non-interactive shell", () => {
    // -l or -i would re-run the user's rc files and could block on a prompt; the server already
    // carries the merged login PATH, so the shell exists only to interpret the pipe.
    const spec = argvSpec(AGENT_INSTALL_ROUTES["acp:fx"], "install", null, "darwin");
    expect(spec?.file).toBe("/bin/bash");
    // The whole argv, not `not.toContain("-l")`: the shape a mistake actually takes here is a
    // combined flag like `-lc`, which no membership check on a whole element would ever see.
    expect(spec?.args).toEqual(["-c", "curl -fsSL https://fx.sh/setup.sh | bash"]);
  });

  it("offers no pipeline on Windows, which has no bash to run it, and keeps the argv routes", () => {
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:fx"], "install", null, "win32")).toBe(null);
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:fx"], "install", null, "linux")?.file).toBe("/bin/bash");
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:openhands"], "install", null, "win32")?.file).toBe("uv");
  });

  it("never offers to update a script route", () => {
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:fx"], "update", "1.0.0")).toBe(null);
    expect(argvSpec(AGENT_INSTALL_ROUTES["acp:cursor"], "update", "1.0.0")).toBe(null);
  });

  it("has nothing to run for the compiled-in fake adapter", () => {
    expect(specFor("fake", "install", null)).toBe(null);
    expect(specFor("fake", "update", "1.0.0")).toBe(null);
  });

  it("runs exactly the command it shows, for every argv-shaped route", () => {
    // The promise this feature makes is that the string a user reads before clicking is the string
    // that runs. For npm and brew that is checkable literally.
    for (const kind of AgentKindSchema.options) {
      for (const action of ["install", "update"] as const) {
        const spec = argvSpec(AGENT_INSTALL_ROUTES[kind], action, "9.9.9");
        if (!spec || spec.file === "/bin/bash") continue;
        expect([spec.file, ...spec.args].join(" ")).toBe(spec.display);
      }
    }
  });

  it("refuses an update with no version to pin to", () => {
    expect(argvSpec(AGENT_INSTALL_ROUTES.codex, "update", null)).toBe(null);
  });
});

describe("updateSpecFor", () => {

  it("prefers the vendor's updater over the install route's package manager", () => {
    // The same bug in its quieter form: codex has BOTH an npm route and `codex update`, so the
    // button worked and ran the wrong command — `npm install -g` over a Homebrew or native install
    // is the second copy on PATH that `updatePlan` exists to prevent.
    for (const provenance of ["npm", "brew", "unknown"] as const) {
      expect(argvUpdateSpec("codex", provenance, "0.153.4")).toEqual({ display: "codex update", file: "codex", args: ["update"] });
    }
  });

  it("falls back to the provenance rule for a CLI with no updater of its own", () => {
    expect(argvUpdateSpec("acp:gemini", "npm", "0.9.1")?.display).toBe("npm install -g @google/gemini-cli@0.9.1");
    // Homebrew publishes no gemini formula, so brew provenance has nothing to upgrade with, and an
    // unattributable install is the refusal the rule is there for.
    expect(argvUpdateSpec("acp:gemini", "brew", "0.9.1")).toBe(null);
    expect(argvUpdateSpec("acp:gemini", "unknown", "0.9.1")).toBe(null);
  });

  it("never routes a self-updater through a shell", () => {
    // Nothing in the table needs one, and a shell is how a command becomes something other than
    // what it reads as. The whole argv, so a combined `-lc` cannot slip past a membership check.
    for (const kind of AgentKindSchema.options) {
      const spec = argvUpdateSpec(kind, "unknown", "9.9.9");
      if (!spec) continue;
      expect(spec.file).not.toBe("/bin/bash");
      expect([spec.file, ...spec.args].join(" ")).toBe(spec.display);
    }
  });
});

describe("CliInstaller", () => {
  const npmSpec = argvSpec(AGENT_INSTALL_ROUTES.codex, "install", null)!;

  it("spawns the spec's argv with no shell and with stdin closed", () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    const call = h.spawner.calls[0]!;
    expect(call.file).toBe("npm");
    expect(call.args).toEqual(["install", "-g", "@openai/codex"]);
    expect(call.opts.shell).toBe(false);
    // A package manager that decides to prompt must fail fast, not block on a TTY it has not got.
    expect(call.opts.stdio).toEqual(["ignore", "pipe", "pipe"]);
  });

  it("turns colour off so the streamed output is readable text", () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    expect(h.spawner.calls[0]!.opts.env).toMatchObject({ NO_COLOR: "1", FORCE_COLOR: "0", PATH: "/stub" });
  });

  it("keeps npm's update and funding notices out of the install log", () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    expect(h.spawner.calls[0]!.opts.env).toMatchObject({ npm_config_update_notifier: "false", npm_config_fund: "false" });
  });

  it("echoes back the exact command it started", () => {
    const h = harness();
    expect(h.installer.start("codex", "install", npmSpec)).toMatchObject({
      kind: "codex", action: "install", command: "npm install -g @openai/codex",
    });
  });

  it("streams stdout and stderr in the order they arrived, under one job id", async () => {
    const h = harness();
    const job = h.installer.start("codex", "install", npmSpec);
    const child = h.spawner.last();
    child.stdout.push("added 1 package\n");
    child.stderr.push("npm warn deprecated\n");
    await settle();
    expect(h.output.map((o) => o.chunk)).toEqual(["added 1 package\n", "npm warn deprecated\n"]);
    expect(h.output.every((o) => o.id === job.id && o.kind === "codex")).toBe(true);
  });

  it("re-probes before announcing it is done, so a client that refetches sees the new machine", async () => {
    // Both callbacks write to one list, so the order recorded is the order they actually fired in —
    // reading two separate lists afterwards cannot tell the two orderings apart.
    const order: string[] = [];
    const spawner = fakeSpawn();
    const ends: CliJobEnd[] = [];
    const installer = new CliInstaller({
      onOutput: () => {},
      onDone: (e) => { order.push("done"); ends.push(e); },
      afterRun: async () => { order.push("probe"); },
      spawnImpl: spawner.impl,
    });
    installer.start("codex", "install", npmSpec);
    spawner.last().emit("close", 0);
    await settle();
    expect(order).toEqual(["probe", "done"]);
    expect(ends[0]).toMatchObject({ kind: "codex", ok: true, code: 0, error: null });
  });

  it("re-probes after a failure too — a failed install can still have changed the machine", async () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    h.spawner.last().emit("close", 1);
    await settle();
    expect(h.probes.length).toBe(1);
    expect(h.done[0]).toMatchObject({ ok: false, code: 1 });
    expect(h.done[0]!.error).toContain("1");
  });

  it("reports a missing package manager as the error it is", async () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    h.spawner.last().emit("error", new Error("spawn npm ENOENT"));
    await settle();
    expect(h.done[0]).toMatchObject({ ok: false, code: null });
    expect(h.done[0]!.error).toContain("ENOENT");
  });

  it("finishes exactly once when error and close both fire", async () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    const child = h.spawner.last();
    child.emit("error", new Error("spawn npm ENOENT"));
    child.emit("close", null);
    await settle();
    expect(h.done.length).toBe(1);
    expect(h.done[0]!.error).toContain("ENOENT");
  });

  it("refuses a second run for the same kind, so two writers never race one global prefix", async () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    expect(h.installer.running("codex")).toBe(true);
    expect(() => h.installer.start("codex", "install", npmSpec)).toThrow(/already installing/);
    expect(h.spawner.calls.length).toBe(1);
    h.spawner.last().emit("close", 0);
    await settle();
    expect(h.installer.running("codex")).toBe(false);
    h.installer.start("codex", "install", npmSpec);
    expect(h.spawner.calls.length).toBe(2);
  });

  it("allows two different kinds at once", () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    h.installer.start("acp:goose", "install", argvSpec(AGENT_INSTALL_ROUTES["acp:goose"], "install", null)!);
    expect(h.spawner.calls.length).toBe(2);
  });

  it("kills a command that has run too long", async () => {
    const h = harness();
    const installer = new CliInstaller({
      onOutput: () => {}, onDone: () => {}, afterRun: async () => {},
      spawnImpl: h.spawner.impl, timeoutMs: 1,
    });
    installer.start("codex", "install", npmSpec);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.spawner.last().kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("stops narrating a runaway log instead of flooding the socket", async () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    const child = h.spawner.last();
    for (let i = 0; i < 40; i++) child.stdout.push("x".repeat(10_000));
    await settle();
    expect(h.output.length).toBeLessThan(40);
    expect(h.output[h.output.length - 1]!.chunk).toContain("truncated");
  });

  it("kills everything still running on shutdown", () => {
    const h = harness();
    h.installer.start("codex", "install", npmSpec);
    h.installer.disposeAll();
    expect(h.spawner.last().kill).toHaveBeenCalledWith("SIGTERM");
    expect(h.installer.running("codex" as AgentKind)).toBe(false);
  });
});

describe("CliInstaller running Realm's own Codex download", () => {
  const spec = { display: "Download Codex from openai.com", download: "codex" } as const;
  function installer(install: (signal: AbortSignal, say: (l: string) => void) => Promise<string>, timeoutMs?: number) {
    const order: string[] = [];
    const outputs: CliJobOutput[] = [];
    let end: (e: CliJobEnd) => void = () => {};
    const done = new Promise<CliJobEnd>((resolve) => { end = resolve; });
    const inst = new CliInstaller({
      onOutput: (e) => outputs.push(e),
      onDone: (e) => { order.push("done"); end(e); },
      afterRun: async () => { order.push("afterRun"); },
      download: { install } as unknown as CodexDownloader,
      spawnImpl: (() => { throw new Error("must not spawn"); }) as unknown as typeof nodeSpawn,
      timeoutMs,
    });
    return { inst, done, order, outputs };
  }

  it("runs it as one job per kind, says what it says, and re-probes before done", async () => {
    const t = installer(async (_s, say) => { say("Downloading Codex, 40%\n"); return "0.2.0"; });
    const job = t.inst.start("codex", "install", spec);
    expect(job.command).toBe("Download Codex from openai.com");
    expect(() => t.inst.start("codex", "install", spec)).toThrow("already installing");
    expect(await t.done).toMatchObject({ ok: true, code: 0, error: null });
    expect(t.order).toEqual(["afterRun", "done"]);
    expect(t.outputs.map((o) => o.chunk)).toEqual(["Downloading Codex, 40%\n"]);
    expect(t.inst.running("codex")).toBe(false);
  });

  it("hands on the downloader's sentence, and a plain one for anything else", async () => {
    const t = installer(async () => { throw new CodexDownloadError("Realm couldn't reach openai.com. Check the internet connection and try again."); });
    t.inst.start("codex", "install", spec);
    expect((await t.done).error).toBe("Realm couldn't reach openai.com. Check the internet connection and try again.");
    const u = installer(async () => { throw new Error("EACCES: /some/path"); });
    u.inst.start("codex", "install", spec);
    expect((await u.done).error).toBe("Codex didn't install. Try again.");
  });

  const untilAborted = (signal: AbortSignal) => new Promise<string>((_r, fail) => signal.addEventListener("abort", () => fail(new Error("aborted"))));

  it("stops it at the timeout and says so", async () => {
    const t = installer(untilAborted, 20);
    t.inst.start("codex", "install", spec);
    expect(await t.done).toMatchObject({ ok: false, error: "Downloading Codex took too long, so Realm stopped it. Try again." });
  });

  it("stops it on shutdown", async () => {
    const t = installer(untilAborted);
    t.inst.start("codex", "install", spec);
    t.inst.disposeAll();
    expect(await t.done).toMatchObject({ ok: false, error: "Stopped before Codex finished downloading." });
  });
});
