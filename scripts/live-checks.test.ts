import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "@realm/test-utils";
import { allowedChecks, planJobs, runCheck, runChecks, startedBy } from "./live-checks.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = readFileSync(join(root, ".github/workflows/live-check.yml"), "utf8");

describe("the workflow's lists", () => {
  const allowed = allowedChecks(workflow);

  it("offers only checks that exist", () => {
    expect(allowed.length).toBeGreaterThan(50);
    expect(allowed.filter((c) => !existsSync(join(root, "apps/desktop/scripts", c)))).toEqual([]);
  });

  it("sends to Linux only checks it offers", () => {
    const linux = /^ {2}LINUX_CHECKS: >-\n((?: {4}.*\n)+)/m.exec(workflow)?.[1]?.split(/\s+/).filter(Boolean) ?? [];
    expect(linux).toContain("back-home-live.mjs");
    expect(linux.filter((c) => !allowed.includes(c))).toEqual([]);
  });
});

describe("planJobs", () => {
  const plan = (inputs: { script?: string; scripts?: string; parts?: string; os?: string }) =>
    planJobs({ allowed: ["a.mjs", "b.mjs", "c.mjs"], linux: ["a.mjs", "c.mjs"], checkMinutes: 10, ...inputs });

  it("keeps a single check's job and artifact under the check's own name", () => {
    expect(plan({ script: "b.mjs" })).toEqual([{ os: "macOS", checks: "b.mjs", label: "b.mjs", artifact: "live-b.mjs", folders: false, minutes: 18 }]);
    expect(plan({ script: "a.mjs" })[0]?.os).toBe("Linux");
    expect(plan({ scripts: "b.mjs" })).toEqual(plan({ script: "b.mjs" }));
  });

  it("splits a list into one job per OS, each check where it belongs", () => {
    expect(plan({ scripts: "c.mjs, b.mjs,a.mjs,\na.mjs" }).map((j) => [j.os, j.checks, j.artifact, j.folders, j.minutes])).toEqual([
      ["Linux", "c.mjs,a.mjs", "live-batch-linux", true, 28],
      ["macOS", "b.mjs", "live-batch-macos", true, 18],
    ]);
  });

  it("runs the whole list on the OS it was told", () => {
    expect(plan({ scripts: "a.mjs,b.mjs", os: "macos" }).map((j) => [j.os, j.checks])).toEqual([["macOS", "a.mjs,b.mjs"]]);
    expect(plan({ scripts: "a.mjs,b.mjs", os: "linux" }).map((j) => [j.os, j.checks])).toEqual([["Linux", "a.mjs,b.mjs"]]);
  });

  it("takes the list over the single check, which GitHub's form always fills in", () => {
    expect(plan({ script: "b.mjs", scripts: "a.mjs" })[0]?.checks).toBe("a.mjs");
  });

  it("refuses a name that is not on the list, whichever input it came in", () => {
    for (const bad of ["../a.mjs", "a.mjs;id", "$(id)", "d.mjs"]) {
      expect(() => plan({ scripts: `a.mjs,${bad}` }), bad).toThrow("Not a check");
      expect(() => plan({ script: bad }), bad).toThrow("Not a check");
    }
  });

  it("refuses a run that names nothing, and parts for more than one check", () => {
    expect(() => plan({ scripts: " , " })).toThrow("Name a check");
    expect(() => plan({ scripts: "a.mjs,b.mjs", parts: "mid" })).toThrow("parts");
    expect(plan({ script: "a.mjs", parts: "mid" })).toHaveLength(1);
  });
});

// Every runCheck ends in killStartedBy, which SIGKILLs from a machine-wide process list, so these run on a runner only.
describe.skipIf(process.platform === "win32" || !process.env.CI)("running checks", () => {
  const node = (code: string) => [process.execPath, "-e", code];
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const strays: number[] = [];
  // On a runner, a printed ::error would mark the test job with a failure that isn't one.
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });
  afterEach(() => { for (const pid of strays.splice(0)) if (alive(pid)) process.kill(pid, "SIGKILL"); });
  /** Starts a process in a group of its own, as the app starts its server, and prints its pid. */
  const detach = `const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); c.unref(); console.log("pid " + c.pid);`;
  const pidIn = (out: string) => {
    const pid = Number(/pid (\d+)/.exec(readFileSync(join(out, "console.txt"), "utf8"))?.[1]);
    expect(pid).toBeGreaterThan(0);
    strays.push(pid);
    return pid;
  };

  it("goes on past a check that fails and one that hangs, and fails the run", async () => {
    const dir = tempDir("realm-live-checks-");
    const commands: Record<string, string[]> = {
      "fails.mjs": node("process.exit(3)"), "hangs.mjs": node("setInterval(() => {}, 1000)"), "passes.mjs": node("console.log('ok')"),
    };
    const run = (checks: string[], summary: string) => runChecks(checks, {
      commandFor: (c) => commands[c]!, outFor: (c) => join(dir, c), limitMs: 1500, graceMs: 300, summary: join(dir, summary),
    });
    expect(await run(["fails.mjs", "hangs.mjs", "passes.mjs"], "all")).toBe(false);
    const table = readFileSync(join(dir, "all"), "utf8");
    expect(table).toMatch(/fails\.mjs \| \*\*failed\*\* .*\n.*hangs\.mjs \| \*\*timed out\*\* .*\n.*passes\.mjs \| passed /);
    expect(readFileSync(join(dir, "passes.mjs/console.txt"), "utf8")).toBe("ok\n");
    expect(await run(["passes.mjs"], "one")).toBe(true);
  }, 20_000);

  it("kills what a check left behind, and nothing else", async () => {
    const out = join(tempDir("realm-live-checks-"), "out");
    const peer = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    strays.push(peer.pid!);
    expect((await runCheck(node(detach), { out, limitMs: 10_000 })).result).toBe("passed");
    expect(alive(pidIn(out))).toBe(false);
    expect(alive(peer.pid!)).toBe(true);
  }, 20_000);

  it("kills what a hung check started, even when the check ignores SIGTERM", async () => {
    const out = join(tempDir("realm-live-checks-"), "out");
    const hung = await runCheck(node(`process.on("SIGTERM", () => {}); ${detach} setInterval(() => {}, 1000)`), { out, limitMs: 1500, graceMs: 300 });
    expect(hung.result).toBe("timed out");
    expect(alive(pidIn(out))).toBe(false);
  }, 20_000);

  it("stops a check early, with what it started", async () => {
    const out = join(tempDir("realm-live-checks-"), "out");
    const stopping = new AbortController();
    const run = runCheck(node(`${detach} setInterval(() => {}, 1000)`), { out, limitMs: 15_000, graceMs: 300, signal: stopping.signal });
    await vi.waitFor(() => pidIn(out), 10_000);
    stopping.abort();
    expect((await run).result).toBe("stopped");
    expect(alive(pidIn(out))).toBe(false);
  }, 20_000);

  it("has python3 take an address as its own name, with no lookup", async () => {
    const out = join(tempDir("realm-live-checks-"), "out");
    await runCheck(["python3", "-c", "import socket; print(socket.getfqdn('127.0.0.1'))"], { out, limitMs: 10_000 });
    expect(readFileSync(join(out, "console.txt"), "utf8")).toBe("127.0.0.1\n");
  }, 20_000);

  it("gives each check a temp folder of its own and removes it after", async () => {
    const dir = tempDir("realm-live-checks-");
    const code = `const f = require("node:fs"), t = require("node:os").tmpdir(); f.writeFileSync(t + "/left", ""); console.log(t)`;
    const temps = [];
    for (const n of ["one", "two"]) {
      await runCheck(node(code), { out: join(dir, n), limitMs: 10_000 });
      temps.push(readFileSync(join(dir, n, "console.txt"), "utf8").trim());
    }
    expect(temps[0]).not.toBe(temps[1]);
    expect(temps.filter((t) => existsSync(t))).toEqual([]);
  }, 20_000);
});

describe("startedBy", () => {
  it("follows children whose environment cannot be read", () => {
    const list = [
      { pid: 4, ppid: 3, env: "" }, { pid: 3, ppid: 2, env: "" }, { pid: 2, ppid: 1, env: "app LIVE_CHECK_ID=x" },
      { pid: 5, ppid: 1, env: "peer LIVE_CHECK_ID=y" }, { pid: 6, ppid: 1, env: "" },
    ];
    expect(startedBy("x", list).sort()).toEqual([2, 3, 4]);
  });
});
